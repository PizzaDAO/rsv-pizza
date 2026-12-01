#!/usr/bin/env node
/**
 * wl-multi-domain PR 17a: copy each legacy brand project's current SITE_PASSWORD into
 * `series_site_gates` (bcrypt), UNCHANGED (the 8-char minimum applies only to new passwords set
 * through the admin API). Brands: doge, team1, monad, swc -> Vercel project rsvpizza-<slug>.
 *
 * Needs migration 20261201_series_site_gates applied first (the dry run says so if not).
 *
 * Inputs (env): VERCEL_TOKEN (PizzaDAO team token; never printed), DATABASE_URL (prod),
 *   VERCEL_TEAM_ID (default team_HBL8aUIfzRD6fUtoJZhK9guU).
 *
 * Modes (default is a read-only dry run):
 *   (none)    per brand prints ONE of: would set (no gate row) | already matches |
 *             would replace (differs) | no SITE_PASSWORD (skip) | no series (skip) |
 *             SITE_PASSWORD present but unreadable (an ERROR on --apply: nothing is written).
 *             Plus "preview differs from production" when the two targets hold different values.
 *             Never prints a password, a length, a hash or a prefix.
 *   --apply   one transaction per brand: upsert the bcrypt hash, bump the version, and write a
 *             `series_audit` row (actor_kind 'system', action 'gate.import', changes {gated:{old,new}}).
 *             Production's value wins when production and preview differ.
 *
 *   cd backend && VERCEL_TOKEN="$(security find-generic-password -l pizzadao -a vercel -w)" \
 *     node --env-file=.env scripts/import-site-gate-passwords.cjs [--apply]
 *
 * Uses raw SQL (no generated-client dependency) and never a session-level SET (6543 pooler).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const ARGS = process.argv.slice(2);
const MODE = ARGS.includes('--apply') ? 'apply' : 'dry';
const BRANDS = ['doge', 'team1', 'monad', 'swc'];
const projectFor = (slug) => `rsvpizza-${slug}`;
const DEFAULT_TEAM = 'team_HBL8aUIfzRD6fUtoJZhK9guU';
const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

const sha = (v) => crypto.createHash('sha256').update(v, 'utf8').digest('hex');

async function vget(fetchImpl, token, url) {
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Vercel GET ${url.split('?')[0]} -> ${res.status}`);
  return res.json();
}

/**
 * The decrypted SITE_PASSWORD values of a project: { production?: string, preview?: string,
 * unreadable?: true }. LIST returns ciphertext for encrypted vars, so each id is fetched
 * individually for its value. `unreadable` is set when a SITE_PASSWORD var exists but returned no
 * value (e.g. a Vercel "sensitive" var) for production, or for any target when nothing is readable.
 */
async function readSitePasswords(project, { fetchImpl, token, teamId }) {
  const q = `teamId=${encodeURIComponent(teamId)}`;
  const list = await vget(fetchImpl, token, `https://api.vercel.com/v10/projects/${encodeURIComponent(project)}/env?${q}`);
  const out = {};
  const unreadableTargets = new Set();
  for (const e of (list.envs || []).filter((x) => x.key === 'SITE_PASSWORD')) {
    const targets = Array.isArray(e.target) ? e.target : [e.target];
    const wanted = ['production', 'preview'].filter((t) => targets.includes(t) && !(t in out));
    if (!wanted.length) continue;
    const one = await vget(fetchImpl, token, `https://api.vercel.com/v1/projects/${encodeURIComponent(project)}/env/${e.id}?${q}`);
    if (typeof one.value === 'string' && one.value) for (const t of wanted) out[t] = one.value;
    else for (const t of wanted) unreadableTargets.add(t);
  }
  if (unreadableTargets.has('production') && !out.production) out.unreadable = true;
  else if (!out.production && !out.preview && unreadableTargets.size) out.unreadable = true;
  return out;
}

async function tableExists(db) {
  const [{ ok }] = await db.$queryRawUnsafe(`SELECT to_regclass('public.series_site_gates') IS NOT NULL AS ok`);
  return ok;
}

/** Decide what would happen for one brand. Returns { slug, status, value?, previewDiffers, seriesId?, oldGated, version }. */
async function planBrand(slug, ctx) {
  const rows = await ctx.db.$queryRawUnsafe(`SELECT id FROM event_series WHERE slug = $1`, slug);
  if (!rows.length) return { slug, status: 'no series (skip)' };
  const seriesId = rows[0].id;
  const vals = await readSitePasswords(projectFor(slug), ctx);
  if (vals.unreadable) return { slug, status: 'SITE_PASSWORD present but unreadable', seriesId };
  const value = vals.production ?? vals.preview;
  if (!value) return { slug, status: 'no SITE_PASSWORD (skip)', seriesId };
  const previewDiffers = !!(vals.production && vals.preview && sha(vals.production) !== sha(vals.preview));

  let hash = null;
  let version = 0;
  if (ctx.hasTable) {
    const g = await ctx.db.$queryRawUnsafe(`SELECT password_hash, version FROM series_site_gates WHERE series_id = $1::uuid`, seriesId);
    if (g.length) { hash = g[0].password_hash; version = g[0].version; }
  }
  let status;
  if (!hash) status = 'would set (no gate row)';
  else status = (BCRYPT_RE.test(hash) ? await bcrypt.compare(value, hash) : sha(hash) === sha(value))
    ? 'already matches'
    : 'would replace (differs)';
  return { slug, status, value, previewDiffers, seriesId, oldGated: !!hash, version };
}

async function applyBrand(plan, db) {
  const hash = await bcrypt.hash(plan.value, 10);
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '5s'`);
    await tx.$executeRawUnsafe(
      `INSERT INTO series_site_gates (series_id, password_hash, version, updated_at, updated_by)
       VALUES ($1::uuid, $2, 1, now(), 'system:import')
       ON CONFLICT (series_id) DO UPDATE
         SET password_hash = EXCLUDED.password_hash, version = series_site_gates.version + 1,
             updated_at = now(), updated_by = 'system:import'`,
      plan.seriesId, hash);
    await tx.$executeRawUnsafe(
      `INSERT INTO series_audit (series_id, actor_email, actor_kind, action, changes)
       VALUES ($1::uuid, 'system', 'system', 'gate.import', $2::jsonb)`,
      plan.seriesId, JSON.stringify({ gated: { old: !!plan.oldGated, new: true } }));
  }, { timeout: 30000, maxWait: 15000 });
}

/** Testable core: returns the printed report lines. */
async function run({ db, fetchImpl, token, teamId, mode, log }) {
  const hasTable = await tableExists(db);
  const ctx = { db, fetchImpl, token, teamId, hasTable };
  if (!hasTable) log('series_site_gates does not exist yet: apply the migration first (apply-series-site-gates.cjs). Showing what would be set.');
  const plans = [];
  for (const slug of BRANDS) {
    const p = await planBrand(slug, ctx);
    plans.push(p);
    log(`  ${slug}: ${p.status}${p.previewDiffers ? '; preview value differs from production (production wins)' : ''}`);
  }
  if (mode !== 'apply') {
    log('\nDRY RUN: nothing changed.');
    return plans;
  }
  if (!hasTable) throw new Error('series_site_gates does not exist: apply the migration first');
  const bad = plans.filter((p) => p.status === 'SITE_PASSWORD present but unreadable');
  if (bad.length) {
    throw new Error(`SITE_PASSWORD present but unreadable for: ${bad.map((p) => p.slug).join(', ')} (e.g. a Vercel "sensitive" var). Nothing written.`);
  }
  for (const p of plans) {
    if (p.status === 'would set (no gate row)' || p.status === 'would replace (differs)') {
      await applyBrand(p, db);
      log(`  ${p.slug}: imported`);
    }
  }
  log('\nOK: applied.');
  return plans;
}

async function main() {
  const token = process.env.VERCEL_TOKEN;
  if (!token) throw new Error('VERCEL_TOKEN not set');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL not set (run with node --env-file=.env)');
  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient();
  try {
    console.log(`\n=== import site gate passwords (${MODE.toUpperCase()}${MODE === 'dry' ? ', read-only' : ''}) ===`);
    await run({
      db, fetchImpl: fetch, token, teamId: process.env.VERCEL_TEAM_ID || DEFAULT_TEAM, mode: MODE, log: console.log,
    });
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('FAILED:', e.message);
    process.exit(1);
  });
}

module.exports = { MODE, BRANDS, projectFor, readSitePasswords, planBrand, applyBrand, run };
