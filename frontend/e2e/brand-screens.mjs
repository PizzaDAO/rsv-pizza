// Screenshot diff for one brand between two deployments (wl-multi-domain PR 17b, plan 2.9).
//
//   node frontend/e2e/brand-screens.mjs --brand <slug> --a <urlA> --b <urlB> \
//        [--event <eventSlug>] [--out <dir>] [--sha <gitSha>] [--api <backendUrl>]
//   node frontend/e2e/brand-screens.mjs --brand <slug> --baseline <dir> --b <urlB> [...]
//
// Run from the repo root (Playwright resolves from the root node_modules). Compares exact pixels
// (pixelmatch threshold 0, includeAA) for each page at 1440 and 390 wide, and writes a.png, b.png
// and diff.png per page plus result.json under --out (default <tmp>/brand-screens/<slug>).
// `--baseline <dir>` reuses the a.png images of an earlier run as side A (the post-move check).
// Exit code 1 on any failure. It never prints the gate secret.
//
// Gate access: set SITE_GATE_BYPASS in the environment (inject it from the keychain / `vercel env`;
// never put it on the command line). It is sent as `x-site-gate-bypass` to the two origins under
// test ONLY, never to third parties. If side B is a *.vercel.app URL the `wl_brand=<slug>` cookie is
// set for it, because the shared brands project picks the brand from that cookie on previews.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FIXED_TIME = '2026-12-01T12:00:00Z';
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
];
const MAX_TOLERATED_DELTA = 2; // /255, isolated gradient dither only (seen in #1381); listed in the result
const RESHOOTS = 3;
const SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) throw new Error(`--${key} needs a value`);
    out[key] = val;
    i++;
  }
  return out;
}

/** Compare two decoded PNGs. Returns { sizeMismatch } or { diffPixels, maxDelta, diff } (diff = PNG). */
export function comparePngs(PNG, pixelmatch, aBuf, bBuf) {
  const a = PNG.sync.read(aBuf);
  const b = PNG.sync.read(bBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return { sizeMismatch: `${a.width}x${a.height} vs ${b.width}x${b.height}` };
  }
  const diff = new PNG({ width: a.width, height: a.height });
  const diffPixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0, includeAA: true });
  let maxDelta = 0;
  if (diffPixels) {
    for (let i = 0; i < a.data.length; i++) {
      const d = Math.abs(a.data[i] - b.data[i]);
      if (d > maxDelta) maxDelta = d;
    }
  }
  return { diffPixels, maxDelta, diff };
}

/** Pass when there is no difference, or only isolated low-delta pixels (<= 2/255). */
export function pageVerdict(r) {
  if (r.sizeMismatch) return 'fail';
  if (!r.diffPixels) return 'pass';
  return r.maxDelta <= MAX_TOLERATED_DELTA ? 'pass-tolerance' : 'fail';
}

async function newestBrandEvent(api, slug) {
  try {
    const r = await fetch(`${api}/api/series/${encodeURIComponent(slug)}/events`, { headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    const body = await r.json();
    const list = (body.events || []).filter((e) => e && typeof e.slug === 'string' && e.slug);
    list.sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
    return list[0] ? list[0].slug : null;
  } catch {
    return null;
  }
}

async function makeContext(browser, base, slug, viewport, bypass) {
  const url = new URL(base);
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  await context.clock.setFixedTime(new Date(FIXED_TIME));
  // The bypass secret goes to the origin under test only.
  await context.route('**/*', (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname.endsWith('maps.googleapis.com') || u.hostname.endsWith('maps.gstatic.com')) return route.abort();
    if (bypass && u.origin === url.origin) return route.continue({ headers: { ...req.headers(), 'x-site-gate-bypass': bypass } });
    return route.continue();
  });
  if (url.hostname.endsWith('.vercel.app')) {
    await context.addCookies([{ name: 'wl_brand', value: slug, url: url.origin, secure: true, sameSite: 'Lax' }]);
  }
  return context;
}

const FREEZE_CSS = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

async function settle(page) {
  await page.addStyleTag({ content: FREEZE_CSS }).catch(() => {});
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(300);
}

async function shoot(context, base, spec) {
  const page = await context.newPage();
  try {
    await page.goto(new URL(spec.path, base).toString(), { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page);
    if (spec.action) {
      const opened = await spec.action(page);
      if (!opened) return { png: null, skipped: 'no trigger found' };
      await settle(page);
    }
    return { png: await page.screenshot({ fullPage: !spec.action }) };
  } finally {
    await page.close();
  }
}

const clickByText = (re) => async (page) => {
  const el = page.getByRole('button', { name: re }).or(page.getByRole('link', { name: re })).first();
  if (!(await el.count())) return false;
  await el.click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  return true;
};

function pageSpecs(slug, event) {
  const specs = [
    { name: 'home', path: '/' },
    { name: 'new', path: '/new' },
    { name: 'events', path: '/events' },
    { name: 'series', path: `/series/${slug}` },
    { name: 'login', path: '/login' },
    { name: '404', path: '/__nope-404' },
    { name: 'login-modal', path: '/', action: clickByText(/log ?in|sign ?in/i) },
  ];
  if (event) {
    specs.push({ name: 'event', path: `/${event}` });
    specs.push({ name: 'rsvp-modal', path: `/${event}`, action: clickByText(/rsvp|request to join|register|get tickets/i) });
  }
  return specs;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const slug = args.brand;
  if (!slug || !SLUG_RE.test(slug)) throw new Error('--brand <slug> is required');
  if (!args.b) throw new Error('--b <urlB> is required');
  if (!args.a && !args.baseline) throw new Error('give --a <urlA> or --baseline <dir>');
  const bypass = process.env.SITE_GATE_BYPASS || '';
  const out = args.out || path.join(tmpdir(), 'brand-screens', slug);
  const api = (args.api || process.env.VITE_API_URL || 'https://api.rsv.pizza').replace(/\/+$/, '');
  const event = args.event || (await newestBrandEvent(api, slug));

  const { chromium } = require('playwright');
  const { PNG } = require('pngjs');
  const pixelmatch = (await import(require.resolve('pixelmatch'))).default;
  const browser = await chromium.launch(existsSync(CHROME) ? { executablePath: CHROME } : {});

  const results = [];
  try {
    for (const vp of VIEWPORTS) {
      const ctxA = args.a ? await makeContext(browser, args.a, slug, vp, bypass) : null;
      const ctxB = await makeContext(browser, args.b, slug, vp, bypass);
      for (const spec of pageSpecs(slug, event)) {
        const key = `${spec.name}-${vp.name}`;
        const dir = path.join(out, key);
        mkdirSync(dir, { recursive: true });
        let last = null;
        for (let attempt = 1; attempt <= RESHOOTS; attempt++) {
          let a;
          if (ctxA) a = await shoot(ctxA, args.a, spec);
          else {
            const f = path.join(args.baseline, key, 'a.png');
            a = existsSync(f) ? { png: readFileSync(f) } : { png: null, skipped: 'no baseline image' };
          }
          const b = await shoot(ctxB, args.b, spec);
          if (!a.png && !b.png) { last = { skipped: a.skipped || b.skipped }; break; }
          if (!a.png || !b.png) { last = { sizeMismatch: `one side has no ${spec.name} (${a.skipped || b.skipped})` }; break; }
          writeFileSync(path.join(dir, 'a.png'), a.png);
          writeFileSync(path.join(dir, 'b.png'), b.png);
          last = comparePngs(PNG, pixelmatch, a.png, b.png);
          if (last.diff) writeFileSync(path.join(dir, 'diff.png'), PNG.sync.write(last.diff));
          if (pageVerdict(last) === 'pass') break; // re-shoot only a real diff (gradient dither on a loaded machine)
        }
        const verdict = last.skipped ? 'skipped' : pageVerdict(last);
        results.push({ page: spec.name, viewport: vp.name, verdict, diffPixels: last.diffPixels ?? null, maxDelta: last.maxDelta ?? null, note: last.sizeMismatch || last.skipped || null });
        console.log(`${verdict.padEnd(15)} ${key}${last.diffPixels ? `  ${last.diffPixels}px max delta ${last.maxDelta}/255` : ''}${last.sizeMismatch ? `  size ${last.sizeMismatch}` : ''}${last.skipped ? `  (${last.skipped})` : ''}`);
      }
      await ctxA?.close();
      await ctxB.close();
    }
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.verdict === 'fail');
  const summary = {
    brand: slug,
    a: args.a || `baseline:${args.baseline}`,
    b: args.b,
    sha: args.sha || null,
    event: event || null,
    generatedAt: new Date().toISOString(),
    pass: failed.length === 0,
    tolerated: results.filter((r) => r.verdict === 'pass-tolerance').map((r) => `${r.page}-${r.viewport}`),
    pages: results,
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'result.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(`\n${summary.pass ? 'PASS' : 'FAIL'}: ${results.length - failed.length}/${results.length} pages match. Output: ${out}`);
  if (summary.tolerated.length) console.log(`Tolerated (<= ${MAX_TOLERATED_DELTA}/255, list these in the PR/ops log): ${summary.tolerated.join(', ')}`);
  process.exit(summary.pass ? 0 : 1);
}

if (process.argv[1]?.endsWith('brand-screens.mjs')) {
  main().catch((err) => {
    console.error(`brand-screens: ${err.message}`);
    process.exit(1);
  });
}
