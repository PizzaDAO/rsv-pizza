/// <reference types="vite/client" />

/** Compile-time flag (vite.config.ts `define`): true only on VITE_BRAND_RUNTIME=1 builds. */
declare const __BRAND_RUNTIME__: boolean;

/** Compile-time flag (vite.config.ts `define`): true only on VITE_BRAND_MULTI=1 builds (the shared brands project). */
declare const __BRAND_MULTI__: boolean;
/** Public brand configs bundled into VITE_BRAND_MULTI=1 builds (fallback when /brand-config.js fails); null otherwise. */
declare const __BRAND_SNAPSHOT__: ReadonlyArray<unknown> | null;
