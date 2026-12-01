import { describe, it, expect } from 'vitest';
import { FLYER_TEMPLATES, resolveFlyerTemplate, flyerTemplateMode } from './flyerTemplates';

/**
 * Guard: the hand-coded (bespoke) flyer configs must never change as a side effect of the
 * standard-template work. The snapshot (committed before the standard template existed) pins
 * every field; resolveFlyerTemplate must keep returning the very same objects.
 */
const BESPOKE = ['gpp', 'avax', 'doge', 'team1', 'swc'] as const;

describe('bespoke flyer templates are unchanged', () => {
  it('registry has exactly the hand-coded keys', () => {
    expect(Object.keys(FLYER_TEMPLATES).sort()).toEqual([...BESPOKE].sort());
  });

  it.each(BESPOKE)('%s config snapshot', (k) => {
    // The Supabase project host is masked so this file carries no hardcoded project id.
    const norm = (c: any) => JSON.parse(JSON.stringify({ ...c, storageKey: c.storageKey('p1') }).replace(/https:\/\/[a-z0-9]+\.supabase\.co/g, 'https://SUPABASE'));
    expect({ poster: norm(FLYER_TEMPLATES[k].poster), rollup: norm(FLYER_TEMPLATES[k].rollup) }).toMatchSnapshot();
  });

  it.each(BESPOKE)('resolveFlyerTemplate(%s) returns the identical registry object', (k) => {
    expect(resolveFlyerTemplate(k)).toBe(FLYER_TEMPLATES[k]);
  });

  it('unknown or empty keys resolve to null (main-site GPP path)', () => {
    expect(resolveFlyerTemplate(null)).toBeNull();
    expect(resolveFlyerTemplate(undefined)).toBeNull();
    expect(resolveFlyerTemplate('nope')).toBeNull();
  });

  it('bespoke keys ignore the series argument (identity unchanged)', () => {
    const series = { id: 'a', siteUrl: 'https://x.example' };
    for (const k of BESPOKE) expect(resolveFlyerTemplate(k, series)).toBe(FLYER_TEMPLATES[k]);
  });

  it("'standard' is a reserved key, never in the registry", () => {
    expect('standard' in FLYER_TEMPLATES).toBe(false);
  });

  it('GPP series (no siteUrl) and series-less parties still resolve to null', () => {
    expect(resolveFlyerTemplate(null, { id: 'g', siteUrl: null })).toBeNull();
    expect(resolveFlyerTemplate(null, null)).toBeNull();
    expect(resolveFlyerTemplate('standard')).toBeNull(); // needs a series to build from
  });

  it('a branded series without a key, or with "standard", gets the standard template', () => {
    const brand = { id: 'b', siteUrl: 'https://x.example' };
    expect(resolveFlyerTemplate(null, brand)!.poster.id).toBe('poster-standard');
    expect(resolveFlyerTemplate('standard', brand)!.rollup.id).toBe('rollup-standard');
    expect(resolveFlyerTemplate('unregistered', brand)!.poster.id).toBe('poster-standard');
  });

  it('flyerTemplateMode', () => {
    expect(flyerTemplateMode('doge', 'https://x')).toBe('bespoke');
    expect(flyerTemplateMode(null, 'https://x')).toBe('standard');
    expect(flyerTemplateMode('standard', null)).toBe('standard');
    expect(flyerTemplateMode(null, null)).toBe('none');
  });
});
