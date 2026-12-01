import type { FormatConfig } from '../types';
import { POSTER_CONFIG } from './posterConfig';
import { ROLLUP_CONFIG } from './rollupConfig';
import { AVAX_POSTER_CONFIG } from './avaxPosterConfig';
import { AVAX_ROLLUP_CONFIG } from './avaxRollupConfig';
import { DOGE_POSTER_CONFIG } from './dogePosterConfig';
import { DOGE_ROLLUP_CONFIG } from './dogeRollupConfig';
import { TEAM1_POSTER_CONFIG } from './team1PosterConfig';
import { TEAM1_ROLLUP_CONFIG } from './team1RollupConfig';
import { SWC_POSTER_CONFIG } from './swcPosterConfig';
import { SWC_ROLLUP_CONFIG } from './swcRollupConfig';
import { STANDARD_FLYER_KEY, buildStandardFlyerTemplate, type StandardFlyerSeries } from './standardFlyer';

export { STANDARD_FLYER_KEY };

/**
 * White-label flyer template registry (Phase 2c). A series picks its template by
 * key (EventSeries.flyerTemplateKey); the generators resolve poster/rollup config
 * from here. Adding a brand's own flyer is a code change (a new config object +
 * an entry here) — same as today, just no longer hardcoded to a tag check.
 */
export interface FlyerTemplate {
  poster: FormatConfig;
  rollup: FormatConfig;
}

export const FLYER_TEMPLATES: Record<string, FlyerTemplate> = {
  gpp: { poster: POSTER_CONFIG, rollup: ROLLUP_CONFIG },
  avax: { poster: AVAX_POSTER_CONFIG, rollup: AVAX_ROLLUP_CONFIG },
  doge: { poster: DOGE_POSTER_CONFIG, rollup: DOGE_ROLLUP_CONFIG },
  team1: { poster: TEAM1_POSTER_CONFIG, rollup: TEAM1_ROLLUP_CONFIG },
  swc: { poster: SWC_POSTER_CONFIG, rollup: SWC_ROLLUP_CONFIG },
};

export const DEFAULT_FLYER_TEMPLATE: FlyerTemplate = FLYER_TEMPLATES.gpp;

/**
 * Resolution order:
 *  1. a registered bespoke key returns that exact registry object (series ignored);
 *  2. 'standard', or no/unknown key on a branded series (siteUrl set), builds the standard template;
 *  3. otherwise null (GPP series and series-less parties keep the GPP/avax logic).
 */
export function resolveFlyerTemplate(
  key: string | null | undefined,
  series?: StandardFlyerSeries | null,
): FlyerTemplate | null {
  if (key && FLYER_TEMPLATES[key]) return FLYER_TEMPLATES[key];
  if (series && (key === STANDARD_FLYER_KEY || !!series.siteUrl)) return buildStandardFlyerTemplate(series);
  return null;
}

export type FlyerTemplateMode = 'bespoke' | 'standard' | 'none';

/** Which kind of flyer a series gets (drives the brand-admin Flyers section copy). */
export function flyerTemplateMode(key: string | null | undefined, siteUrl: string | null | undefined): FlyerTemplateMode {
  if (key && FLYER_TEMPLATES[key]) return 'bespoke';
  if (key === STANDARD_FLYER_KEY || !!siteUrl) return 'standard';
  return 'none';
}
