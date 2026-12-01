import { describe, it, expect } from 'vitest';
import { FLYER_TEMPLATES, resolveFlyerTemplate } from './flyerTemplates';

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
    const norm = (c: any) => ({ ...c, storageKey: c.storageKey('p1') });
    expect({ poster: norm(FLYER_TEMPLATES[k].poster), rollup: norm(FLYER_TEMPLATES[k].rollup) }).toMatchSnapshot();
  });

  it.each(BESPOKE)('resolveFlyerTemplate(%s) returns the identical registry object', (k) => {
    expect(resolveFlyerTemplate(k)).toBe(FLYER_TEMPLATES[k]);
  });

  it('unknown or empty keys resolve to null (rsv.pizza / GPP path)', () => {
    expect(resolveFlyerTemplate(null)).toBeNull();
    expect(resolveFlyerTemplate(undefined)).toBeNull();
    expect(resolveFlyerTemplate('nope')).toBeNull();
  });
});
