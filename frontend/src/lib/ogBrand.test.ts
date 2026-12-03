import { describe, it, expect } from 'vitest';
import { ogFallbackImage, partyAllowedOnBrand } from '../../api/_ogBrand';

const SITE = 'https://brand.example.com';
const SERIES = { id: 's1', slug: 'team1', ogImageUrl: '/brands/team1/og.png', logoUrl: '/brands/team1/logo.png' };

describe('OG endpoint white-label helpers', () => {
  it('the default site (no series) serves every party and keeps /logo.png', () => {
    expect(partyAllowedOnBrand({ event_series_id: 'other' }, null)).toBe(true);
    expect(partyAllowedOnBrand({}, null)).toBe(true);
    expect(ogFallbackImage('https://www.rsv.pizza', null)).toBe('https://www.rsv.pizza/logo.png'); // brand-check-ignore-line
  });

  it('a brand serves only its own series', () => {
    expect(partyAllowedOnBrand({ event_series_id: 's1' }, SERIES)).toBe(true);
    expect(partyAllowedOnBrand({ event_series_id: 's2' }, SERIES)).toBe(false);
    expect(partyAllowedOnBrand({ event_series_id: null }, SERIES)).toBe(false);
    expect(partyAllowedOnBrand({}, SERIES)).toBe(false);
  });

  it('brand fallback image: series OG, series logo, then /logo.png', () => {
    expect(ogFallbackImage(SITE, SERIES)).toBe(`${SITE}/brands/team1/og.png`);
    expect(ogFallbackImage(SITE, { ...SERIES, ogImageUrl: null })).toBe(`${SITE}/brands/team1/logo.png`);
    expect(ogFallbackImage(SITE, { ...SERIES, ogImageUrl: null, logoUrl: null })).toBe(`${SITE}/logo.png`);
    expect(ogFallbackImage(SITE, { ...SERIES, ogImageUrl: 'https://cdn.example.com/og.png' })).toBe('https://cdn.example.com/og.png');
  });
});
