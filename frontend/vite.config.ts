/// <reference types="vitest" />
/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

/** Runtime brand config (plans/wl-self-serve-brands.md, PR 7): opt-in per build via VITE_BRAND_RUNTIME=1. */
function brandRuntimeEnabled(mode: string): boolean {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return (env.VITE_BRAND_RUNTIME || process.env.VITE_BRAND_RUNTIME || '').trim() === '1';
}

/**
 * Multi-brand mode (wl-multi-domain PR 17b): VITE_BRAND_MULTI=1 builds the shared brands project,
 * where the brand comes from the request host. Only that project sets it.
 */
function brandMultiEnabled(mode: string): boolean {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return (env.VITE_BRAND_MULTI || process.env.VITE_BRAND_MULTI || '').trim() === '1';
}

/** The in-bundle fallback copy of the public brand configs (null unless multi). Read after `prebuild` refreshed it. */
function brandSnapshotConfigs(mode: string): unknown[] | null {
  if (!brandMultiEnabled(mode)) return null;
  try {
    const parsed = JSON.parse(readFileSync(new URL('./api/_brand-snapshot.json', import.meta.url), 'utf8'));
    return Array.isArray(parsed?.configs) ? parsed.configs : [];
  } catch {
    return [];
  }
}

function brandIndexHtml(mode: string): Plugin {
  const runtime = brandRuntimeEnabled(mode);
  return {
    name: 'brand-index-html',
    transformIndexHtml(html) {
      // index.html already carries the default-brand title/OG/favicon literals; white-label brands are
      // not built from env any more, their crawler HTML is rewritten per host by middleware.ts.
      // Runtime-brand builds load /brand-config.js (window.__BRAND__) as the FIRST, blocking head
      // script so the brand never flashes. Without the flag the HTML is returned untouched.
      if (runtime) {
        return { html, tags: [{ tag: 'script', attrs: { src: '/brand-config.js' }, injectTo: 'head-prepend' as const }] };
      }
      return html;
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), brandIndexHtml(mode)],
  base: '/',
  // Compile-time flag read by src/config/brand.ts. When false the runtime overlay is dead code and
  // is removed from the bundle, so builds without VITE_BRAND_RUNTIME are unchanged.
  // __BRAND_MULTI__ / __BRAND_SNAPSHOT__ (PR 17b) are constant false / null everywhere except the
  // shared brands project, so the bundled-snapshot fallback is dead code and stripped elsewhere.
  define: {
    __BRAND_RUNTIME__: JSON.stringify(brandRuntimeEnabled(mode)),
    __BRAND_MULTI__: JSON.stringify(brandMultiEnabled(mode)),
    __BRAND_SNAPSHOT__: JSON.stringify(brandSnapshotConfigs(mode)),
  },
  build: {
    // forno-81402: iPhone 8 tops out at iOS 16 (Safari 16).
    target: ['es2020', 'safari15'],
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // TanStack Query is used by the entry (HomePage/main) AND by the lazy wallet stack
            // (wagmi). Without an explicit chunk the bundler hoists it into the ~870KB wallet
            // chunk, which then gets modulepreloaded on every page. Keep it separate.
            { name: 'tanstack-query', test: /node_modules[\\/]@tanstack[\\/]/, priority: 20 },
          ],
        },
      },
    },
  },
  server: {
    port: 5176,
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: true,
    // e2e/ holds Playwright specs (run by `playwright test`); vitest can't execute them.
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
    env: {
      VITE_SUPABASE_URL: 'https://test.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
      VITE_API_URL: 'http://localhost:3001',
      VITE_GOOGLE_MAPS_API_KEY: 'test-api-key',
      // napoletana-58547: the app defaults to the keyless `osm` provider; tests exercise the
      // Google branch (src/test/setup.ts documents this, but its import.meta.env override
      // does not reach src/lib/maps/provider.ts, so set it here where vitest injects env).
      VITE_MAP_PROVIDER: 'google',
    },
  },
}));
