import type { FormatConfig, TextFieldConfig } from '../types';
import type { ThemeTokens } from '../../../config/themeTokens';
import { normalizeThemeTokens, contrastRatio } from '../../../config/themeTokens';
import {
  STANDARD_POSTER_CONFIG, STANDARD_POSTER_BAND, STANDARD_POSTER_LOGO_BOX, BLANK_TEMPLATE,
} from './standardPosterConfig';
import { STANDARD_ROLLUP_CONFIG, STANDARD_ROLLUP_BAND, STANDARD_ROLLUP_LOGO_BOX } from './standardRollupConfig';

/**
 * Standard flyer template for brand series without a hand-coded flyer (self-serve PR 15).
 * Everything here is pure. Every image URL it can put in a config is one of:
 *   /cdn/brand-assets/<this series>/...   /brands/<slug>/<file>.png   or the built-in data: PNG
 * so the canvas is never tainted and nothing is fetched from a partner-chosen host.
 */

/** Reserved registry key (never a key in FLYER_TEMPLATES). */
export const STANDARD_FLYER_KEY = 'standard';

/** The slice of /api/series the standard template reads. All optional: missing data falls back. */
export interface StandardFlyerSeries {
  id: string;
  siteUrl?: string | null;
  flyerTemplateKey?: string | null;
  themeTokens?: unknown;
  flyerArt?: { poster?: string; rollup?: string } | null;
  logoUrl?: string | null;
  logoLightUrl?: string | null;
}

export interface StandardInks {
  pageColor: string;
  bandColor: string;
  city: string;
  time: string;
  dateColor: string;
  venue: string;
  qrTile: string;
  qrDark: string;
  handleColor: string;
}

type InkTokens = Pick<ThemeTokens, 'mode' | 'bg' | 'surface' | 'text' | 'textMuted' | 'accent'>;

/** Used when a series has no (valid) theme tokens. */
export const NEUTRAL_TOKENS: InkTokens = {
  mode: 'dark', bg: '#141414', surface: '#1f1f1f', text: '#ffffff', textMuted: '#c8c8c8', accent: '#ffffff',
};

const AA = 4.5;

/** `color` if it reads on `bg`, else whichever of black/white reads better. */
function legible(color: string, bg: string): string {
  if (contrastRatio(color, bg) >= AA) return color;
  return contrastRatio('#000000', bg) >= contrastRatio('#ffffff', bg) ? '#000000' : '#ffffff';
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Ink colours from base theme tokens (overrides are ignored). Pure. */
export function standardInks(tokens: InkTokens): StandardInks {
  const surface = tokens.surface;
  const accentOk = contrastRatio(tokens.accent, surface) >= AA;
  const text = legible(tokens.text, surface);
  const accentInk = accentOk ? tokens.accent : text;
  const venue = contrastRatio(tokens.textMuted, surface) >= AA ? tokens.textMuted : text;
  // Darkest token colour for the QR modules; black when it isn't at least 7:1 on the white tile.
  const darkest = tokens.mode === 'light' ? tokens.text : tokens.bg;
  const qrDark = contrastRatio(darkest, '#ffffff') >= 7 ? darkest : '#000000';
  return {
    pageColor: tokens.bg,
    bandColor: surface,
    city: accentInk,
    time: text,
    dateColor: accentInk,
    venue,
    qrTile: '#FFFFFF',
    qrDark,
    handleColor: rgba(text, 0.85),
  };
}

// ---- same-origin URL checks --------------------------------------------------------------

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const SERIES_ID = /^[0-9a-fA-F-]{8,40}$/;
const BRANDS_PATH = /^\/brands\/[a-z0-9][a-z0-9-]{0,39}\/[A-Za-z0-9._-]{1,80}\.png$/;

/** Flyer art URL for this series and format, or null (hostile or foreign URLs are ignored). */
export function standardFlyerArtUrl(url: unknown, seriesId: string, format: 'poster' | 'rollup'): string | null {
  if (typeof url !== 'string' || !SERIES_ID.test(seriesId)) return null;
  const slot = format === 'poster' ? 'flyerPoster' : 'flyerRollup';
  const re = new RegExp(`^/cdn/brand-assets/${seriesId}/${slot}/${UUID}\\.(png|webp)$`);
  return re.test(url) && !url.includes('..') ? url : null;
}

/**
 * Logo path that is same-origin on every build, or null. An absolute https URL is reduced to its
 * /brands/ path (prod stores e.g. https://monad.example.org/brands/monad/logo.png).
 */
export function sameOriginLogoPath(url: unknown, seriesId: string): string | null {
  if (typeof url !== 'string' || !url) return null;
  let path = url;
  if (/^https:\/\//i.test(url)) {
    try { path = new URL(url).pathname; } catch { return null; }
    if (!BRANDS_PATH.test(path)) return null; // only the shipped /brands/ files may be reduced
    return path;
  }
  if (path.includes('..')) return null;
  if (BRANDS_PATH.test(path)) return path;
  if (!SERIES_ID.test(seriesId)) return null; // seriesId is interpolated into a RegExp below
  const cdn = new RegExp(`^/cdn/brand-assets/${seriesId}/(logo|logoLight)/${UUID}\\.(png|webp)$`);
  return cdn.test(path) ? path : null;
}

// ---- template builder --------------------------------------------------------------------

function applyInks(base: FormatConfig, inks: StandardInks): Pick<FormatConfig, 'textFields' | 'qr' | 'handleColor'> {
  const textFields: TextFieldConfig[] = base.textFields.map((f) => {
    if (f.key === 'city') return { ...f, color: inks.city };
    if (f.key === 'time') return { ...f, color: inks.time, dateColor: inks.dateColor };
    return { ...f, color: inks.venue };
  });
  return {
    textFields,
    qr: base.qr ? { ...base.qr, tileColor: inks.qrTile, dark: inks.qrDark, captionColor: inks.qrDark } : undefined,
    handleColor: inks.handleColor,
  };
}

export interface StandardTemplate { poster: FormatConfig; rollup: FormatConfig }

const memo = new Map<string, StandardTemplate>();

/** Pick the logo for the series (light mode prefers the light-surface logo). */
function pickLogo(series: StandardFlyerSeries, mode: 'dark' | 'light'): string | null {
  const order = mode === 'light' ? [series.logoLightUrl, series.logoUrl] : [series.logoUrl];
  for (const u of order) {
    const p = sameOriginLogoPath(u, series.id);
    if (p) return p;
  }
  return null;
}

/**
 * Build (and memoise, so GenerativeCanvas sees a stable config identity) the standard poster and
 * roll-up for a series. Never throws: bad tokens, art or logos fall back to neutral colours,
 * the logo, or no logo.
 */
export function buildStandardFlyerTemplate(series: StandardFlyerSeries): StandardTemplate {
  const key = JSON.stringify([series.id, series.themeTokens ?? null, series.flyerArt ?? null, series.logoUrl ?? null, series.logoLightUrl ?? null]);
  const hit = memo.get(key);
  if (hit) return hit;

  const tokens: InkTokens = normalizeThemeTokens(series.themeTokens) ?? NEUTRAL_TOKENS;
  const inks = standardInks(tokens);
  const logo = pickLogo(series, tokens.mode);

  const make = (
    base: FormatConfig, format: 'poster' | 'rollup',
    band: { y: number; height: number }, box: { x: number; y: number; w: number; h: number },
  ): FormatConfig => {
    const art = standardFlyerArtUrl(series.flyerArt?.[format], series.id, format);
    return {
      ...base,
      ...applyInks(base, inks),
      templatePath: art ?? BLANK_TEMPLATE,
      fullResUrl: art ?? BLANK_TEMPLATE,
      standard: {
        pageColor: inks.pageColor,
        band: { y: band.y, height: band.height, color: inks.bandColor },
        logo: !art && logo ? { src: logo, ...box } : undefined,
      },
    };
  };

  const out: StandardTemplate = {
    poster: make(STANDARD_POSTER_CONFIG, 'poster', STANDARD_POSTER_BAND, STANDARD_POSTER_LOGO_BOX),
    rollup: make(STANDARD_ROLLUP_CONFIG, 'rollup', STANDARD_ROLLUP_BAND, STANDARD_ROLLUP_LOGO_BOX),
  };
  if (memo.size > 50) memo.clear();
  memo.set(key, out);
  return out;
}
