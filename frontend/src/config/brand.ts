/**
 * White-label brand config (frontend).
 *
 * Single source of truth for brand-specific chrome: name, domain, logo, colors,
 * support email. The defaults below are the RSV.Pizza constants. White-label brands
 * are not configured by build env: on the shared brands project
 * (`VITE_BRAND_RUNTIME=1` + `VITE_BRAND_MULTI=1`) the DB series config
 * (window.__BRAND__, from the blocking /brand-config.js) is overlaid on these
 * defaults at runtime. See docs/whitelabel-deploy.md.
 *
 * IMPORTANT: import `BRAND` / `brandUrl` here instead of hardcoding "RSV.Pizza",
 * "rsv.pizza", logo paths, etc. in components. The brand-hardcoding CI check
 * (.github/workflows/brand-check.yml) enforces this for new code.
 */

import { applyBrandOverlay, pickBundledBrand, runtimeFlag, type OverlayableBrand, type RuntimeBrand } from './brandRuntime';

/** Bare domain, no scheme, no trailing slash. e.g. "rsv.pizza" */
const domain = 'rsv.pizza';

const brandDefaults: OverlayableBrand = {
  /** Display name used in UI chrome + meta titles. */
  name: 'RSV.Pizza',
  /** Short tagline / product descriptor. */
  tagline: 'Pizza Party Planner',
  /** Bare domain (no scheme). */
  domain,
  /** Canonical https origin, no trailing slash. e.g. "https://rsv.pizza" */
  url: `https://${domain}`,
  /** Header/nav logo. The bundled /logo.png. */
  logoUrl: '/logo.png',
  /** Social share / OG image. */
  ogImageUrl: '/logo.png',
  /** Browser-tab icon (the logo). */
  faviconUrl: '/logo.png',
  /** True when a brand supplied its own (wide, 1200x630) OG image. */
  hasCustomOgImage: false,
  /** User-facing support address. */
  supportEmail: 'help@rsv.pizza',
  /**
   * Optional theme class applied at the app root (see index.css). Empty string
   * = the default `:root` theme (current RSV.Pizza dark theme). A runtime brand
   * config supplies its own class (e.g. `brand-doge`).
   */
  themeClass: '',
  /** Default meta description (BrandHelmet + index.html). */
  description: 'Invite your friends to share some pizza!',
  /** Event series this build is scoped to. Empty string = unscoped (rsv.pizza); runtime brands set it. */
  seriesSlug: '',
  /** True when this is a white-label (non-default) brand; only the runtime overlay sets it. */
  isBranded: false,
};

// Shared brands project (VITE_BRAND_MULTI=1): if /brand-config.js failed to load, fall back to the
// copy of the public brand configs bundled into this build, picked by host (or the wl_brand cookie
// on *.vercel.app), before the overlay below. `__BRAND_MULTI__` is a compile-time false everywhere
// else, so this branch is stripped from every other build.
if (__BRAND_MULTI__) {
  const w = window as unknown as { __BRAND__?: RuntimeBrand };
  if (!w.__BRAND__) w.__BRAND__ = pickBundledBrand(__BRAND_SNAPSHOT__, location.hostname, document.cookie);
}

/**
 * VITE_BRAND_RUNTIME=1 builds overlay the DB config (window.__BRAND__, set by the blocking
 * /brand-config.js) onto these these defaults. Otherwise `__BRAND_RUNTIME__` is a compile-time false,
 * the overlay is stripped from the bundle, and BRAND is exactly the constant object above.
 */
export const BRAND: OverlayableBrand = __BRAND_RUNTIME__
  ? applyBrandOverlay(brandDefaults, (window as unknown as { __BRAND__?: RuntimeBrand }).__BRAND__)
  : brandDefaults;

// Theme tokens (PR 8): turn on the generic .wl-theme layer when the runtime config carries a valid
// token set. Dynamic import on purpose: with VITE_BRAND_RUNTIME unset the whole branch (and the theme
// module with its font table) is compiled out, so non-runtime builds keep byte-identical JS. The
// blocking /brand-config.js has already set the class and variables, so nothing waits on this.
if (__BRAND_RUNTIME__) {
  void import('./themeRuntime').then((m) =>
    m.applyThemeTokens((window as unknown as { __BRAND__?: { tokens?: unknown } }).__BRAND__),
  );
}

/**
 * Presentation flags from the runtime theme tokens (always false unless VITE_BRAND_RUNTIME=1 and the
 * brand's tokens set them): Header drops the name text beside the logo, the series landing page drops
 * the repeated hero logo.
 */
const runtimeBrand = (): { tokens?: unknown } | undefined =>
  (window as unknown as { __BRAND__?: { tokens?: unknown } }).__BRAND__;
export const HIDE_HEADER_NAME: boolean = __BRAND_RUNTIME__ && runtimeFlag(runtimeBrand(), 'hideHeaderName');
export const HIDE_HERO_LOGO: boolean = __BRAND_RUNTIME__ && runtimeFlag(runtimeBrand(), 'hideHeroLogo');

/** Build an absolute brand URL: brandUrl('my-party') -> https://rsv.pizza/my-party */
export function brandUrl(path = ''): string {
  return `${BRAND.url}/${String(path).replace(/^\/+/, '')}`;
}
