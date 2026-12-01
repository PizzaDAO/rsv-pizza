#!/usr/bin/env node
/**
 * wl-multi-domain PR 17a: apply backend/prisma/migrations/20261201_series_site_gates/migration.sql
 *   - new table `series_site_gates` (bcrypt gate password per series), RLS on, no anon/authenticated
 *     grants. Backend-only.
 * Executes the migration FILE (single source of truth). Additive and idempotent (CREATE ... IF NOT
 * EXISTS; REVOKE is a no-op when nothing is granted).
 *
 * APPLY TO PROD BEFORE MERGING the PR: Prisma SELECTs every declared field/relation, so schema.prisma
 * merged ahead of the table 500s event_series queries that touch it (incident 2026-05-17), and CI
 * schema-drift / rls-anon-exposure fail until the table exists.
 *
 * Modes (default is a read-only dry run):
 *   (none)       dry run, read-only: connection target, current state of the table / RLS /
 *                anon+authenticated privileges, and the statements --apply would run.
 *   --apply      the migration in ONE transaction (SET LOCAL lock_timeout + statement_timeout),
 *                verify() inside (throws -> rollback), re-verify after commit.
 *
 *   cd backend && node --env-file=.env scripts/apply-series-site-gates.cjs [--apply]
 *
 * Never a session-level SET (DATABASE_URL is the 6543 transaction pooler); only SET LOCAL inside a
 * transaction. Prints names/counts, never row values.
 */
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const ARGS = process.argv.slice(2);
const MODE = ARGS.includes('--apply') ? 'apply' : 'dry';
const ROLES = ['anon', 'authenticated'];
const MIGRATION = path.join(__dirname, '../prisma/migrations/20261201_series_site_gates/migration.sql');
const TX_OPTS = { timeout: 60000, maxWait: 15000 };

// table -> expected shape. column: [data_type, nullable]
const TABLES = {
  series_site_gates: {
    columns: {
      series_id: ['uuid', false],
      password_hash: ['text', true],
      version: ['integer', false],
      updated_at: ['timestamp with time zone', false],
      updated_by: ['text', true],
    },
    indexes: ['series_site_gates_pkey'],
    fks: 1, // event_series
    checks: 0,
  },
};

/** Split a SQL file into statements (no $$ blocks in this migration; strips -- comments). */
function splitStatements(sql) {
  return sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function tableState(db, table) {
  const [{ exists }] = await db.$queryRawUnsafe(`SELECT to_regclass('public.${table}') IS NOT NULL AS exists`);
  if (!exists) return { exists: false };
  const cols = await db.$queryRawUnsafe(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, table);
  const [{ rls }] = await db.$queryRawUnsafe(
    `SELECT c.relrowsecurity AS rls FROM pg_class c WHERE c.oid = ('public.' || $1)::regclass`, table);
  const idx = {};
  for (const name of TABLES[table].indexes) {
    const [{ ok }] = await db.$queryRawUnsafe(`SELECT to_regclass('public.' || $1) IS NOT NULL AS ok`, name);
    idx[name] = ok;
  }
  const privs = {};
  for (const role of ROLES) {
    const [{ has_role }] = await db.$queryRawUnsafe(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS has_role`, role);
    if (!has_role) { privs[role] = ['(role missing)']; continue; }
    const [p] = await db.$queryRawUnsafe(
      `WITH r AS (SELECT ('public.' || $2)::regclass AS rel)
       SELECT has_any_column_privilege($1, rel, 'SELECT') AS sel,
              has_any_column_privilege($1, rel, 'INSERT') AS ins,
              has_any_column_privilege($1, rel, 'UPDATE') AS upd,
              has_table_privilege($1, rel, 'DELETE') AS del,
              has_table_privilege($1, rel, 'TRUNCATE') AS trunc FROM r`, role, table);
    privs[role] = Object.entries({ SELECT: p.sel, INSERT: p.ins, UPDATE: p.upd, DELETE: p.del, TRUNCATE: p.trunc })
      .filter(([, v]) => v).map(([k]) => k);
  }
  const policies = await db.$queryRawUnsafe(`SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = $1`, table);
  const cons = await db.$queryRawUnsafe(
    `SELECT contype FROM pg_constraint WHERE conrelid = ('public.' || $1)::regclass AND contype IN ('f', 'c')`, table);
  const [{ rows }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS rows FROM "${table}"`);
  return {
    exists: true, cols, rls, idx, privs, policies: policies.map((p) => p.policyname),
    fks: cons.filter((c) => c.contype === 'f').length, checks: cons.filter((c) => c.contype === 'c').length, rows,
  };
}

async function state(db) {
  const out = { tables: {} };
  for (const t of Object.keys(TABLES)) out.tables[t] = await tableState(db, t);
  const [{ n }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM event_series`);
  out.seriesRows = n;
  return out;
}

function problems(s) {
  const out = [];
  for (const [table, spec] of Object.entries(TABLES)) {
    const ts = s.tables[table];
    if (!ts.exists) { out.push(`${table} does not exist`); continue; }
    const tg = Object.fromEntries(ts.cols.map((c) => [c.column_name, c]));
    for (const [c, [t, nullable]] of Object.entries(spec.columns)) {
      if (!tg[c]) { out.push(`${table}.${c} missing`); continue; }
      if (tg[c].data_type !== t) out.push(`${table}.${c}: expected ${t}, got ${tg[c].data_type}`);
      if ((tg[c].is_nullable === 'YES') !== nullable) out.push(`${table}.${c}: nullability differs`);
    }
    for (const name of spec.indexes) if (!ts.idx[name]) out.push(`index ${name} missing`);
    if (ts.fks !== spec.fks) out.push(`${table}: expected ${spec.fks} foreign key(s), got ${ts.fks}`);
    if (ts.checks !== spec.checks) out.push(`${table}: expected ${spec.checks} check constraint(s), got ${ts.checks}`);
    if (!ts.rls) out.push(`${table}: row level security is OFF`);
    for (const role of ROLES) if (ts.privs[role].length) out.push(`${table}: ${role} holds ${ts.privs[role].join('/')}`);
    if (ts.policies.length) out.push(`${table}: unexpected policies: ${ts.policies.join(', ')}`);
  }
  return out;
}

function print(s) {
  console.log(`  event_series: ${s.seriesRows} row(s)`);
  for (const [t, ts] of Object.entries(s.tables)) {
    if (!ts.exists) { console.log(`  ${t}: does not exist`); continue; }
    console.log(`  ${t}: exists, ${ts.rows} row(s), ${ts.cols.length} columns`);
    for (const name of TABLES[t].indexes) console.log(`    index ${name}: ${ts.idx[name] ? 'present' : 'MISSING'}`);
    console.log(`    foreign keys: ${ts.fks}, check constraints: ${ts.checks}`);
    console.log(`    RLS: ${ts.rls ? 'on' : 'OFF'}; policies: ${ts.policies.length ? ts.policies.join(', ') : 'none'}`);
    for (const role of ROLES) console.log(`    ${role}: ${ts.privs[role].length ? ts.privs[role].join('/') : 'no privileges'}`);
  }
}

function target() {
  try {
    const u = new URL(process.env.DATABASE_URL);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return '(DATABASE_URL unparseable)';
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL not set (run with node --env-file=.env)');
  const prisma = new PrismaClient();
  try {
    const stmts = splitStatements(fs.readFileSync(MIGRATION, 'utf8'));
    console.log(`\n=== series_site_gates (${MODE.toUpperCase()}${MODE === 'dry' ? ', read-only' : ''}) ===`);
    console.log(`target: ${target()}`);
    console.log('\ncurrent state:');
    const before = await state(prisma);
    print(before);
    const pb = problems(before);

    if (MODE === 'dry') {
      console.log('\n--apply would run, in ONE transaction (SET LOCAL lock_timeout = 5s, statement_timeout = 30s):');
      for (const s of stmts) console.log(`  ${s.replace(/\s+/g, ' ').slice(0, 150)}${s.replace(/\s+/g, ' ').length > 150 ? ' ...' : ''};`);
      console.log(pb.length
        ? `\nchecks: ${pb.length} problem(s) now (expected before apply): ${pb.join('; ')}`
        : '\nchecks: already applied and correct; --apply would be a no-op.');
      console.log('\nDRY RUN: nothing changed.');
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '5s'`);
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '30s'`);
      for (const s of stmts) await tx.$executeRawUnsafe(s);
      const p = problems(await state(tx));
      if (p.length) throw new Error(`verify failed inside the transaction (rolled back): ${p.join('; ')}`);
    }, TX_OPTS);
    const after = await state(prisma);
    console.log('\nafter commit:');
    print(after);
    const pa = problems(after);
    if (pa.length) throw new Error(`post-commit verify failed: ${pa.join('; ')}`);
    console.log('\nOK: applied and verified.');
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('FAILED:', e.message);
    process.exit(1);
  });
}

module.exports = { MODE, MIGRATION, TABLES, splitStatements, problems };
