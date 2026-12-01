import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { contrastRatio } from '../../../config/themeTokens';
import {
  buildStandardFlyerTemplate, standardFlyerArtUrl, sameOriginLogoPath, standardInks, NEUTRAL_TOKENS,
  type StandardFlyerSeries,
} from './standardFlyer';
import { BLANK_TEMPLATE } from './standardPosterConfig';

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../backend/src/lib/themeTokens.fixture.json'), 'utf8'),
) as { valid: { input: unknown; tokens: any }[] };

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const UUID = '33333333-3333-4333-8333-333333333333';
const POSTER_ART = `/cdn/brand-assets/${ID}/flyerPoster/${UUID}.png`;
const ROLLUP_ART = `/cdn/brand-assets/${ID}/flyerRollup/${UUID}.webp`;

const tok = (over: Record<string, string>) => ({
  mode: 'light', bg: '#ffffff', surface: '#f4f4f5', text: '#111111', textMuted: '#52525b', accent: '#6e54ff',
  onAccent: '#ffffff', border: '#d4d4d8', radius: 'soft', fontHeading: 'inter', fontBody: 'inter', ...over,
});

const ALLOWED = (u: string) => /^\/cdn\/brand-assets\//.test(u) || /^\/brands\//.test(u) || u === BLANK_TEMPLATE;
const imageUrls = (t: ReturnType<typeof buildStandardFlyerTemplate>) =>
  [t.poster, t.rollup].flatMap((c) => [c.templatePath, c.fullResUrl, c.standard?.logo?.src].filter(Boolean) as string[]);

describe('standardFlyerArtUrl', () => {
  it('accepts this series\' own slot art', () => {
    expect(standardFlyerArtUrl(POSTER_ART, ID, 'poster')).toBe(POSTER_ART);
    expect(standardFlyerArtUrl(ROLLUP_ART, ID, 'rollup')).toBe(ROLLUP_ART);
  });
  it.each([
    ['https host', 'https://evil.example/x.png'],
    ['protocol-relative', '//evil.example/x.png'],
    ['other series', `/cdn/brand-assets/${OTHER}/flyerPoster/${UUID}.png`],
    ['wrong slot', `/cdn/brand-assets/${ID}/logo/${UUID}.png`],
    ['traversal', `/cdn/brand-assets/${ID}/flyerPoster/../x.png`],
    ['data url', 'data:image/png;base64,AAAA'],
    ['javascript url', 'javascript:alert(1)'],
    ['svg', `/cdn/brand-assets/${ID}/flyerPoster/${UUID}.svg`],
    ['non-uuid file', `/cdn/brand-assets/${ID}/flyerPoster/x.png`],
    ['brands path', '/brands/monad/flyer.png'],
    ['non-string', 42],
  ])('rejects %s', (_n, u) => {
    expect(standardFlyerArtUrl(u, ID, 'poster')).toBeNull();
  });
  it('rejects the poster slot for the roll-up format and vice versa', () => {
    expect(standardFlyerArtUrl(POSTER_ART, ID, 'rollup')).toBeNull();
    expect(standardFlyerArtUrl(ROLLUP_ART, ID, 'poster')).toBeNull();
  });
});

describe('sameOriginLogoPath', () => {
  it('accepts own logo slots and /brands files, and reduces absolute /brands URLs to their path', () => {
    expect(sameOriginLogoPath(`/cdn/brand-assets/${ID}/logo/${UUID}.png`, ID)).toBe(`/cdn/brand-assets/${ID}/logo/${UUID}.png`);
    expect(sameOriginLogoPath(`/cdn/brand-assets/${ID}/logoLight/${UUID}.webp`, ID)).not.toBeNull();
    expect(sameOriginLogoPath('/brands/monad/logo.png', ID)).toBe('/brands/monad/logo.png');
    expect(sameOriginLogoPath('https://monad.example.org/brands/monad/logo.png', ID)).toBe('/brands/monad/logo.png');
  });
  it.each([
    'https://evil.example/logo.png', '//evil.example/brands/x/logo.png', 'https://evil.example/other/logo.png',
    `/cdn/brand-assets/${OTHER}/logo/${UUID}.png`, `/cdn/brand-assets/${ID}/flyerPoster/${UUID}.png`,
    '/brands/../etc/x.png', '/brands/monad/logo.svg', 'data:image/png;base64,AAAA', 'javascript:alert(1)', '',
  ])('rejects %s', (u) => {
    expect(sameOriginLogoPath(u, ID)).toBeNull();
  });
});

describe('buildStandardFlyerTemplate image URLs are same-origin only', () => {
  const fixtures: [string, StandardFlyerSeries][] = [
    ['no art, no tokens, no logo', { id: ID, siteUrl: 'https://x.example' }],
    ['art + tokens', { id: ID, siteUrl: 'https://x.example', themeTokens: tok({}), flyerArt: { poster: POSTER_ART, rollup: ROLLUP_ART } }],
    ['absolute /brands logo', { id: ID, siteUrl: 'https://x.example', themeTokens: tok({}), logoUrl: 'https://monad.example.org/brands/monad/logo.png' }],
    ['hostile art and logo', { id: ID, siteUrl: 'https://x.example', flyerArt: { poster: 'https://evil/x.png', rollup: '//evil/x.png' }, logoUrl: 'https://evil/l.png', logoLightUrl: 'javascript:alert(1)' }],
    ['other series art', { id: ID, siteUrl: 'https://x.example', flyerArt: { poster: `/cdn/brand-assets/${OTHER}/flyerPoster/${UUID}.png` } }],
    ['garbage tokens', { id: ID, siteUrl: 'https://x.example', themeTokens: { mode: 'neon' }, logoUrl: `/cdn/brand-assets/${ID}/logo/${UUID}.png` }],
  ];
  it.each(fixtures)('%s', (_n, series) => {
    const t = buildStandardFlyerTemplate({ ...series, id: `${series.id}` });
    for (const u of imageUrls(t)) expect(ALLOWED(u), u).toBe(true);
  });
  it('uses the uploaded art when valid and no logo; the logo only when there is no art', () => {
    const withArt = buildStandardFlyerTemplate({ id: ID, siteUrl: 'x', flyerArt: { poster: POSTER_ART }, logoUrl: '/brands/monad/logo.png', themeTokens: tok({ accent: '#ff00ff' }) });
    expect(withArt.poster.templatePath).toBe(POSTER_ART);
    expect(withArt.poster.fullResUrl).toBe(POSTER_ART);
    expect(withArt.poster.standard!.logo).toBeUndefined();
    expect(withArt.rollup.templatePath).toBe(BLANK_TEMPLATE); // no roll-up art uploaded
    expect(withArt.rollup.standard!.logo?.src).toBe('/brands/monad/logo.png');
  });
  it('light mode prefers logoLightUrl, dark mode uses logoUrl', () => {
    const base = { id: ID, siteUrl: 'x', logoUrl: '/brands/a/dark.png', logoLightUrl: '/brands/a/light.png' };
    expect(buildStandardFlyerTemplate({ ...base, themeTokens: tok({}) }).poster.standard!.logo!.src).toBe('/brands/a/light.png');
    expect(buildStandardFlyerTemplate({ ...base, themeTokens: tok({ mode: 'dark', bg: '#0b0b10', surface: '#17171f', text: '#f5f5f7', textMuted: '#a8a8b3' }) }).poster.standard!.logo!.src).toBe('/brands/a/dark.png');
  });
});

describe('ink contrast', () => {
  const sets = [
    ...fixture.valid.map((v, i) => [`fixture ${i}`, v.tokens] as const),
    ['team1-like dark', tok({ mode: 'dark', bg: '#000000', surface: '#111111', text: '#ffffff', textMuted: '#c8c8c8', accent: '#ff4d5a' })] as const,
    ['monad-like light', tok({ accent: '#6e54ff' })] as const,
    ['doge-like light', tok({ bg: '#fff8e1', surface: '#ffecb3', text: '#2b2100', textMuted: '#5c4a00', accent: '#c78f00' })] as const,
    ['low-contrast stored set', tok({ surface: '#f0f0f0', text: '#d0d0d0', textMuted: '#dddddd', accent: '#eeeeee' })] as const,
    ['low-contrast dark', tok({ mode: 'dark', bg: '#222222', surface: '#2a2a2a', text: '#333333', textMuted: '#303030', accent: '#2c2c2c' })] as const,
  ];
  it.each(sets)('%s: text >= 4.5 on the band, QR >= 7', (_n, tokens) => {
    const t = buildStandardFlyerTemplate({ id: `ink-${_n}`, siteUrl: 'x', themeTokens: tokens });
    for (const c of [t.poster, t.rollup]) {
      const band = c.standard!.band.color;
      const ink = (k: string) => c.textFields.find((f) => f.key === k)!;
      expect(contrastRatio(ink('city').color, band)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink('time').color, band)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink('time').dateColor!, band)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink('venue').color, band)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.qr!.dark, c.qr!.tileColor)).toBeGreaterThanOrEqual(7);
      expect(c.qr!.tileColor).toBe('#FFFFFF');
    }
  });
  it('missing or invalid tokens use the neutral tokens; overrides are ignored', () => {
    const neutral = standardInks(NEUTRAL_TOKENS);
    for (const themeTokens of [undefined, null, { mode: 'neon' }, 'junk']) {
      const t = buildStandardFlyerTemplate({ id: `neutral-${String(JSON.stringify(themeTokens))}`, siteUrl: 'x', themeTokens });
      expect(t.poster.standard!.band.color).toBe(neutral.bandColor);
      expect(t.poster.standard!.pageColor).toBe(neutral.pageColor);
    }
    const withOverride = buildStandardFlyerTemplate({ id: 'ovr', siteUrl: 'x', themeTokens: { ...tok({}), overrides: { '--bg-main': '#ff0000' } } });
    const without = buildStandardFlyerTemplate({ id: 'ovr2', siteUrl: 'x', themeTokens: tok({}) });
    expect(withOverride.poster.standard).toEqual(without.poster.standard);
  });
});

describe('memoisation', () => {
  it('same input gives the same objects; changed art gives new ones', () => {
    const s: StandardFlyerSeries = { id: ID, siteUrl: 'x', themeTokens: tok({ accent: '#123456' }), flyerArt: null };
    const a = buildStandardFlyerTemplate(s);
    expect(buildStandardFlyerTemplate({ ...s })).toBe(a);
    expect(buildStandardFlyerTemplate({ ...s, flyerArt: { poster: POSTER_ART } })).not.toBe(a);
  });
});
