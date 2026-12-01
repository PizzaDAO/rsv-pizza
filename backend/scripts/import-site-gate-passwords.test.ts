/** import-site-gate-passwords.cjs with a mocked Vercel fetch and DB: no secret in output, dry run never writes. */
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import bcrypt from 'bcryptjs';

const require = createRequire(import.meta.url);
const imp = require('./import-site-gate-passwords.cjs');

const PROD_PW = 'prod-secret-password';
const PREVIEW_PW = 'preview-secret-password';
const ALL_SECRETS = [PROD_PW, PREVIEW_PW];

/** Vercel mock: per project, a list of SITE_PASSWORD env vars {id, target, value}. */
function vercel(projects: Record<string, Array<{ id: string; target: string[]; value: string }>>) {
  return vi.fn(async (url: string) => {
    const u = new URL(url);
    const m = /\/projects\/([^/]+)\/env(?:\/([^/?]+))?$/.exec(u.pathname)!;
    const envs = projects[decodeURIComponent(m[1])] ?? [];
    if (!m[2]) {
      // LIST: ciphertext only, never a plain value
      return { ok: true, json: async () => ({ envs: envs.map((e) => ({ id: e.id, key: 'SITE_PASSWORD', target: e.target, value: 'ENCRYPTED' })) }) };
    }
    const e = envs.find((x) => x.id === m[2])!;
    return { ok: true, json: async () => ({ id: e.id, value: e.value }) };
  });
}

function fakeDb(opts: { hasTable?: boolean; gates?: Record<string, { password_hash: string | null; version: number }>; missingSeries?: string[] } = {}) {
  const ids: Record<string, string> = { doge: 'id-doge', team1: 'id-team1', monad: 'id-monad', swc: 'id-swc' };
  const writes: string[] = [];
  const tx = { $executeRawUnsafe: vi.fn(async (sql: string) => { writes.push(sql); return 1; }) };
  const db = {
    $queryRawUnsafe: vi.fn(async (sql: string, ...args: any[]) => {
      if (/to_regclass/.test(sql)) return [{ ok: opts.hasTable ?? true }];
      if (/FROM event_series/.test(sql)) return opts.missingSeries?.includes(args[0]) ? [] : [{ id: ids[args[0]] }];
      if (/FROM series_site_gates/.test(sql)) {
        const slug = Object.keys(ids).find((k) => ids[k] === args[0])!;
        const g = opts.gates?.[slug];
        return g ? [g] : [];
      }
      throw new Error(`unexpected query ${sql}`);
    }),
    $executeRawUnsafe: vi.fn(async () => { throw new Error('dry run must not write outside a transaction'); }),
    $transaction: vi.fn(async (fn: any) => fn(tx)),
  };
  return { db, tx, writes };
}

const projects = () => ({
  'rsvpizza-doge': [{ id: 'e1', target: ['production'], value: PROD_PW }, { id: 'e2', target: ['preview'], value: PREVIEW_PW }],
  'rsvpizza-team1': [{ id: 'e3', target: ['production', 'preview'], value: PROD_PW }],
  'rsvpizza-monad': [{ id: 'e4', target: ['production'], value: PROD_PW }],
  'rsvpizza-swc': [] as any[],
});

async function run(db: any, mode: string, p = projects()) {
  const lines: string[] = [];
  const plans = await imp.run({ db, fetchImpl: vercel(p), token: 'tok', teamId: 'team_x', mode, log: (l: string) => lines.push(l) });
  return { lines, plans, out: lines.join('\n') };
}

describe('import-site-gate-passwords dry run', () => {
  it('defaults to the dry run', () => {
    expect(imp.MODE).toBe('dry');
  });

  it('reports would set / skip per brand, never writes, never prints a secret, and flags a differing preview', async () => {
    const { db, tx } = fakeDb();
    const { out } = await run(db, 'dry');
    expect(out).toMatch(/doge: would set \(no gate row\); preview value differs from production \(production wins\)/);
    expect(out).toMatch(/team1: would set \(no gate row\)(?!;)/);
    expect(out).toMatch(/monad: would set \(no gate row\)/);
    expect(out).toMatch(/swc: no SITE_PASSWORD \(skip\)/);
    expect(out).toMatch(/DRY RUN: nothing changed/);
    for (const s of ALL_SECRETS) expect(out).not.toContain(s);
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('says already matches / would replace by comparing against the existing hash', async () => {
    const same = await bcrypt.hash(PROD_PW, 4);
    const other = await bcrypt.hash('something-else-entirely', 4);
    const { db } = fakeDb({ gates: { doge: { password_hash: same, version: 2 }, team1: { password_hash: other, version: 1 } } });
    const { out } = await run(db, 'dry');
    expect(out).toMatch(/doge: already matches/);
    expect(out).toMatch(/team1: would replace \(differs\)/);
    expect(out).not.toContain(same);
    expect(out).not.toContain(other);
  });

  it('a missing series is skipped; a missing table is reported and the dry run still works', async () => {
    const { db } = fakeDb({ hasTable: false, missingSeries: ['monad'] });
    const { out } = await run(db, 'dry');
    expect(out).toMatch(/series_site_gates does not exist yet/);
    expect(out).toMatch(/monad: no series \(skip\)/);
    expect(out).toMatch(/team1: would set/);
  });

  it('uses the production value when only a preview value exists', async () => {
    const { db } = fakeDb();
    const p = projects();
    p['rsvpizza-monad'] = [{ id: 'e4', target: ['preview'], value: PREVIEW_PW }];
    const { plans } = await run(db, 'dry', p);
    expect(plans.find((x: any) => x.slug === 'monad').status).toBe('would set (no gate row)');
  });
});

describe('unreadable SITE_PASSWORD (e.g. Vercel sensitive var)', () => {
  const sensitive = () => {
    const p = projects();
    p['rsvpizza-monad'] = [{ id: 'e4', target: ['production', 'preview'], value: '' }];
    return p;
  };

  it('dry run reports a distinct status, not the skip', async () => {
    const { db } = fakeDb();
    const { out } = await run(db, 'dry', sensitive());
    expect(out).toMatch(/monad: SITE_PASSWORD present but unreadable/);
    expect(out).not.toMatch(/monad: no SITE_PASSWORD/);
  });

  it('--apply errors and writes nothing for any brand', async () => {
    const { db, tx } = fakeDb();
    await expect(run(db, 'apply', sensitive())).rejects.toThrow(/present but unreadable for: monad/);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});

describe('import-site-gate-passwords --apply', () => {
  it('upserts a bcrypt hash and an audit row per changed brand; skips matches and brands without a password', async () => {
    const same = await bcrypt.hash(PROD_PW, 4);
    const { db, tx } = fakeDb({ gates: { doge: { password_hash: same, version: 2 } } });
    const { out } = await run(db, 'apply');
    // team1 + monad written (doge already matches, swc has no password)
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    const calls = tx.$executeRawUnsafe.mock.calls as any[];
    const upserts = calls.filter((c) => /INSERT INTO series_site_gates/.test(c[0]));
    const audits = calls.filter((c) => /INSERT INTO series_audit/.test(c[0]));
    expect(upserts).toHaveLength(2);
    expect(audits).toHaveLength(2);
    for (const u of upserts) {
      expect(u[0]).toMatch(/version = series_site_gates\.version \+ 1/);
      expect(await bcrypt.compare(PROD_PW, u[2])).toBe(true);
    }
    for (const a of audits) {
      expect(a[0]).toMatch(/'system', 'system', 'gate.import'/);
      expect(JSON.parse(a[2])).toEqual({ gated: { old: false, new: true } });
    }
    for (const s of ALL_SECRETS) expect(out).not.toContain(s);
    expect(JSON.stringify(audits)).not.toContain(PROD_PW);
  });

  it('refuses to apply when the table is missing', async () => {
    const { db } = fakeDb({ hasTable: false });
    await expect(run(db, 'apply')).rejects.toThrow(/apply the migration first/);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
