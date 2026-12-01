// Build-time snapshot of the runtime brand config (plans/wl-self-serve-brands.md, PR 7).
//
// Runs as `prebuild`. A complete no-op unless VITE_BRAND_RUNTIME=1, so default and current brand
// builds are untouched. When enabled it fetches /api/brand-config for this build's series (slug, or
// else VITE_BRAND_DOMAIN) and merges it into api/_brand-snapshot.json, which api/brand-config.ts
// serves if the backend is down at request time. A fetch failure never fails the build: the
// committed snapshot stays as it was.
import { readFileSync, writeFileSync } from 'node:fs';

if ((process.env.VITE_BRAND_RUNTIME || '').trim() !== '1') process.exit(0);

const API = (process.env.VITE_API_URL || 'https://backend-pizza-dao.vercel.app').replace(/\/+$/, '');
const slug = (process.env.VITE_BRAND_SERIES_SLUG || '').trim().toLowerCase();
const host = (process.env.VITE_BRAND_DOMAIN || '').trim().toLowerCase().replace(/\/+$/, '');
const file = new URL('../api/_brand-snapshot.json', import.meta.url);

// Multi-brand mode (VITE_BRAND_MULTI=1, the shared brands project): VITE_BRAND_SERIES_SLUG and
// VITE_BRAND_DOMAIN are ignored. Snapshot EVERY active series that has a site_url: GET /api/series,
// then each /api/brand-config?slug=. The file is replaced in full (sorted by slug). Any failure
// keeps the committed file. Public data only.
if ((process.env.VITE_BRAND_MULTI || '').trim() === '1') {
  try {
    const sr = await fetch(`${API}/api/series`, { signal: AbortSignal.timeout(8000) });
    if (!sr.ok) throw new Error(`series HTTP ${sr.status}`);
    const list = ((await sr.json())?.series || []).filter((x) => x && x.isActive && x.siteUrl && typeof x.slug === 'string');
    if (!list.length) throw new Error('no branded series');
    const configs = [];
    for (const x of list) {
      const r = await fetch(`${API}/api/brand-config?slug=${encodeURIComponent(x.slug)}`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`${x.slug}: HTTP ${r.status}`);
      const cfg = await r.json();
      if (!cfg || typeof cfg.slug !== 'string') throw new Error(`${x.slug}: unexpected response`);
      configs.push(cfg);
    }
    configs.sort((a, b) => a.slug.localeCompare(b.slug));
    writeFileSync(file, JSON.stringify({ configs }, null, 2) + '\n');
    console.log(`[brand-snapshot] multi: wrote ${configs.map((c) => c.slug).join(', ')}`);
  } catch (err) {
    console.warn(`[brand-snapshot] multi: could not refresh (${err.message}); keeping the committed snapshot`);
  }
  process.exit(0);
}

if (!slug && !host) {
  console.log('[brand-snapshot] no VITE_BRAND_SERIES_SLUG / VITE_BRAND_DOMAIN; skipping');
  process.exit(0);
}

try {
  const qs = slug ? `slug=${encodeURIComponent(slug)}` : `host=${encodeURIComponent(host)}`;
  const r = await fetch(`${API}/api/brand-config?${qs}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const cfg = await r.json();
  if (!cfg || typeof cfg.slug !== 'string') throw new Error('unexpected response');
  let current = { configs: [] };
  try {
    current = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    /* start fresh */
  }
  const configs = (Array.isArray(current.configs) ? current.configs : []).filter((c) => c && c.slug !== cfg.slug);
  configs.push(cfg);
  writeFileSync(file, JSON.stringify({ configs }, null, 2) + '\n');
  console.log(`[brand-snapshot] wrote ${cfg.slug} (v${cfg.v})`);
} catch (err) {
  console.warn(`[brand-snapshot] could not refresh (${err.message}); keeping the committed snapshot`);
}
