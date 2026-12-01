/**
 * Runtime brand overlay (plans/wl-self-serve-brands.md, PR 7).
 *
 * On VITE_BRAND_RUNTIME=1 builds, /brand-config.js (loaded before the app) sets `window.__BRAND__`
 * from the DB. `applyBrandOverlay` lays those values over the build-time env defaults so `BRAND`
 * stays a const and nothing else in the app needs to change. Any field the config doesn't supply
 * (or supplies with a wrong type) keeps its env default, so a partial or broken config is harmless.
 */

export interface RuntimeBrand {
  slug?: unknown;
  name?: unknown;
  tagline?: unknown;
  description?: unknown;
  domain?: unknown;
  url?: unknown;
  logoUrl?: unknown;
  faviconUrl?: unknown;
  ogImageUrl?: unknown;
  hasCustomOgImage?: unknown;
  supportEmail?: unknown;
  themeClass?: unknown;
}

/** The part of BRAND the overlay can change. */
export interface OverlayableBrand {
  name: string;
  tagline: string;
  domain: string;
  url: string;
  logoUrl: string;
  ogImageUrl: string;
  faviconUrl: string;
  hasCustomOgImage: boolean;
  supportEmail: string;
  themeClass: string;
  description: string;
  seriesSlug: string;
  isBranded: boolean;
}

const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function applyBrandOverlay<T extends OverlayableBrand>(base: T, rt: RuntimeBrand | null | undefined): T {
  if (!rt || typeof rt !== 'object' || !s(rt.slug)) return base;
  const domain = s(rt.domain).replace(/\/+$/, '') || base.domain;
  const logoUrl = s(rt.logoUrl) || base.logoUrl;
  return {
    ...base,
    name: s(rt.name) || base.name,
    tagline: s(rt.tagline) || base.tagline,
    domain,
    url: s(rt.url).replace(/\/+$/, '') || `https://${domain}`,
    logoUrl,
    ogImageUrl: s(rt.ogImageUrl) || base.ogImageUrl,
    faviconUrl: s(rt.faviconUrl) || (s(rt.logoUrl) ? logoUrl : base.faviconUrl),
    hasCustomOgImage: s(rt.ogImageUrl) ? true : base.hasCustomOgImage,
    supportEmail: s(rt.supportEmail) || base.supportEmail,
    themeClass: s(rt.themeClass) || base.themeClass,
    description: s(rt.description) || base.description,
    seriesSlug: s(rt.slug),
    isBranded: true,
  };
}

/**
 * Boolean presentation flags carried in the runtime theme tokens (themeTokens.ts `hideHeaderName`,
 * `hideHeroLogo`). They replace the per-brand CSS that used to `display:none` the header name / hero
 * logo. Only a literal `true` from the (server-validated) tokens turns one on.
 */
export type BrandFlag = 'hideHeaderName' | 'hideHeroLogo';

export function runtimeFlag(rt: { tokens?: unknown } | null | undefined, key: BrandFlag): boolean {
  const t = rt && typeof rt === 'object' ? rt.tokens : null;
  return !!t && typeof t === 'object' && (t as Record<string, unknown>)[key] === true;
}

// ---- Multi-brand mode (VITE_BRAND_MULTI=1, wl-multi-domain PR 17b) ----

const BRAND_COOKIE = 'wl_brand';
const BRAND_SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;

/**
 * Pick a bundled brand config for this page when /brand-config.js failed to load. Same rules as
 * the middleware's effectiveBrand (parity-tested): on `*.vercel.app` only the public `wl_brand`
 * cookie slug counts; on any other host the config whose domain or `hosts` contain the hostname.
 * Returns undefined when nothing matches.
 */
export function pickBundledBrand(
  configs: ReadonlyArray<unknown> | null | undefined,
  hostname: string,
  cookieHeader: string | null | undefined,
): RuntimeBrand | undefined {
  if (!Array.isArray(configs)) return undefined;
  const host = (hostname || '').trim().toLowerCase().replace(/:\d+$/, '');
  if (!host) return undefined;
  const list = configs.filter((c): c is Record<string, unknown> => !!c && typeof c === 'object');
  if (host.endsWith('.vercel.app')) {
    let slug = '';
    for (const part of (cookieHeader || '').split(';')) {
      const idx = part.indexOf('=');
      if (idx !== -1 && part.slice(0, idx).trim() === BRAND_COOKIE) {
        slug = part.slice(idx + 1).trim(); // first one wins, like the middleware and api copies
        break;
      }
    }
    if (!BRAND_SLUG_RE.test(slug)) return undefined;
    return list.find((c) => c.slug === slug) as RuntimeBrand | undefined;
  }
  return list.find(
    (c) =>
      (typeof c.domain === 'string' && c.domain.toLowerCase() === host) ||
      (Array.isArray(c.hosts) && c.hosts.some((h) => typeof h === 'string' && h.toLowerCase() === host)),
  ) as RuntimeBrand | undefined;
}
