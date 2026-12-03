#!/usr/bin/env node
// Operate the shared brands Vercel project (wl-multi-domain PR 17b, plan sections 2.4 and 2.11).
//
//   node scripts/wl-brands-project.mjs env-diff                      read-only: are the shared env vars identical across the 4 brand projects?
//   node scripts/wl-brands-project.mjs setup [--apply]               create rsvpizza-brands, copy env, generate SITE_GATE_KEY into it AND the backend
//   node scripts/wl-brands-project.mjs status                        read-only: project, domains, latest production deploys
//   node scripts/wl-brands-project.mjs move <slug> [--screens <dir>] [--apply]
//   node scripts/wl-brands-project.mjs move <slug> --rollback [--apply]
//   node scripts/wl-brands-project.mjs freeze <slug> [--apply]       stop the legacy project building (rollback target stays)
//   node scripts/wl-brands-project.mjs unfreeze <slug> [--apply]
//
// Everything except `status` and `env-diff` is a DRY RUN unless --apply. This script never prints a
// secret value: env values are compared by sha256 and only var NAMES and verdicts are printed.
//
// Secrets (from the environment, never argv):
//   VERCEL_TOKEN   PizzaDAO team token. If unset, read from the macOS keychain:
//                  security find-generic-password -l pizzadao -a vercel -w   (run with the sandbox off)
//   DATABASE_URL   prod DB, used READ-ONLY (one SELECT) by `move` preflight:
//                  node --env-file=backend/.env scripts/wl-brands-project.mjs move team1
//   VERCEL_TEAM_ID default team_HBL8aUIfzRD6fUtoJZhK9guU
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BRANDS = ['doge', 'team1', 'monad', 'swc'];
export const SHARED_PROJECT = 'rsvpizza-brands';
export const SHARED_ALIAS = 'rsvpizza-brands-pizza-dao.vercel.app';
export const DEFAULT_TEAM = 'team_HBL8aUIfzRD6fUtoJZhK9guU';
export const DONOR_PROJECT = 'rsvpizza-doge';
export const TARGETS = ['production', 'preview'];
/** Copied to the shared project, only if identical across all 4 brand projects. */
export const COPY_VARS = [
  'VITE_API_URL',
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'VITE_GOOGLE_MAPS_API_KEY',
  'VITE_STRIPE_PUBLISHABLE_KEY',
  'VITE_UNSPLASH_ACCESS_KEY',
  'VITE_WALLETCONNECT_PROJECT_ID',
  'VITE_AI_ORDERING',
  'SITE_GATE_BYPASS',
];
const SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
/** Hosts that must never move, whatever the DB says. */
const DENIED_HOSTS = new Set(['rsv.pizza', 'www.rsv.pizza']);

const here = path.dirname(fileURLToPath(import.meta.url));
const legacyProject = (slug) => `rsvpizza-${slug}`;
export const sha = (v) => createHash('sha256').update(String(v), 'utf8').digest('hex');

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit-tested; no I/O)
// ---------------------------------------------------------------------------------------------

export function isDeniedHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return !h || DENIED_HOSTS.has(h) || h.endsWith('.vercel.app');
}

/** Host of a URL or bare host, lowercased; '' if unusable. */
export function hostOf(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return '';
  try {
    return new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname;
  } catch {
    return '';
  }
}

/**
 * Hosts to move for a brand: the intersection of the brand's DB hosts (site_url, aliases, and the
 * pending custom domain once attached/ready/live) with the domains currently on the legacy project.
 * Excludes *.vercel.app and hard-denies rsv.pizza / www.rsv.pizza.
 */
export function hostsToMove({ siteUrl, siteAliases = [], pendingDomain, pendingDomainStatus }, projectDomains) {
  const db = new Set([hostOf(siteUrl), ...siteAliases.map(hostOf)]);
  if (pendingDomain && ['attached', 'ready', 'live'].includes(pendingDomainStatus)) db.add(hostOf(pendingDomain));
  const onProject = new Set(projectDomains.map((d) => String(d).trim().toLowerCase()));
  return [...db].filter((h) => h && !isDeniedHost(h) && onProject.has(h)).sort();
}

/**
 * Gate parity between the legacy site and the shared project (plan 2.11 step 4): both must answer
 * 401 (gated) or both must not. A legacy-gated / shared-open mismatch would expose a gated brand.
 */
export function gateParity(legacyStatus, sharedStatus) {
  const gated = (s) => s === 401;
  const expected = (st) => st === 401 || (st >= 200 && st < 400);
  if (!expected(legacyStatus) || !expected(sharedStatus)) return { ok: false, reason: `unexpected status (legacy ${legacyStatus}, shared ${sharedStatus}); is the shared project deployed with SITE_GATE_KEY set?` };
  if (gated(legacyStatus) === gated(sharedStatus)) return { ok: true, reason: gated(legacyStatus) ? 'both gated (401)' : 'both open' };
  if (gated(legacyStatus)) return { ok: false, reason: 'legacy is gated but the shared project is OPEN: the move would expose a gated brand' };
  return { ok: false, reason: 'legacy is open but the shared project is gated: the move would lock visitors out' };
}

/**
 * env-diff verdict for one var/target given each project's sha (or null when missing / 'unreadable').
 * Returns { status: 'same' | 'differs' | 'missing' | 'unreadable', groups } where groups lists the
 * projects that agree with each other, e.g. [['doge','monad','team1'], ['swc']] (never any value).
 */
export function compareEnv(shaByProject) {
  const names = Object.keys(shaByProject);
  if (names.some((n) => shaByProject[n] === 'unreadable')) return { status: 'unreadable', groups: [] };
  if (names.some((n) => shaByProject[n] == null)) {
    return { status: 'missing', groups: [names.filter((n) => shaByProject[n] != null), names.filter((n) => shaByProject[n] == null)] };
  }
  const by = new Map();
  for (const n of names) by.set(shaByProject[n], [...(by.get(shaByProject[n]) || []), n]);
  const groups = [...by.values()];
  return { status: groups.length === 1 ? 'same' : 'differs', groups };
}

/** Body for POST /v10/projects, copied from the donor project's settings. */
export function projectCreateBody(donor, name = SHARED_PROJECT) {
  const body = { name, framework: donor.framework || 'vite' };
  for (const k of ['rootDirectory', 'buildCommand', 'installCommand', 'outputDirectory', 'devCommand', 'nodeVersion', 'commandForIgnoringBuildStep']) {
    if (donor[k] != null) body[k] = donor[k];
  }
  if (donor.link && donor.link.type && donor.link.org && donor.link.repo) {
    body.gitRepository = { type: donor.link.type, repo: `${donor.link.org}/${donor.link.repo}` };
  }
  return body;
}

/** The SITE_GATE_KEY must be long enough for the backend (>= 32 chars). */
export function newGateKey() {
  return randomBytes(32).toString('base64url');
}

/** Validate a result.json from frontend/e2e/brand-screens.mjs against what `move` needs. */
export function screensVerdict(result, { slug, legacySha }) {
  if (!result || typeof result !== 'object') return { ok: false, reason: 'no result.json' };
  if (result.brand !== slug) return { ok: false, reason: `result.json is for brand "${result.brand}", not "${slug}"` };
  if (result.pass !== true) return { ok: false, reason: 'the screenshot diff did not pass' };
  if (!result.sha) return { ok: false, reason: 'result.json has no sha (re-run brand-screens with --sha <legacy production sha>)' };
  // Accept an abbreviated sha (>= 7 chars) on either side.
  const sameSha = (a, b) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
  if (legacySha && !sameSha(result.sha, legacySha)) return { ok: false, reason: 'the screenshot run was for a different commit than the legacy production deployment' };
  return { ok: true, reason: 'screens passed at the same commit' };
}

/** Parse argv into { cmd, slug, flags }. */
export function parseCli(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply' || a === '--rollback') flags[a.slice(2)] = true;
    else if (a === '--rotate-key') flags.rotateKey = true;
    else if (a === '--screens') flags.screens = argv[++i];
    else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
    else pos.push(a);
  }
  return { cmd: pos[0], slug: pos[1], flags };
}

// ---------------------------------------------------------------------------------------------
// Vercel API client
// ---------------------------------------------------------------------------------------------

export function createVercel({ token, teamId, fetchImpl = fetch }) {
  const q = (p) => `${p}${p.includes('?') ? '&' : '?'}teamId=${encodeURIComponent(teamId)}`;
  async function call(method, p, body) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetchImpl(`https://api.vercel.com${q(p)}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 429 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if (!res.ok) {
        // Never echo the response body: it can contain request values. Code + status only.
        const err = new Error(`Vercel ${method} ${p.split('?')[0]} -> ${res.status}${json?.error?.code ? ` (${json.error.code})` : ''}`);
        err.status = res.status;
        err.code = json?.error?.code;
        throw err;
      }
      return json;
    }
    throw new Error('unreachable');
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b),
    project: (name) => call('GET', `/v9/projects/${encodeURIComponent(name)}`).catch((e) => (e.status === 404 ? null : Promise.reject(e))),
    domains: async (name) => ((await call('GET', `/v9/projects/${encodeURIComponent(name)}/domains?limit=100`)).domains || []).map((d) => d.name),
    envList: async (name) => (await call('GET', `/v10/projects/${encodeURIComponent(name)}/env`)).envs || [],
    /** Decrypted value of one env entry (LIST returns ciphertext). May be undefined for sensitive vars. */
    envValue: async (name, id) => (await call('GET', `/v1/projects/${encodeURIComponent(name)}/env/${id}`)).value,
    latestProdSha: async (projectId) => {
      const r = await call('GET', `/v6/deployments?projectId=${projectId}&target=production&state=READY&limit=1`);
      const d = (r.deployments || [])[0];
      return d ? { sha: d.meta?.githubCommitSha || null, url: d.url, id: d.uid } : null;
    },
  };
}

/** sha256 per (var, target) for one project: { VAR: { production: sha|'unreadable'|null, preview: ... } }. */
export async function readEnvShas(v, project, names) {
  const out = Object.fromEntries(names.map((n) => [n, { production: null, preview: null }]));
  const list = await v.envList(project);
  for (const e of list) {
    if (!names.includes(e.key)) continue;
    const targets = (Array.isArray(e.target) ? e.target : [e.target]).filter((t) => TARGETS.includes(t));
    if (!targets.length) continue;
    let value;
    try { value = await v.envValue(project, e.id); } catch { value = undefined; }
    for (const t of targets) out[e.key][t] = typeof value === 'string' && value ? sha(value) : 'unreadable';
  }
  return out;
}

/** env-diff across the 4 brand projects. Returns { rows, allSame } and prints names/verdicts only. */
export async function envDiff(v, log = console.log) {
  const per = {};
  for (const slug of BRANDS) per[slug] = await readEnvShas(v, legacyProject(slug), COPY_VARS);
  const rows = [];
  for (const name of COPY_VARS) {
    for (const t of TARGETS) {
      const r = compareEnv(Object.fromEntries(BRANDS.map((s) => [s, per[s][name][t]])));
      rows.push({ name, target: t, ...r });
    }
  }
  log('var'.padEnd(34) + 'target'.padEnd(12) + 'result');
  for (const r of rows) {
    const detail = r.status === 'same' ? 'same in all 4'
      : r.status === 'unreadable' ? 'a project holds it as a sensitive/unreadable var'
      : r.status === 'missing' ? `present in {${r.groups[0].join(',')}}, MISSING in {${r.groups[1].join(',')}}`
      : `DIFFERS: ${r.groups.map((g) => `{${g.join(',')}}`).join(' vs ')}`;
    log(r.name.padEnd(34) + r.target.padEnd(12) + detail);
  }
  return { rows, allSame: rows.every((r) => r.status === 'same' || (r.status === 'missing' && r.groups[0].length === 0)) };
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

async function findBackendProject(v, donor) {
  if (process.env.BACKEND_PROJECT) return process.env.BACKEND_PROJECT;
  const r = await v.get('/v9/projects?limit=100');
  // The backend project is the one serving api.rsv.pizza (named `backend`, no root dir / git link).
  const serves = (p) => (p.targets?.production?.alias || []).includes('api.rsv.pizza');
  const hit = (r.projects || []).find(serves) || (r.projects || []).find((p) => p.name === 'backend');
  return hit ? hit.name : null;
}

export async function cmdSetup(v, { apply, rotateKey }, log = console.log) {
  const donor = await v.project(DONOR_PROJECT);
  if (!donor) throw new Error(`donor project ${DONOR_PROJECT} not found`);
  const existing = await v.project(SHARED_PROJECT);
  const backend = await findBackendProject(v, donor);
  log(`donor: ${DONOR_PROJECT}; shared project ${existing ? 'EXISTS' : 'does not exist yet'}; backend project: ${backend || 'NOT FOUND (set BACKEND_PROJECT)'}`);

  const { rows } = await envDiff(v, log);
  // A var that no brand project has is simply skipped; one that only some have, differs, or can't be read needs Snax's call.
  const bad = rows.filter((r) => r.status === 'differs' || r.status === 'unreadable' || (r.status === 'missing' && r.groups[0].length > 0));
  if (bad.length) {
    log(`\nABORT: ${[...new Set(bad.map((r) => r.name))].join(', ')} are not identical across the 4 brand projects. Snax picks which value wins (plan Q4); nothing was changed.`);
    process.exitCode = 1;
    return;
  }

  const body = projectCreateBody(donor);
  log('\nplan:');
  log(`  ${existing ? 'keep' : 'create'} project ${SHARED_PROJECT}: ${JSON.stringify({ ...body, commandForIgnoringBuildStep: body.commandForIgnoringBuildStep ? '(copied)' : undefined })}`);
  log('  ssoProtection: off (previews are covered by the per-brand DB gate)');
  const toCopy = rows.filter((r) => r.status === 'same').map((r) => `${r.name}:${r.target}`);
  log(`  copy env (${toCopy.length}): ${toCopy.join(', ')}`);
  log('  set env: VITE_BRAND_RUNTIME=1, VITE_BRAND_MULTI=1 (production + preview)');
  log(`  generate SITE_GATE_KEY once; write it to ${SHARED_PROJECT} (production + preview) and ${backend || '<backend>'} (production) with the same value; never printed`);
  log('  no VITE_BRAND_NAME/DOMAIN/..., no VITE_BRAND_SERIES_SLUG, no SITE_PASSWORD');
  if (!apply) { log('\nDRY RUN: nothing changed. Add --apply to do it.'); return; }
  if (!backend) throw new Error('backend project not found; set BACKEND_PROJECT and re-run');

  // POST /v10/projects rejects nodeVersion; set it with the PATCH below.
  const { nodeVersion, ...createBody } = body;
  const project = existing || (await v.post('/v10/projects', createBody));
  const pid = project.id;
  await v.patch(`/v9/projects/${pid}`, { ssoProtection: null, ...(nodeVersion ? { nodeVersion } : {}) });
  log(`project ${SHARED_PROJECT} ready`);

  // Copy the shared env values (read from the donor, written encrypted).
  const donorList = await v.envList(DONOR_PROJECT);
  const entries = [];
  for (const e of donorList) {
    if (!COPY_VARS.includes(e.key)) continue;
    const targets = (Array.isArray(e.target) ? e.target : [e.target]).filter((t) => TARGETS.includes(t));
    if (!targets.length) continue;
    const value = await v.envValue(DONOR_PROJECT, e.id);
    if (typeof value !== 'string' || !value) continue;
    entries.push({ key: e.key, value, type: 'encrypted', target: targets });
  }
  for (const key of ['VITE_BRAND_RUNTIME', 'VITE_BRAND_MULTI']) entries.push({ key, value: '1', type: 'plain', target: TARGETS });
  // Reuse the key already on the shared project (re-running setup must not break the backend
  // pairing); only --rotate-key makes a new one.
  let gateKey = null;
  if (existing && !flags.rotateKey) {
    const cur = (await v.envList(SHARED_PROJECT)).find((e) => e.key === 'SITE_GATE_KEY');
    if (cur) { try { gateKey = await v.envValue(SHARED_PROJECT, cur.id); } catch { gateKey = null; } }
    if (gateKey && gateKey.length < 32) gateKey = null;
  }
  log(gateKey ? 'SITE_GATE_KEY: reusing the key already on the shared project' : 'SITE_GATE_KEY: generating a new key');
  gateKey = gateKey || newGateKey();
  const keyEntry = { key: 'SITE_GATE_KEY', value: gateKey, type: 'encrypted' };
  // Backend first: if the second write fails, the shared project still has the old (or no) key and
  // the gate fails closed instead of the backend rejecting a key the frontend already uses.
  await v.post(`/v10/projects/${encodeURIComponent(backend)}/env?upsert=true`, [{ ...keyEntry, target: ['production'] }]);
  log(`wrote SITE_GATE_KEY to ${backend} (production). Redeploy the backend (or merge to master) to pick it up.`);
  try {
    entries.push({ ...keyEntry, target: TARGETS });
    await v.post(`/v10/projects/${pid}/env?upsert=true`, entries);
  } catch (e) {
    log(`\nERROR: SITE_GATE_KEY was written to ${backend} but writing the env to ${SHARED_PROJECT} failed (${e.message}). The two keys may be OUT OF SYNC: re-run \`setup --apply\` (it reuses the key on the shared project, or pass --rotate-key to start over).`);
    process.exitCode = 1;
    return;
  }
  log(`wrote ${entries.length} env vars to ${SHARED_PROJECT} (values not shown)`);
}

export async function cmdStatus(v, log = console.log) {
  for (const name of [SHARED_PROJECT, ...BRANDS.map(legacyProject)]) {
    const p = await v.project(name);
    if (!p) { log(`${name}: not found`); continue; }
    const doms = (await v.domains(name)).filter((d) => !d.endsWith('.vercel.app'));
    const dep = await v.latestProdSha(p.id);
    log(`${name}: domains [${doms.join(', ') || '-'}]; prod deploy ${dep ? `${(dep.sha || '?').slice(0, 7)}` : 'none'}; ignore-build-step ${p.commandForIgnoringBuildStep === 'exit 0' ? 'FROZEN' : 'normal'}`);
  }
  for (const slug of BRANDS) {
    const host = `${slug}.rsv.pizza`;
    try {
      const r = await fetch(`https://${host}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
      log(`${host}: HTTP ${r.status}; served by ${r.headers.get('x-wl-multi') === '1' ? SHARED_PROJECT : 'legacy project'}`);
    } catch (e) {
      log(`${host}: unreachable (${e.message})`);
    }
  }
}

async function dbBrand(slug) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for the preflight (run with --env-file=backend/.env)');
  const require = createRequire(path.join(here, '..', 'package.json'));
  const { Client } = require('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const r = await client.query(
      'SELECT site_url, site_aliases, pending_domain, pending_domain_status FROM event_series WHERE slug = $1', // read-only
      [slug],
    );
    if (!r.rows.length) throw new Error(`no series "${slug}"`);
    const row = r.rows[0];
    return { siteUrl: row.site_url, siteAliases: row.site_aliases || [], pendingDomain: row.pending_domain, pendingDomainStatus: row.pending_domain_status };
  } finally {
    await client.end();
  }
}

const statePath = (kind, slug) => path.join(here, `.wl-${kind}-${slug}.json`);

/** GET /brand-config.js. Not an HTML request: a gated host answers HTML with the 401 form but serves this open asset. */
export async function fetchBrandConfigJs(host, slug, fetchImpl = fetch) {
  const r = await fetchImpl(`https://${host}/brand-config.js`, { headers: { Accept: '*/*', ...(slug ? { Cookie: `wl_brand=${slug}` } : {}) }, redirect: 'manual' });
  return { status: r.status, text: r.status === 200 ? await r.text().catch(() => '') : '' };
}

async function httpStatus(url, headers = {}) {
  const r = await fetch(url, { headers: { Accept: 'text/html', ...headers }, redirect: 'manual' });
  return { status: r.status, multi: r.headers.get('x-wl-multi') === '1', text: r.status === 200 ? await r.text().catch(() => '') : '' };
}

export async function cmdMove(v, slug, flags, log = console.log, deps = {}) {
  if (!SLUG_RE.test(slug || '') || !BRANDS.includes(slug)) throw new Error(`move needs one of: ${BRANDS.join(', ')}`);
  const apply = !!flags.apply;
  const legacy = legacyProject(slug);
  const shared = await v.project(SHARED_PROJECT);
  const legacyP = await v.project(legacy);
  if (!shared && (apply || flags.rollback)) throw new Error(`${SHARED_PROJECT} does not exist yet (run setup)`);
  if (!legacyP) throw new Error(`${legacy} not found`);
  const brand = await (deps.dbBrand || dbBrand)(slug);
  const fromProject = flags.rollback ? SHARED_PROJECT : legacy;
  const toProject = flags.rollback ? legacy : SHARED_PROJECT;
  const toId = flags.rollback ? legacyP.id : shared?.id;
  const hosts = hostsToMove(brand, shared || !flags.rollback ? await v.domains(fromProject) : []);
  log(`${flags.rollback ? 'ROLLBACK' : 'MOVE'} ${slug}: ${fromProject} -> ${toProject}`);
  log(`hosts: ${hosts.length ? hosts.join(', ') : '(none: nothing to move)'}`);
  if (!hosts.length) { process.exitCode = 1; return; }

  const failures = [];
  if (!flags.rollback) {
    // 1. READY production deployments on the same commit.
    const [ld, sd] = [await v.latestProdSha(legacyP.id), shared ? await v.latestProdSha(shared.id) : null];
    if (!shared) failures.push(`${SHARED_PROJECT} does not exist yet (run setup)`);
    const same = ld?.sha && sd?.sha && ld.sha === sd.sha;
    log(`preflight 2 deploy sha: legacy ${ld?.sha?.slice(0, 7) || 'none'}, shared ${sd?.sha?.slice(0, 7) || 'none'} -> ${same ? 'ok' : 'FAIL'}`);
    if (!same) failures.push('shared and legacy production deployments are not READY on the same commit');
    // 3. Brand config on the shared prod alias.
    const cfg = await fetchBrandConfigJs(SHARED_ALIAS, slug);
    const cfgOk = cfg.status === 200 && cfg.text.includes(`"slug":"${slug}"`);
    log(`preflight 3 shared brand-config.js for ${slug} -> ${cfgOk ? 'ok' : `FAIL (HTTP ${cfg.status})`}`);
    if (!cfgOk) failures.push('the shared project does not serve this brand config');
    // 4. Gate parity.
    const lg = await httpStatus(`https://${hosts[0]}/`);
    const sg = await httpStatus(`https://${SHARED_ALIAS}/`, { Cookie: `wl_brand=${slug}` });
    const parity = gateParity(lg.status, sg.status);
    log(`preflight 4 gate parity: legacy ${lg.status}, shared ${sg.status} -> ${parity.ok ? 'ok' : 'FAIL'} (${parity.reason})`);
    if (!parity.ok) failures.push(parity.reason);
    // 5. Screens.
    if (!flags.screens) {
      log('preflight 5 screens: FAIL (pass --screens <dir> of a passing brand-screens run)');
      failures.push('no --screens result');
    } else {
      let result = null;
      try { result = JSON.parse(readFileSync(path.join(flags.screens, 'result.json'), 'utf8')); } catch { /* handled below */ }
      const sv = screensVerdict(result, { slug, legacySha: ld?.sha });
      log(`preflight 5 screens: ${sv.ok ? 'ok' : 'FAIL'} (${sv.reason})`);
      if (!sv.ok) failures.push(sv.reason);
    }
    const pending = brand.pendingDomain && ['attached', 'ready', 'live'].includes(brand.pendingDomainStatus);
    if (pending) log(`note: custom domain ${brand.pendingDomain} (${brand.pendingDomainStatus}) moves with the brand`);
  }

  if (failures.length) {
    log(`\nABORT: ${failures.length} preflight check(s) failed:\n  - ${failures.join('\n  - ')}`);
    process.exitCode = 1;
    return;
  }
  const rollbackCmd = `node --env-file=backend/.env scripts/wl-brands-project.mjs move ${slug} --rollback --apply`;
  if (!apply) {
    log(`\nDRY RUN: preflight ${flags.rollback ? 'n/a' : 'passed'}; nothing moved. Add --apply to ${flags.rollback ? 'roll back' : 'move'}.`);
    if (!flags.rollback) log(`Rollback afterwards: ${rollbackCmd}`);
    return;
  }

  // ---- apply ----
  const before = flags.rollback ? null : await httpStatus(`https://${hosts[0]}/`);
  if (before) writeFileSync(statePath('move', slug), JSON.stringify({ hosts, gateStatus: before.status, at: new Date().toISOString() }));
  const moved = [];
  try {
    for (const h of hosts) {
      await v.post(`/v1/projects/${encodeURIComponent(fromProject)}/domains/${encodeURIComponent(h)}/move`, { projectId: toId });
      moved.push(h);
      log(`moved ${h}`);
    }
  } catch (e) {
    log(`\nMove of a host failed (${e.message}); putting back the ${moved.length} already moved.`);
    const stuck = await moveBack(v, moved, toProject, fromProject, flags.rollback ? shared?.id : legacyP.id, log);
    if (stuck.length) log(`ATTENTION: could not move back: ${stuck.join(', ')}. Fix by hand.`);
    process.exitCode = 1;
    return;
  }
  const recorded = existsSync(statePath('move', slug)) ? JSON.parse(readFileSync(statePath('move', slug), 'utf8')) : null;
  const expectGate = flags.rollback ? recorded?.gateStatus : before.status;
  const ok = await pollPostChecks(v, { slug, hosts, toProject, expectMulti: !flags.rollback, expectGate, log });
  if (ok) {
    log(`\nOK: ${slug} is now served by ${toProject}.${flags.rollback ? '' : `\nRollback if needed: ${rollbackCmd}`}`);
    if (flags.rollback && existsSync(statePath('move', slug))) unlinkSync(statePath('move', slug));
    return;
  }
  if (flags.rollback) {
    log('\nFAIL: rollback post-checks did not pass. Check the domains by hand.');
    process.exitCode = 1;
    return;
  }
  log('\nPost-checks FAILED: rolling back automatically.');
  const stuck = await moveBack(v, hosts, SHARED_PROJECT, legacy, legacyP.id, log);
  if (stuck.length) log(`ATTENTION: could not move back: ${stuck.join(', ')}. They may still be on ${SHARED_PROJECT}; fix by hand.`);
  process.exitCode = 1;
}

/** Move every host back (tries ALL of them), verifies each landed on `toName`, returns the hosts that did not. */
export async function moveBack(v, hosts, fromName, toName, toId, log = console.log) {
  const stuck = [];
  for (const h of hosts) {
    try {
      await v.post(`/v1/projects/${encodeURIComponent(fromName)}/domains/${encodeURIComponent(h)}/move`, { projectId: toId });
      const now = await v.domains(toName);
      if (now.includes(h)) log(`moved ${h} back to ${toName}`);
      else { stuck.push(h); log(`${h}: move-back sent but it is not listed on ${toName}`); }
    } catch (e) {
      stuck.push(h);
      log(`${h}: move-back failed (${e.message})`);
    }
  }
  return stuck;
}

async function pollPostChecks(v, { slug, hosts, toProject, expectMulti, expectGate, log }) {
  const deadline = Date.now() + 120_000;
  let last = [];
  while (Date.now() < deadline) {
    last = [];
    for (const h of hosts) {
      try {
        const dom = await v.get(`/v9/projects/${encodeURIComponent(toProject)}/domains/${encodeURIComponent(h)}`);
        if (!dom.verified) last.push(`${h}: not verified yet`);
        const cfg = await v.get(`/v6/domains/${encodeURIComponent(h)}/config`);
        if (cfg.misconfigured) last.push(`${h}: DNS misconfigured`);
        const page = await httpStatus(`https://${h}/`);
        if (page.multi !== expectMulti) last.push(`${h}: x-wl-multi ${page.multi ? 'present' : 'absent'}`);
        if (expectGate != null && page.status !== expectGate) last.push(`${h}: gate status ${page.status}, expected ${expectGate}`);
        if (expectMulti) {
          const js = await fetchBrandConfigJs(h, null);
          if (!js.text.includes(`"slug":"${slug}"`)) last.push(`${h}: brand-config.js slug mismatch`);
          const bypass = process.env.SITE_GATE_BYPASS;
          if (bypass) {
            const b = await httpStatus(`https://${h}/`, { 'x-site-gate-bypass': bypass });
            if (b.status !== 200) last.push(`${h}: bypass request got ${b.status}`);
          }
        }
      } catch (e) {
        last.push(`${h}: ${e.message}`);
      }
    }
    if (!last.length) return true;
    await new Promise((r) => setTimeout(r, 5000));
  }
  log(`post-check problems: ${last.join('; ')}`);
  return false;
}

export async function cmdFreeze(v, slug, { apply, unfreeze }, log = console.log) {
  if (!BRANDS.includes(slug)) throw new Error(`needs one of: ${BRANDS.join(', ')}`);
  const name = legacyProject(slug);
  const p = await v.project(name);
  if (!p) throw new Error(`${name} not found`);
  const file = statePath('freeze', slug);
  if (unfreeze) {
    if (!existsSync(file)) throw new Error(`no saved state (${path.basename(file)}); nothing to restore`);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    log(`unfreeze ${name}: restore ignore-build-step ${saved.previous ? '(saved command)' : '(none)'}`);
    if (!apply) { log('DRY RUN: nothing changed. Add --apply.'); return; }
    await v.patch(`/v9/projects/${p.id}`, { commandForIgnoringBuildStep: saved.previous ?? null });
    unlinkSync(file);
    log('restored');
    return;
  }
  if (p.commandForIgnoringBuildStep === 'exit 0') throw new Error(`${name} is already frozen`);
  log(`freeze ${name}: set ignore-build-step to "exit 0" (its last production deployment stays the rollback target)`);
  if (!apply) { log('DRY RUN: nothing changed. Add --apply.'); return; }
  writeFileSync(file, JSON.stringify({ project: name, previous: p.commandForIgnoringBuildStep ?? null, at: new Date().toISOString() }));
  await v.patch(`/v9/projects/${p.id}`, { commandForIgnoringBuildStep: 'exit 0' });
  log(`frozen; previous command saved to scripts/${path.basename(file)}`);
}

function loadToken() {
  if (process.env.VERCEL_TOKEN) return process.env.VERCEL_TOKEN;
  try {
    return execFileSync('security', ['find-generic-password', '-l', 'pizzadao', '-a', 'vercel', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new Error('no VERCEL_TOKEN and the keychain item (pizzadao / vercel) is not reachable; run with the sandbox disabled');
  }
}

async function main() {
  const { cmd, slug, flags } = parseCli(process.argv.slice(2));
  if (!cmd || !['env-diff', 'setup', 'status', 'move', 'freeze', 'unfreeze'].includes(cmd)) {
    console.error('usage: wl-brands-project.mjs env-diff | setup [--apply] | status | move <slug> [--rollback] [--screens <dir>] [--apply] | freeze|unfreeze <slug> [--apply]');
    process.exit(2);
  }
  const v = createVercel({ token: loadToken(), teamId: process.env.VERCEL_TEAM_ID || DEFAULT_TEAM });
  if (cmd === 'env-diff') await envDiff(v);
  else if (cmd === 'setup') await cmdSetup(v, { apply: !!flags.apply, rotateKey: !!flags.rotateKey });
  else if (cmd === 'status') await cmdStatus(v);
  else if (cmd === 'move') await cmdMove(v, slug, flags);
  else await cmdFreeze(v, slug, { apply: !!flags.apply, unfreeze: cmd === 'unfreeze' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`wl-brands-project: ${err.message}`);
    process.exit(1);
  });
}
