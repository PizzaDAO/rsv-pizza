import { useEffect, useState } from 'react';
import { fetchPublicSeriesList } from '../../lib/api';
import { resolveFlyerTemplate, FlyerTemplate } from './configs/flyerTemplates';
import type { StandardFlyerSeries } from './configs/standardFlyer';

/**
 * Resolve a party's series flyer template (Phase 2c). Given the party's
 * eventSeriesId, look up the series (public /api/series, cached module-wide) and
 * resolve it to a template: a registered bespoke template, or the standard template
 * for a branded series without one. Returns null when the party has no series or the
 * series is a plain (GPP) series, so callers fall back to their existing default.
 */
let cache: Promise<Record<string, StandardFlyerSeries>> | null = null;
/** The settled map (set once the fetch resolves or fails), so later mounts are ready on first render. */
let settled: Record<string, StandardFlyerSeries> | null = null;

async function loadSeriesById(): Promise<Record<string, StandardFlyerSeries>> {
  if (!cache) {
    cache = fetchPublicSeriesList()
      .then((r) => {
        const map: Record<string, StandardFlyerSeries> = {};
        for (const s of r.series) {
          map[s.id] = {
            id: s.id,
            siteUrl: s.siteUrl ?? null,
            flyerTemplateKey: s.flyerTemplateKey ?? null,
            themeTokens: s.themeTokens ?? null,
            flyerArt: s.flyerArt ?? null,
            logoUrl: s.logoUrl ?? null,
            logoLightUrl: s.logoLightUrl ?? null,
          };
        }
        return map;
      })
      .catch(() => ({} as Record<string, StandardFlyerSeries>))
      .then((map) => { settled = map; return map; });
  }
  return cache;
}

/** Test hook: forget the module-wide series cache. */
export function resetSeriesFlyerCache() {
  cache = null;
  settled = null;
}

export interface SeriesFlyerTemplateState {
  template: FlyerTemplate | null;
  /** False while /api/series is still loading (show a spinner, not "coming soon"). */
  ready: boolean;
}

export function useSeriesFlyerTemplateState(eventSeriesId: string | null | undefined): SeriesFlyerTemplateState {
  const [state, setState] = useState<{ id: string | null | undefined; template: FlyerTemplate | null }>({ id: undefined, template: null });
  useEffect(() => {
    let cancelled = false;
    if (!eventSeriesId) return;
    loadSeriesById().then((map) => {
      if (cancelled) return;
      const s = map[eventSeriesId];
      setState({ id: eventSeriesId, template: s ? resolveFlyerTemplate(s.flyerTemplateKey, s) : null });
    });
    return () => { cancelled = true; };
  }, [eventSeriesId]);
  if (!eventSeriesId) return { template: null, ready: true };
  // Already loaded by an earlier mount: ready immediately (no one-tick spinner).
  if (settled) {
    const s = settled[eventSeriesId];
    return { template: s ? resolveFlyerTemplate(s.flyerTemplateKey, s) : null, ready: true };
  }
  if (state.id !== eventSeriesId) return { template: null, ready: false };
  return { template: state.template, ready: true };
}

export function useSeriesFlyerTemplate(eventSeriesId: string | null | undefined): FlyerTemplate | null {
  return useSeriesFlyerTemplateState(eventSeriesId).template;
}
