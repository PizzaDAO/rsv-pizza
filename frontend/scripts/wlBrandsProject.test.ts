// @vitest-environment node
// Pure-helper tests for scripts/wl-brands-project.mjs (wl-multi-domain PR 17b). Lives under frontend/
// so the frontend vitest run (CI) covers it; the script itself is at <repo>/scripts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import middleware, { resetMultiCaches } from '../middleware';
// @ts-expect-error plain .mjs without types
import * as ops from '../../scripts/wl-brands-project.mjs';

describe('hostsToMove', () => {
  const brand = { siteUrl: 'https://team1.rsv.pizza', siteAliases: ['https://alias.example.org', 'team1.vercel.app'], pendingDomain: null, pendingDomainStatus: null };

  it('is the intersection of the brand DB hosts with the domains on the legacy project', () => {
    expect(ops.hostsToMove(brand, ['team1.rsv.pizza', 'unrelated.example.org'])).toEqual(['team1.rsv.pizza']);
    expect(ops.hostsToMove(brand, ['team1.rsv.pizza', 'alias.example.org'])).toEqual(['alias.example.org', 'team1.rsv.pizza']);
  });

  it('never moves *.vercel.app, rsv.pizza or www.rsv.pizza, even if the DB and project both list them', () => {
    const sneaky = { siteUrl: 'https://www.rsv.pizza', siteAliases: ['https://rsv.pizza', 'https://rsvpizza-team1.vercel.app', 'https://team1.rsv.pizza'] };
    expect(ops.hostsToMove(sneaky, ['www.rsv.pizza', 'rsv.pizza', 'rsvpizza-team1.vercel.app', 'team1.rsv.pizza'])).toEqual(['team1.rsv.pizza']);
    for (const h of ['rsv.pizza', 'www.rsv.pizza', 'x.vercel.app', '']) expect(ops.isDeniedHost(h)).toBe(true);
    expect(ops.isDeniedHost('team1.rsv.pizza')).toBe(false);
  });

  it('includes a pending custom domain only once attached, ready or live', () => {
    for (const status of ['attached', 'ready', 'live']) {
      expect(ops.hostsToMove({ ...brand, pendingDomain: 'pizza.partner.org', pendingDomainStatus: status }, ['team1.rsv.pizza', 'pizza.partner.org'])).toEqual(['pizza.partner.org', 'team1.rsv.pizza']);
    }
    for (const status of ['requested', 'dns_ok', null]) {
      expect(ops.hostsToMove({ ...brand, pendingDomain: 'pizza.partner.org', pendingDomainStatus: status }, ['team1.rsv.pizza', 'pizza.partner.org'])).toEqual(['team1.rsv.pizza']);
    }
  });
});

describe('gateParity', () => {
  it.each([
    [401, 401, true],
    [200, 200, true],
    [200, 307, true],
    [401, 200, false], // legacy gated, shared open: would expose the brand
    [200, 401, false], // legacy open, shared gated: would lock visitors out
    [401, 503, false], // shared gate unavailable
    [401, 404, false], // shared project not serving this brand
  ])('legacy %i / shared %i -> ok=%s', (legacy, shared, ok) => {
    expect(ops.gateParity(legacy, shared).ok).toBe(ok);
  });

  it('says why a legacy-gated / shared-open mismatch aborts', () => {
    expect(ops.gateParity(401, 200).reason).toMatch(/expose a gated brand/);
  });
});

describe('compareEnv', () => {
  it('reports same / differs / missing / unreadable, grouping projects and never values', () => {
    expect(ops.compareEnv({ a: 'x', b: 'x', c: 'x', d: 'x' })).toEqual({ status: 'same', groups: [['a', 'b', 'c', 'd']] });
    expect(ops.compareEnv({ a: 'x', b: 'x', c: 'x', d: 'y' })).toEqual({ status: 'differs', groups: [['a', 'b', 'c'], ['d']] });
    expect(ops.compareEnv({ a: 'x', b: null, c: 'x', d: 'x' }).status).toBe('missing');
    expect(ops.compareEnv({ a: 'x', b: 'unreadable', c: 'x', d: 'x' }).status).toBe('unreadable');
  });
});

describe('envDiff output', () => {
  it('prints names and verdicts only, never a value', async () => {
    const secret = 'super-secret-value-123';
    const v = {
      envList: async () => [{ id: 'e1', key: 'VITE_API_URL', target: ['production', 'preview'] }],
      envValue: async () => secret,
    };
    const lines: string[] = [];
    const out = await ops.envDiff(v, (l: string) => lines.push(l));
    expect(lines.join('\n')).not.toContain(secret);
    expect(lines.join('\n')).not.toContain(ops.sha(secret));
    expect(lines.join('\n')).toMatch(/VITE_API_URL\s+production\s+same in all 4/);
    expect(out.rows.find((r: any) => r.name === 'VITE_API_URL' && r.target === 'production').status).toBe('same');
  });
});

describe('projectCreateBody', () => {
  it('copies the donor settings and git link, not env', () => {
    const body = ops.projectCreateBody({
      framework: 'vite', rootDirectory: 'frontend', buildCommand: 'npm run build', installCommand: 'cd .. && npm ci', nodeVersion: '24.x',
      commandForIgnoringBuildStep: 'git diff --quiet', link: { type: 'github', org: 'PizzaDAO', repo: 'rsv-pizza' }, env: [{ key: 'X' }],
    });
    expect(body).toMatchObject({ name: 'rsvpizza-brands', framework: 'vite', rootDirectory: 'frontend', gitRepository: { type: 'github', repo: 'PizzaDAO/rsv-pizza' } });
    expect(body.env).toBeUndefined();
  });
});

describe('screensVerdict sha prefix', () => {
  it('accepts a short sha that prefixes the full legacy sha', () => {
    const r = { brand: 'team1', pass: true, sha: 'a62fc1e' };
    expect(ops.screensVerdict(r, { slug: 'team1', legacySha: 'a62fc1ef0123456789' }).ok).toBe(true);
    expect(ops.screensVerdict(r, { slug: 'team1', legacySha: 'b62fc1ef0123456789' }).ok).toBe(false);
    expect(ops.screensVerdict({ ...r, sha: 'a62' }, { slug: 'team1', legacySha: 'a62fc1ef0123456789' }).ok).toBe(false);
  });
});

describe('screensVerdict', () => {
  const ok = { brand: 'team1', pass: true, sha: 'abc1234' };
  it('requires a passing run for this brand at the legacy production commit', () => {
    expect(ops.screensVerdict(ok, { slug: 'team1', legacySha: 'abc1234' }).ok).toBe(true);
    expect(ops.screensVerdict(ok, { slug: 'doge', legacySha: 'abc1234' }).ok).toBe(false);
    expect(ops.screensVerdict({ ...ok, pass: false }, { slug: 'team1', legacySha: 'abc1234' }).ok).toBe(false);
    expect(ops.screensVerdict({ ...ok, sha: 'zzz9999' }, { slug: 'team1', legacySha: 'abc1234' }).ok).toBe(false);
    expect(ops.screensVerdict({ ...ok, sha: null }, { slug: 'team1', legacySha: 'abc1234' }).ok).toBe(false);
    expect(ops.screensVerdict(null, { slug: 'team1', legacySha: 'abc1234' }).ok).toBe(false);
  });
});

describe('cli + keys', () => {
  it('parses subcommands and flags and rejects unknown flags', () => {
    expect(ops.parseCli(['move', 'team1', '--rollback', '--apply'])).toEqual({ cmd: 'move', slug: 'team1', flags: { rollback: true, apply: true } });
    expect(ops.parseCli(['move', 'doge', '--screens', '/x']).flags.screens).toBe('/x');
    expect(() => ops.parseCli(['setup', '--force'])).toThrow();
  });
  it('generates a gate key long enough for the backend (>= 32) and different each time', () => {
    const a = ops.newGateKey();
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(ops.newGateKey()).not.toBe(a);
  });
});


describe('move preflight against the REAL middleware', () => {
  const KEY = 'k'.repeat(40);
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    vi.stubEnv('VITE_BRAND_MULTI', '1');
    vi.stubEnv('VITE_BRAND_RUNTIME', '1');
    vi.stubEnv('SITE_GATE_KEY', KEY);
    vi.stubEnv('VITE_API_URL', 'https://api.example.org');
    resetMultiCaches();
    // Every rsv.pizza / vercel.app request goes through the real middleware; the backend is faked.
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const u = new URL(String(input));
      if (u.origin === 'https://api.example.org') {
        if (u.pathname === '/api/site-gate/state') return new Response(JSON.stringify({ known: true, seriesId: 's-team1', gated: true, v: 1 }), { status: 200 });
        return new Response('{}', { status: 404 });
      }
      const res = await middleware(new Request(u.toString(), { headers: init?.headers }));
      if (res.headers.get('x-middleware-next') === '1') {
        // pass-through: stand in for the static function that serves the asset
        return new Response(u.pathname === '/brand-config.js' ? 'window.__BRAND__={"slug":"team1"};' : '<html></html>', { status: 200 });
      }
      return res;
    }) as any;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    process.exitCode = 0;
  });

  it('brand-config.js is readable on a GATED host (an open asset); the HTML page is the 401 gate', async () => {
    const js = await ops.fetchBrandConfigJs(ops.SHARED_ALIAS, 'team1');
    expect(js.status).toBe(200);
    expect(js.text).toContain('"slug":"team1"');
    const legacy = await ops.fetchBrandConfigJs('team1.rsv.pizza', null);
    expect(legacy.status).toBe(200);
    const page = await fetch(`https://${ops.SHARED_ALIAS}/`, { headers: { Accept: 'text/html', Cookie: 'wl_brand=team1' } });
    expect(page.status).toBe(401);
  });

  it('move without --apply makes no POST/PATCH and preflight 3 and 4 pass for a gated brand', async () => {
    const post = vi.fn();
    const patch = vi.fn();
    const v = {
      project: async (n: string) => ({ id: `id-${n}`, name: n }),
      domains: async () => ['team1.rsv.pizza'],
      latestProdSha: async () => ({ sha: 'abc1234' }),
      get: vi.fn(),
      post,
      patch,
    };
    const lines: string[] = [];
    await ops.cmdMove(v, 'team1', { apply: false, screens: '/nonexistent' }, (l: string) => lines.push(l), {
      dbBrand: async () => ({ siteUrl: 'https://team1.rsv.pizza', siteAliases: [] }),
    });
    const text = lines.join('\n');
    expect(post).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
    expect(text).toMatch(/preflight 3 .*-> ok/);
    expect(text).toMatch(/preflight 4 gate parity: legacy 401, shared 401 -> ok/);
  });
});

describe('moveBack', () => {
  it('tries every host, verifies each, and reports the ones that did not move', async () => {
    const calls: string[] = [];
    const v = {
      post: async (p: string) => {
        calls.push(p);
        if (p.includes('b.example.org')) throw new Error('boom');
      },
      domains: async () => ['a.example.org'], // c is not listed after its move-back
    };
    const stuck = await ops.moveBack(v, ['a.example.org', 'b.example.org', 'c.example.org'], 'from', 'to', 'id', () => {});
    expect(calls).toHaveLength(3);
    expect(stuck).toEqual(['b.example.org', 'c.example.org']);
  });
});
