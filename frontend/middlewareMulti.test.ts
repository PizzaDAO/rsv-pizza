// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import middleware, { effectiveBrand, gateCookieValue, resetMultiCaches } from './middleware';
import { effectiveBrand as apiEffectiveBrand } from './api/_brandConfig';
import { pickBundledBrand } from './src/config/brandRuntime';

const INDEX = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const KEY = 'k'.repeat(40);
const PASSWORD = 'correct horse';

const SERIES: Record<string, { seriesId: string; gated: boolean; v: number }> = {
  'host:doge.rsv.pizza': { seriesId: 's-doge', gated: true, v: 3 },
  'host:doge-alias.example.org': { seriesId: 's-doge', gated: true, v: 3 },
  'host:team1.rsv.pizza': { seriesId: 's-team1', gated: true, v: 3 },
  'host:open.rsv.pizza': { seriesId: 's-open', gated: false, v: 1 },
  'slug:doge': { seriesId: 's-doge', gated: true, v: 3 },
  'slug:team1': { seriesId: 's-team1', gated: true, v: 3 },
};

const CFG = {
  seriesId: 's-open',
  slug: 'open',
  name: 'Open Pizza',
  tagline: 'Slices',
  description: 'About Open',
  url: 'https://open.rsv.pizza',
  logoUrl: '/brands/open/logo.png',
  ogImageUrl: 'https://cdn.example.org/og.png',
  hasCustomOgImage: true,
};

interface Mock {
  stateCalls: string[];
  verifyCalls: Array<{ headers: Headers; body: any }>;
  verifyReply: () => Response;
  stateDown: boolean;
}
let mock: Mock;
const realFetch = globalThis.fetch;

function installFetch() {
  mock = {
    stateCalls: [],
    verifyCalls: [],
    verifyReply: () => new Response(JSON.stringify({ ok: false }), { status: 200 }),
    stateDown: false,
  };
  globalThis.fetch = vi.fn(async (input: any, init?: any) => {
    const u = new URL(String(input));
    if (u.origin === 'https://api.example.org' && u.pathname === '/api/site-gate/state') {
      mock.stateCalls.push(u.search);
      if (mock.stateDown) return new Response('{}', { status: 503 });
      const auth = new Headers(init?.headers).get('authorization');
      if (auth !== `Bearer ${KEY}`) return new Response('{}', { status: 401 });
      const key = u.searchParams.get('host') ? `host:${u.searchParams.get('host')}` : `slug:${u.searchParams.get('slug')}`;
      const s = SERIES[key];
      return new Response(JSON.stringify(s ? { known: true, ...s } : { known: false }), { status: 200 });
    }
    if (u.origin === 'https://api.example.org' && u.pathname === '/api/site-gate/verify') {
      mock.verifyCalls.push({ headers: new Headers(init?.headers), body: JSON.parse(init.body) });
      return mock.verifyReply();
    }
    if (u.pathname === '/api/brand-config') return new Response(JSON.stringify(CFG), { status: 200 });
    if (u.pathname.startsWith('/api/events/')) {
      const seriesId = u.pathname.endsWith('/other') ? 's-else' : 's-open';
      return new Response(JSON.stringify({ event: { id: 'p1', name: 'London Night', eventSeriesId: seriesId } }), { status: 200 });
    }
    return new Response(INDEX, { status: 200 });
  }) as any;
}

const isNext = (r: Response) => r.headers.get('x-middleware-next') === '1';
const html = { accept: 'text/html' };
const post = (host: string, password: string, headers: Record<string, string> = {}, next = '/some-event') =>
  middleware(
    new Request(`https://${host}/__gate`, {
      method: 'POST',
      body: new URLSearchParams({ password, next }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    }),
  );

beforeEach(() => {
  vi.stubEnv('VITE_BRAND_MULTI', '1');
  vi.stubEnv('VITE_BRAND_RUNTIME', '1');
  vi.stubEnv('SITE_GATE_KEY', KEY);
  vi.stubEnv('VITE_API_URL', 'https://api.example.org');
  resetMultiCaches();
  installFetch();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('multi mode: brand selection', () => {
  it('answers the neutral 404 (noindex) for a host the backend does not know', async () => {
    const res = await middleware(new Request('https://nobody.example.org/', { headers: html }));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-wl-multi')).toBe('1');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const body = await res.text();
    expect(body).toContain('Unknown site.');
    expect(body).not.toContain('?brand=');
    expect(body).not.toMatch(/doge|team1/i);
  });

  it('a vercel.app host with no cookie gets the 404 plus the ?brand= hint, never the SPA', async () => {
    const res = await middleware(new Request('https://rsvpizza-brands-git-x-pizza-dao.vercel.app/', { headers: html }));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await res.text()).toContain('?brand=');
    expect(mock.stateCalls).toHaveLength(0);
  });

  it('?brand= on *.vercel.app redirects without the param and sets the public cookie', async () => {
    const res = await middleware(new Request('https://x-pizza-dao.vercel.app/events?brand=Doge&a=1'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/events?a=1');
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toContain('wl_brand=doge');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('HttpOnly');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('an empty ?brand= clears the cookie; an invalid slug is a 400', async () => {
    const clear = await middleware(new Request('https://x-pizza-dao.vercel.app/?brand='));
    expect(clear.status).toBe(303);
    expect(clear.headers.get('set-cookie')).toContain('Max-Age=0');
    const bad = await middleware(new Request('https://x-pizza-dao.vercel.app/?brand=a%20b%3Cscript'));
    expect(bad.status).toBe(400);
    expect(bad.headers.get('set-cookie')).toBeNull();
  });

  it('?brand= cannot become an open redirect', async () => {
    const res = await middleware(new Request('https://x-pizza-dao.vercel.app//evil.example.org?brand=doge'));
    expect(res.headers.get('location')).toBe('/');
  });

  it('ignores ?brand= and the wl_brand cookie on real hosts and on vercel.app look-alikes', async () => {
    for (const host of ['doge.rsv.pizza', 'vercel.app.evil.example.org']) {
      resetMultiCaches();
      const res = await middleware(new Request(`https://${host}/?brand=team1`, { headers: { ...html, cookie: 'wl_brand=team1' } }));
      expect(res.status).not.toBe(303);
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    // The state lookup used the host, not the cookie/query slug.
    expect(mock.stateCalls[0]).toBe('?host=doge.rsv.pizza');
  });

  it('on vercel.app the wl_brand cookie picks the series (slug lookup)', async () => {
    const res = await middleware(new Request('https://x-pizza-dao.vercel.app/', { headers: { ...html, cookie: 'wl_brand=team1' } }));
    expect(res.status).toBe(401);
    expect(mock.stateCalls).toEqual(['?slug=team1']);
  });
});

describe('multi mode: per-host gate', () => {
  it('shows the form (401) with x-wl-multi when gated and no cookie', async () => {
    const res = await middleware(new Request('https://doge.rsv.pizza/some-event', { headers: html }));
    expect(res.status).toBe(401);
    expect(res.headers.get('x-wl-multi')).toBe('1');
    expect(await res.text()).toContain('type="password"');
  });

  it('passes straight through (x-wl-multi set) when the series has no gate', async () => {
    const res = await middleware(new Request('https://open.rsv.pizza/', { headers: html }));
    expect(isNext(res)).toBe(true);
    expect(res.headers.get('x-wl-multi')).toBe('1');
  });

  it('POST /__gate forwards to verify with the bearer and client ip, then sets a host-only v2 cookie', async () => {
    mock.verifyReply = () => new Response(JSON.stringify({ ok: true, seriesId: 's-doge', v: 3 }), { status: 200 });
    const res = await post('doge.rsv.pizza', PASSWORD, { 'x-real-ip': '203.0.113.7' }, '/some-event?x=1');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/some-event?x=1');
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^site_gate=v2\.3\.[0-9a-f]{64};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie).not.toContain(PASSWORD);
    const call = mock.verifyCalls[0];
    expect(call.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(call.headers.get('x-gate-client-ip')).toBe('203.0.113.7');
    expect(call.body).toEqual({ host: 'doge.rsv.pizza', password: PASSWORD });
  });

  it('always sends x-gate-client-ip: first x-forwarded-for hop, else "unknown"', async () => {
    await post('doge.rsv.pizza', PASSWORD, { 'x-forwarded-for': '198.51.100.9, 10.0.0.1' });
    expect(mock.verifyCalls[0].headers.get('x-gate-client-ip')).toBe('198.51.100.9');
    await post('doge.rsv.pizza', PASSWORD);
    expect(mock.verifyCalls[1].headers.get('x-gate-client-ip')).toBe('unknown');
  });

  it('the minted cookie unlocks the same host, and only that host and version', async () => {
    const cookie = (await gateCookieValue(KEY, 'doge.rsv.pizza', 's-doge', 3));
    const withCookie = (host: string, c = cookie) => middleware(new Request(`https://${host}/x`, { headers: { ...html, cookie: `site_gate=${c}` } }));

    expect(isNext(await withCookie('doge.rsv.pizza'))).toBe(true);
    // another brand, the same brand's alias host, and a preview host all reject it
    expect((await withCookie('team1.rsv.pizza')).status).toBe(401);
    expect((await withCookie('doge-alias.example.org')).status).toBe(401);
    const preview = await middleware(new Request('https://x-pizza-dao.vercel.app/x', { headers: { ...html, cookie: `site_gate=${cookie}; wl_brand=doge` } }));
    expect(preview.status).toBe(401);
    // old version, v1-style cookie and junk
    expect((await withCookie('doge.rsv.pizza', await gateCookieValue(KEY, 'doge.rsv.pizza', 's-doge', 2))).status).toBe(401);
    expect((await withCookie('doge.rsv.pizza', 'a'.repeat(64))).status).toBe(401);
    expect((await withCookie('doge.rsv.pizza', 'v2.3.' + 'a'.repeat(64))).status).toBe(401);
  });

  it('a doge cookie replayed against team1 on the same preview host is rejected (series id is in the HMAC)', async () => {
    const host = 'x-pizza-dao.vercel.app';
    const dogeCookie = await gateCookieValue(KEY, host, 's-doge', 3);
    const res = await middleware(new Request(`https://${host}/`, { headers: { ...html, cookie: `site_gate=${dogeCookie}; wl_brand=team1` } }));
    expect(res.status).toBe(401);
    const ok = await middleware(new Request(`https://${host}/`, { headers: { ...html, cookie: `site_gate=${dogeCookie}; wl_brand=doge` } }));
    expect(isNext(ok)).toBe(true);
  });

  it('trusts the v returned by verify and refreshes the cached state (no re-prompt right after a password change)', async () => {
    // cache v=3 first
    await middleware(new Request('https://doge.rsv.pizza/', { headers: html }));
    mock.verifyReply = () => new Response(JSON.stringify({ ok: true, seriesId: 's-doge', v: 4 }), { status: 200 });
    const login = await post('doge.rsv.pizza', PASSWORD);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    expect(cookie).toMatch(/^site_gate=v2\.4\./);
    const stateCallsBefore = mock.stateCalls.length;
    const res = await middleware(new Request('https://doge.rsv.pizza/x', { headers: { ...html, cookie } }));
    expect(isNext(res)).toBe(true);
    expect(mock.stateCalls.length).toBe(stateCallsBefore); // served from the refreshed cache
  });

  it('a cookie with a NEWER v than the cached state triggers one re-fetch instead of a re-prompt', async () => {
    await middleware(new Request('https://doge.rsv.pizza/', { headers: html })); // caches v=3
    SERIES['host:doge.rsv.pizza'] = { seriesId: 's-doge', gated: true, v: 4 }; // password changed; another isolate minted v4
    const cookie = await gateCookieValue(KEY, 'doge.rsv.pizza', 's-doge', 4);
    const before = mock.stateCalls.length;
    const res = await middleware(new Request('https://doge.rsv.pizza/x', { headers: { ...html, cookie: `site_gate=${cookie}` } }));
    SERIES['host:doge.rsv.pizza'] = { seriesId: 's-doge', gated: true, v: 3 };
    expect(isNext(res)).toBe(true);
    expect(mock.stateCalls.length).toBe(before + 1);
  });

  it('a forged newer-v cookie still fails (re-fetch happens, hmac does not match)', async () => {
    await middleware(new Request('https://doge.rsv.pizza/', { headers: html }));
    const res = await middleware(new Request('https://doge.rsv.pizza/x', { headers: { ...html, cookie: `site_gate=v2.9.${'a'.repeat(64)}` } }));
    expect(res.status).toBe(401);
  });

  it('wrong password: 401 form, no cookie', async () => {
    const res = await post('doge.rsv.pizza', 'nope');
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.text()).toContain('Incorrect password.');
  });

  it('rate limited: 429 form with the wait in minutes', async () => {
    mock.verifyReply = () => new Response(JSON.stringify({ error: 'too many attempts', retryAfter: 600 }), { status: 429 });
    const res = await post('doge.rsv.pizza', 'nope');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('600');
    expect(await res.text()).toContain('Too many attempts, try again in 10 minutes.');
  });

  it('backend error: 503 form saying to try again', async () => {
    mock.verifyReply = () => new Response('{}', { status: 503 });
    const res = await post('doge.rsv.pizza', 'nope');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('Try again shortly.');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('rejects an empty or oversized password without calling the backend', async () => {
    expect((await post('doge.rsv.pizza', '')).status).toBe(401);
    expect((await post('doge.rsv.pizza', 'x'.repeat(201))).status).toBe(401);
    expect(mock.verifyCalls).toHaveLength(0);
  });

  it('does not allow open redirects via next', async () => {
    mock.verifyReply = () => new Response(JSON.stringify({ ok: true, seriesId: 's-doge', v: 3 }), { status: 200 });
    for (const evil of ['//evil.example.org', 'https://evil.example.org', '/\\evil.example.org', '/\t/evil.com', '/\n/evil.com', '/caf\u00e9\u4e2d', '/a\u0000b']) {
      expect((await post('doge.rsv.pizza', PASSWORD, {}, evil)).headers.get('location')).toBe('/');
    }
  });

  it('the bypass header skips the gate', async () => {
    const secret = 'b'.repeat(40);
    vi.stubEnv('SITE_GATE_BYPASS', secret);
    const ok = await middleware(new Request('https://doge.rsv.pizza/', { headers: { ...html, 'x-site-gate-bypass': secret } }));
    expect(isNext(ok)).toBe(true);
    const bad = await middleware(new Request('https://doge.rsv.pizza/', { headers: { ...html, 'x-site-gate-bypass': 'c'.repeat(40) } }));
    expect(bad.status).toBe(401);
  });

  it('refuses the bypass secret as a query param, and ignores the header when the secret is unset, empty or under 32 chars', async () => {
    const secret = 'b'.repeat(40);
    vi.stubEnv('SITE_GATE_BYPASS', secret);
    const q = await middleware(new Request(`https://doge.rsv.pizza/some-event?x-site-gate-bypass=${secret}`, { headers: html }));
    expect(q.status).toBe(401);
    for (const bad of [undefined, '', 'a'.repeat(31)]) {
      if (bad === undefined) delete process.env.SITE_GATE_BYPASS;
      else vi.stubEnv('SITE_GATE_BYPASS', bad);
      const res = await middleware(new Request('https://doge.rsv.pizza/some-event', { headers: { ...html, 'x-site-gate-bypass': bad ?? 'anything' } }));
      expect(res.status).toBe(401);
    }
  });

  it('gates an allowlisted file requested as a page, and non-allowlisted paths even with Accept */*', async () => {
    expect((await middleware(new Request('https://doge.rsv.pizza/logo.png', { headers: { accept: 'text/html,application/xhtml+xml' } }))).status).toBe(401);
    for (const p of ['/x.png', '/index.html', '/cdn/a.jpg']) {
      expect((await middleware(new Request(`https://doge.rsv.pizza${p}`, { headers: { accept: '*/*' } }))).status).toBe(401);
    }
  });

  it('fails closed (503, no-store) on a cold isolate with the backend down; open assets still pass', async () => {
    mock.stateDown = true;
    const page = await middleware(new Request('https://doge.rsv.pizza/', { headers: html }));
    expect(page.status).toBe(503);
    expect(page.headers.get('cache-control')).toBe('no-store');
    const asset = await middleware(new Request('https://doge.rsv.pizza/assets/a.js'));
    expect(isNext(asset)).toBe(true);
    const cfgJs = await middleware(new Request('https://doge.rsv.pizza/brand-config.js'));
    expect(isNext(cfgJs)).toBe(true);
  });

  it('fails closed when SITE_GATE_KEY is unset', async () => {
    vi.stubEnv('SITE_GATE_KEY', '');
    const res = await middleware(new Request('https://doge.rsv.pizza/', { headers: html }));
    expect(res.status).toBe(503);
  });

  it('keeps serving the last good gate state when a refresh fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    const cookie = await gateCookieValue(KEY, 'doge.rsv.pizza', 's-doge', 3);
    const req = () => new Request('https://doge.rsv.pizza/x', { headers: { ...html, cookie: `site_gate=${cookie}` } });
    expect(isNext(await middleware(req()))).toBe(true);
    mock.stateDown = true;
    vi.setSystemTime(new Date('2026-12-01T12:02:00Z'));
    expect(isNext(await middleware(req()))).toBe(true);
    // a gated visitor without a cookie is still gated while stale
    expect((await middleware(new Request('https://doge.rsv.pizza/x', { headers: html }))).status).toBe(401);
  });
});

describe('multi mode: crawler meta per host', () => {
  const crawler = { 'user-agent': 'facebookexternalhit/1.1' };

  it('/events gets the brand meta, not the static RSV.Pizza tags', async () => {
    const res = await middleware(new Request('https://open.rsv.pizza/events', { headers: crawler }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('<title>Open Pizza - Slices</title>');
    expect(body).toContain('og:url" content="https://open.rsv.pizza/"');
    expect(res.headers.get('x-wl-multi')).toBe('1');
    expect(res.headers.get('cache-control')).toContain('s-maxage=300');
  });

  it('an event of this brand gets event meta; another brand\'s event gets the brand home meta', async () => {
    const ok = await (await middleware(new Request('https://open.rsv.pizza/london', { headers: crawler }))).text();
    expect(ok).toContain('<title>London Night | Open Pizza</title>');
    const other = await (await middleware(new Request('https://open.rsv.pizza/other', { headers: crawler }))).text();
    expect(other).toContain('<title>Open Pizza - Slices</title>');
  });

  it('vercel.app responses are never cached by a shared CDN and are noindex', async () => {
    vi.stubEnv('SITE_GATE_KEY', KEY);
    SERIES['slug:open'] = { seriesId: 's-open', gated: false, v: 1 };
    const res = await middleware(new Request('https://x-pizza-dao.vercel.app/events', { headers: { ...crawler, cookie: 'wl_brand=open' } }));
    delete SERIES['slug:open'];
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('browsers pass through untouched', async () => {
    const res = await middleware(new Request('https://open.rsv.pizza/events', { headers: { 'user-agent': 'Mozilla/5.0' } }));
    expect(isNext(res)).toBe(true);
  });
});

describe('the default site (VITE_BRAND_MULTI unset) has no multi behaviour', () => {
  it('never sets x-wl-multi, never calls site-gate, and does not treat vercel.app specially', async () => {
    vi.stubEnv('VITE_BRAND_MULTI', '');
    const res = await middleware(new Request('https://x-pizza-dao.vercel.app/?brand=doge', { headers: html }));
    expect(isNext(res)).toBe(true);
    expect(res.headers.get('x-wl-multi')).toBeNull();
    expect(mock.stateCalls).toHaveLength(0);
  });
});

describe('effectiveBrand parity (middleware / api / bundled app)', () => {
  const cases: Array<[string, string | null]> = [
    ['doge.rsv.pizza', null],
    ['doge.rsv.pizza', 'wl_brand=team1'],
    ['DOGE.RSV.PIZZA', null],
    ['x-pizza-dao.vercel.app', null],
    ['x-pizza-dao.vercel.app', 'a=1; wl_brand=team1'],
    ['x-pizza-dao.vercel.app', 'wl_brand=Not A Slug'],
    ['x-pizza-dao.vercel.app', 'wl_brand='],
    ['vercel.app.evil.example.org', 'wl_brand=team1'],
    ['evilvercel.app', 'wl_brand=team1'],
    ['x-pizza-dao.vercel.app', 'wl_brand=team1; wl_brand=doge'],
    ['', null],
  ];
  const configs = [
    { slug: 'doge', domain: 'doge.rsv.pizza', hosts: ['doge.rsv.pizza', 'doge-alias.example.org'] },
    { slug: 'team1', domain: 'team1.rsv.pizza', hosts: ['team1.rsv.pizza'] },
  ];
  it.each(cases)('%s / %s', (host, cookie) => {
    const m = effectiveBrand(host, cookie);
    expect(apiEffectiveBrand(host, cookie)).toEqual(m);
    const picked = pickBundledBrand(configs, host, cookie) as { slug?: string } | undefined;
    if (!m) expect(picked).toBeUndefined();
    else if (m.kind === 'slug') expect(picked?.slug).toBe(m.slug);
    else expect(picked?.slug).toBe(configs.find((c) => c.hosts.includes(m.host))?.slug);
  });
});
