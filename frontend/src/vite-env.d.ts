/// <reference types="vite/client" />

// White-label brand config env vars (see src/config/brand.ts). All optional —
// unset falls back to the built-in default brand. Merges with vite/client's
// ImportMetaEnv via interface declaration merging.
interface ImportMetaEnv {
  readonly VITE_BRAND_NAME?: string;
  readonly VITE_BRAND_TAGLINE?: string;
  readonly VITE_BRAND_DOMAIN?: string;
  readonly VITE_BRAND_LOGO_URL?: string;
  readonly VITE_BRAND_FAVICON_URL?: string;
  readonly VITE_BRAND_OG_IMAGE?: string;
  readonly VITE_BRAND_SUPPORT_EMAIL?: string;
  readonly VITE_BRAND_THEME_CLASS?: string;
}

/** Compile-time flag (vite.config.ts `define`): true only on VITE_BRAND_RUNTIME=1 builds. */
declare const __BRAND_RUNTIME__: boolean;

/** Compile-time flag (vite.config.ts `define`): true only on VITE_BRAND_MULTI=1 builds (the shared brands project). */
declare const __BRAND_MULTI__: boolean;
/** Public brand configs bundled into VITE_BRAND_MULTI=1 builds (fallback when /brand-config.js fails); null otherwise. */
declare const __BRAND_SNAPSHOT__: ReadonlyArray<unknown> | null;
