/**
 * series_site_gates migration + runner, statically (no DB): the SQL is what the runner executes,
 * the table gets RLS + REVOKE and is on the anon-no-access list, nothing destructive or
 * session-level, the runner's expected spec matches the file and the Prisma model, the default mode
 * is the dry run, and `problems()` flags each unsafe state.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const runner = require('./apply-series-site-gates.cjs');
const SQL: string = fs.readFileSync(runner.MIGRATION, 'utf8');
const RUNNER_SRC = fs.readFileSync(require.resolve('./apply-series-site-gates.cjs'), 'utf8');
const stmts: string[] = runner.splitStatements(SQL);

describe('20261201_series_site_gates migration.sql', () => {
  it('is additive: no DROP / DELETE / TRUNCATE / GRANT / policy / realtime / BEGIN / SET', () => {
    const body = stmts.join(';\n');
    expect(body).not.toMatch(/\bDROP\b|(?<!ON )\bDELETE\b|\bTRUNCATE\b|\bGRANT\b|CREATE POLICY|supabase_realtime|\$\$/i);
    for (const s of stmts) expect(s).not.toMatch(/^(BEGIN|COMMIT|SET)\b/i);
  });

  it('creates exactly series_site_gates and locks it down (RLS on, REVOKE anon + authenticated)', () => {
    const created = [...SQL.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map((m) => m[1]);
    expect(created).toEqual(['series_site_gates']);
    expect(SQL).toContain('ALTER TABLE "series_site_gates" ENABLE ROW LEVEL SECURITY;');
    expect(SQL).toContain('REVOKE ALL ON "series_site_gates" FROM anon;');
    expect(SQL).toContain('REVOKE ALL ON "series_site_gates" FROM authenticated;');
    const alters = [...SQL.matchAll(/ALTER TABLE "(\w+)"/g)].map((m) => m[1]);
    expect(alters.every((t) => t === 'series_site_gates')).toBe(true);
  });

  it('cascades from event_series and keeps the hash nullable (NULL = gate off)', () => {
    expect(SQL).toContain('REFERENCES "event_series"("id") ON DELETE CASCADE');
    expect(SQL).toMatch(/"password_hash" TEXT,/);
    expect(SQL).toMatch(/"version"\s+INTEGER NOT NULL DEFAULT 1/);
  });

  it('is listed in scripts/anon-no-access-tables.json (CI guard C1)', () => {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, '../../scripts/anon-no-access-tables.json'), 'utf8'));
    for (const t of Object.keys(runner.TABLES)) expect(list.tables).toContain(t);
  });

  it('every Prisma-declared column of SeriesSiteGate exists in the migration', () => {
    const schema = fs.readFileSync(path.join(__dirname, '../prisma/schema.prisma'), 'utf8');
    const block = schema.match(/model SeriesSiteGate \{[\s\S]*?\n\}/)![0];
    const mapped = [...block.matchAll(/(?<!@)@map\("(\w+)"\)/g)].map((m) => m[1]);
    const cols = Object.keys(runner.TABLES.series_site_gates.columns);
    for (const c of mapped.filter((c) => c !== 'series_site_gates')) expect(cols, c).toContain(c);
    for (const c of cols) expect(SQL, c).toContain(`"${c}"`);
    expect(block).toContain('@@map("series_site_gates")');
  });
});

describe('apply-series-site-gates.cjs', () => {
  it('defaults to the dry run and never issues a session-level SET', () => {
    expect(runner.MODE).toBe('dry'); // vitest passes no --apply
    const sets = [...RUNNER_SRC.matchAll(/`SET\s+(\w+)/g)].map((m) => m[1]);
    expect(sets.length).toBeGreaterThan(0);
    expect(sets.every((w) => w === 'LOCAL')).toBe(true);
  });

  it('only writes behind --apply', () => {
    const dryReturn = RUNNER_SRC.indexOf("console.log('\\nDRY RUN: nothing changed.');");
    const firstWrite = RUNNER_SRC.indexOf('$executeRawUnsafe');
    expect(dryReturn).toBeGreaterThan(0);
    expect(firstWrite).toBeGreaterThan(dryReturn);
  });

  const good = () => {
    const spec = runner.TABLES.series_site_gates;
    return {
      seriesRows: 6,
      tables: {
        series_site_gates: {
          exists: true, rows: 0, rls: true, policies: [], fks: spec.fks, checks: spec.checks,
          privs: { anon: [], authenticated: [] },
          idx: Object.fromEntries(spec.indexes.map((i: string) => [i, true])),
          cols: Object.entries(spec.columns).map(([c, [t, nullable]]: any) => ({
            column_name: c, data_type: t, is_nullable: nullable ? 'YES' : 'NO',
          })),
        } as any,
      },
    };
  };

  it('passes a correct state', () => {
    expect(runner.problems(good())).toEqual([]);
  });

  it('flags a missing table, a missing column, RLS off, an anon grant, an authenticated grant and a policy', () => {
    const a = good(); a.tables.series_site_gates = { exists: false };
    expect(runner.problems(a)).toContain('series_site_gates does not exist');

    const b = good(); b.tables.series_site_gates.cols.pop();
    expect(runner.problems(b).join()).toMatch(/series_site_gates\.\w+ missing/);

    const c = good(); c.tables.series_site_gates.rls = false;
    expect(runner.problems(c).join()).toMatch(/row level security is OFF/);

    const d = good(); d.tables.series_site_gates.privs.anon = ['SELECT'];
    expect(runner.problems(d).join()).toMatch(/anon holds SELECT/);

    const e = good(); e.tables.series_site_gates.privs.authenticated = ['INSERT'];
    expect(runner.problems(e).join()).toMatch(/authenticated holds INSERT/);

    const f = good(); f.tables.series_site_gates.policies = ['p'];
    expect(runner.problems(f).join()).toMatch(/unexpected policies/);

    const g = good(); g.tables.series_site_gates.fks = 0;
    expect(runner.problems(g).join()).toMatch(/foreign key/);
  });
});
