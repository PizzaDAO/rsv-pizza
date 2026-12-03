// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import handler from './[slug]';

function run(slug: unknown, ua = 'Mozilla/5.0') {
  const res: any = {
    status: vi.fn(() => res),
    setHeader: vi.fn(() => res),
    send: vi.fn(() => res),
    redirect: vi.fn(() => res),
  };
  return handler({ query: { slug }, headers: { 'user-agent': ua } } as any, res).then(() => res);
}

describe('event/[slug] redirect (open redirect guard)', () => {
  it.each(['my-party', 'abc_123', 'ABC', 'sãopaulo', 'alicante(alacant)', '北京市'])('redirects %s', async (s) => {
    const res = await run(s);
    expect(res.redirect).toHaveBeenCalledWith(302, `/${s}`);
  });

  it.each(['/evil.com', '\\evil.com', '//evil.com', 'a/b', 'evil.com', 'http:evil', '', ['a', 'b'], undefined])(
    '404s for %j',
    async (s) => {
      const res = await run(s);
      expect(res.redirect).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
    },
  );
});

describe('event/[slug] in multi mode', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
  });

  function runHost(slug: string, host: string, cookie?: string) {
    const res: any = {
      status: vi.fn(() => res),
      setHeader: vi.fn(() => res),
      send: vi.fn(() => res),
      redirect: vi.fn(() => res),
    };
    return handler({ query: { slug }, headers: { 'user-agent': 'facebookexternalhit/1.1', host, ...(cookie ? { cookie } : {}) } } as any, res).then(() => res);
  }

  it('takes site url, name and series scope from the host brand config; unknown host is a 404', async () => {
    vi.stubEnv('VITE_BRAND_MULTI', '1');
    vi.stubEnv('VITE_BRAND_SERIES_SLUG', 'ignored');
    globalThis.fetch = vi.fn(async (input: any) => {
      const u = String(input);
      if (u.includes('/api/brand-config?host=brand-a.example.org')) {
        return new Response(JSON.stringify({ slug: 'a', seriesId: 'series-a', name: 'Brand A', url: 'https://brand-a.example.org', ogImageUrl: 'https://cdn.example.org/a.png' }), { status: 200 });
      }
      if (u.includes('/api/brand-config')) return new Response('{}', { status: 404 });
      if (u.includes('custom_url=eq.mine')) return new Response(JSON.stringify([{ name: 'Mine', custom_url: 'mine', invite_code: 'x', event_series_id: 'series-a' }]), { status: 200 });
      if (u.includes('custom_url=eq.theirs')) return new Response(JSON.stringify([{ name: 'Theirs', custom_url: 'theirs', invite_code: 'y', event_series_id: 'series-b' }]), { status: 200 });
      return new Response('[]', { status: 200 });
    }) as any;

    const mine = await runHost('mine', 'brand-a.example.org');
    const html = mine.send.mock.calls[0][0] as string;
    expect(html).toContain('<title>Mine | Brand A</title>');
    expect(html).toContain('og:url" content="https://brand-a.example.org/mine"');
    expect(html).toContain('og:site_name" content="Brand A"');

    // another series' event looks like an unknown slug, with this brand's fallback image
    const theirs = await runHost('theirs', 'brand-a.example.org');
    const nf = theirs.send.mock.calls[0][0] as string;
    expect(nf).toContain('Event Not Found | Brand A');
    expect(nf).toContain('https://cdn.example.org/a.png');

    const unknown = await runHost('mine', 'nobody.example.org');
    expect(unknown.status).toHaveBeenCalledWith(404);
    // vercel.app with no cookie is no brand either
    const bare = await runHost('mine', 'x-pizza-dao.vercel.app');
    expect(bare.status).toHaveBeenCalledWith(404);
  });
});
