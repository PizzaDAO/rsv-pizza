# wl-multi-domain: one Vercel project for every brand (PR 17), then cleanup (PR 18)

Parent plan: `plans/wl-self-serve-brands.md`: §2.2 "One Vercel project for all brands", §3 rows 17-18,
§4 risks, and "Snax decisions" 6, 7 and 11. Read from `origin/master` @ `226e7f21` (2026-11-30).

> **PROD MIGRATION BEFORE MERGE.** PR 17a adds a new table, `series_site_gates`. Apply it to prod
> with `backend/scripts/apply-series-site-gates.cjs` (dry run by default, then `--apply`, with
> Snax's OK) **before** PR 17a merges, and get `schema-drift.yml` and `rls-anon-exposure.yml`
> green. The backend redeploys from `master` within about a minute, and Prisma would 500 every
> query that touches the new model if the table is missing (incident 2026-05-17).

## Goal

1. **One shared project.** A new Vercel project, `rsvpizza-brands`, serves every brand host:
   `doge`, `team1`, `monad` and `swc.rsv.pizza`, plus later partner subdomains.
   - The brand comes from the request host, not from `VITE_BRAND_SERIES_SLUG`.
   - A new brand is a DB row plus a domain attach, with no new project.
   - rsv.pizza stays its own project and **must not change**: identical JS chunks, same
     middleware behavior, no new env.
2. **Gate passwords in the DB, per host.**
   - The current passwords move over unchanged (Snax decision 6).
   - A gate cookie for host A is rejected on host B.
3. **Move one brand at a time.** Each brand's domain moves from `rsvpizza-<slug>` to
   `rsvpizza-brands` after a screenshot diff (shared project vs old project). Rollback is one
   command that moves the domain back.
4. **Cleanup (PR 18), only after all four brands have moved and soaked.** Delete the dead
   `.team1-theme`/`.monad-theme`/`.doge-theme`/`.swc-theme` CSS and branches, drop build-time
   `VITE_BRAND_*` reads, and rewrite `docs/whitelabel-deploy.md`.

Non-goals:
- Apex domains (decision 11: subdomains only).
- Moving rsv.pizza into the shared project.
- A partner-facing gate UI (the gate stays super-admin only, per §2.1).

---

## 1. Findings (origin/master, live checks on 2026-11-30)

**Live state**
- All 4 brand sites are runtime-config builds. `/brand-config.js` on each host returns
  `window.__BRAND__` with `v:2`, `themeClass` `brand-<slug>` and tokens. All 4 are gated: `/`
  returns 401.
- DNS for `<slug>.rsv.pizza` is a CNAME at Namecheap to a `<hash>.vercel-dns-016.com` target
  (Vercel anycast, 216.150.x).
  - Vercel routes by the domain's project assignment, not by the CNAME value. A project-to-project
    move should need **no DNS change**.
  - The move script still checks `GET /v6/domains/<host>/config` `misconfigured:false` after every
    move.

**Vercel projects (PizzaDAO team `team_HBL8aUIfzRD6fUtoJZhK9guU`, Pro)**
- `rsvpizza-<slug>` projects:

  | slug | project id |
  |---|---|
  | doge | `prj_hIKtNJUEFasiowEjNMPC4Cqj4bug` |
  | team1 | `prj_f6KMVykcIDA0yKtlqvNiwX5Vu2FB` |
  | monad | `prj_VnriFUfQ1xGpPYIqZDwqxtfIULjR` |
  | swc | `prj_18jcZJedLcdtrHI9vROBoTyoU0wK` |

  - Each has root `frontend`, framework `vite`, repo `rsv-pizza`.
  - Each has an ignored-build-step that builds only `master` or `wl-*` branches, and only when
    `frontend/` changed.
  - Domains: `<slug>.rsv.pizza` plus `rsvpizza-<slug>.vercel.app`.
  - swc alone has `ssoProtection: all_except_custom_domains`.
- Env on every brand project (production + preview):
  - `SITE_PASSWORD`, `SITE_GATE_BYPASS`
  - `VITE_API_URL`, `VITE_SUPABASE_URL/ANON_KEY`, `VITE_GOOGLE_MAPS_API_KEY`,
    `VITE_STRIPE_PUBLISHABLE_KEY`, `VITE_UNSPLASH_ACCESS_KEY`, `VITE_WALLETCONNECT_PROJECT_ID`,
    `VITE_AI_ORDERING`
  - `VITE_BRAND_RUNTIME`, `VITE_BRAND_SERIES_SLUG`, `VITE_BRAND_NAME/DOMAIN/LOGO_URL/OG_IMAGE/
    TAGLINE/DESCRIPTION/THEME_CLASS`, and `VITE_BRAND_FAVICON_URL` (doge and swc only)
- `rsvpizza-brands` **does not exist yet**.
- rsv.pizza is project `rsvpizza` (`prj_BUcq3wvOxHdfqTtMlwhK7RgXGXpw`), with no ignored-build-step.
- Vercel limits: Pro has unlimited domains per project (soft cap 100k). That answers §6 Q7.
- `POST /v1/projects/{idOrName}/domains/{domain}/move {projectId}` moves a domain between
  projects in one call. Both the move and the rollback use it.

**Code**
- `frontend/middleware.ts`:
  - The gate is inlined and keyed on one `SITE_PASSWORD`. The cookie is
    `HMAC(password, 'site-gate-v1')`, which carries **no host**.
  - The bypass header is `x-site-gate-bypass` (env `SITE_GATE_BYPASS`, 32+ chars).
  - The matcher excludes `api/` and `assets/`.
  - `getBrandConfig(host, apiUrl, slug)` is keyed by `VITE_BRAND_SERIES_SLUG` when set, otherwise
    by host.
  - Crawler meta is rewritten only for `/` and event slugs. Other paths serve the static
    `index.html` meta, which on a shared build would be RSV.Pizza's.
- `frontend/api/brand-config.ts`:
  - Keyed by slug env or by host.
  - Cache is `max-age=60, s-maxage=60, stale-while-revalidate=86400`.
  - Fallback chain: backend, then in-memory last-good, then `api/_brand-snapshot.json`, then an
    empty script.
- `pickFromSnapshot` matches the host against `c.domain` only, not aliases.
- `frontend/scripts/snapshot-brand-config.mjs` fetches one brand (by slug or `VITE_BRAND_DOMAIN`).
  The committed snapshot is `{"configs": []}`.
- `frontend/api/event/[slug].ts` (reachable, decision 9) reads `VITE_BRAND_DOMAIN/NAME/TAGLINE`
  and series scope from env (`_ogBrand.ts`). On a shared build that falls back to RSV.Pizza.
- `frontend/src/config/brand.ts`: `BRAND` = env defaults overlaid with `window.__BRAND__`
  (compile flag `__BRAND_RUNTIME__`). Every brand read goes through `BRAND`. No component reads
  `import.meta.env.VITE_BRAND_*` directly.
- `vite.config.ts` `brandIndexHtml()` substitutes build-time `VITE_BRAND_*` into `index.html`, and
  injects `/brand-config.js` only when `VITE_BRAND_RUNTIME=1`.
- `backend/src/lib/domainService.ts`:
  - `brandProjectFor(slug)` reads `BRAND_VERCEL_PROJECTS` (`{slug: project}`), used by attach,
    check, cutover, rollback and reset.
  - Cutover and rollback emit a manual step: "set `VITE_BRAND_DOMAIN` ... and redeploy". That step
    is obsolete on the shared project.
- `backend/src/lib/siteBrand.ts`:
  - The 60 s cache maps `site_url` plus `site_aliases` to the series. It feeds `brandRowFor`
    (`/api/brand-config`) **and** `getSeriesOrigins()` (CORS).
  - A pending custom host (`attached`/`ready`, before cutover) is in neither. The old per-brand
    builds still rendered the brand on it, because the slug was baked in.
- `backend/src/lib/cors.ts`: `VERCEL_PREVIEW_ORIGIN = ^https://rsvpizza-[a-z0-9-]+-pizza-dao\.vercel\.app$`.
  - That already matches `rsvpizza-brands-git-<branch>-pizza-dao.vercel.app` and
    `rsvpizza-brands-pizza-dao.vercel.app`.
  - It does **not** match bare `rsvpizza-brands.vercel.app`. That's correct: never trust it.
  - Brand hosts come from the DB (`site_url` + aliases).
- `backend/src/routes/admin-series.routes.ts` `GET /` returns **full** `event_series` rows
  (`findMany` without select), and `domainService`, `seriesBrandSettings` and `brandAssets` also
  read full rows. A secret column on `event_series` would leak into admin JSON and audit snapshots.
  That's why the gate gets its own table (§2.3).
- `backend/src/lib/secretHash.ts` has `hashSecret`/`verifySecret` (bcrypt cost 10), already used
  for party passwords. `backend/src/lib/authRateLimit.ts` is the durable, pooler-safe rate limiter.
- `frontend/e2e/brand-screens.mjs` **does not exist**. PRs 9-12 used an uncommitted harness. PR
  17b commits a real one (§2.8). Playwright is available (`@playwright/test` in frontend).

---

## 2. Design

### 2.1 Two PRs for row 17, then row 18

The backend only deploys from `master`, and previews share the prod backend, so the shared
project's preview can't exercise new backend endpoints until they are on prod. Row 17 is split:

| PR | Branch | Contents | Inert until |
|---|---|---|---|
| 17a | `wl-multi-gate` | `series_site_gates` table + apply script; `/api/site-gate/state` + `/verify` (bearer-auth); super-admin password field; password import script; `brandProjectFor` `"*"` default; shared-project-aware cutover steps; `hosts` in brand config; pending-host lookup; tests | `SITE_GATE_KEY` is set and a frontend calls it. No existing behavior changes. |
| 17b | `wl-multi-domain` | middleware multi mode (host-keyed brand, per-host DB gate, `?brand=` on `*.vercel.app`, neutral unknown-host page, crawler meta on all paths); `/brand-config.js` multi mode; multi snapshot + bundled snapshot fallback; host-aware `api/event/[slug].ts`; `scripts/wl-brands-project.mjs` (setup, env-diff, move, rollback, freeze, status); `frontend/e2e/brand-screens.mjs`; tests | `VITE_BRAND_MULTI=1`, which only `rsvpizza-brands` sets |
| 18 | `wl-ss-cleanup` | dead brand CSS and branches, build-time `VITE_BRAND_*` reads, legacy slug/`SITE_PASSWORD` code paths, docs | all 4 brands moved and 14 days of soak |

### 2.2 One switch: `VITE_BRAND_MULTI=1`

The switch is set **only** on `rsvpizza-brands`, together with `VITE_BRAND_RUNTIME=1`.
- **Build time**: `vite.config.ts` defines `__BRAND_MULTI__`, and `__BRAND_SNAPSHOT__` (JSON when
  multi, else `null`).
- **Runtime**: the middleware and `api/*` read it from `process.env`, as they already do for
  `VITE_BRAND_RUNTIME`.

When the switch is on:
- `VITE_BRAND_SERIES_SLUG` is ignored everywhere: the middleware, `api/brand-config.ts`, the
  snapshot script and `api/event/[slug].ts`. A test asserts it.
- **Effective brand key** (one pure helper, `effectiveBrand(url, cookieHeader)`, inlined in
  `middleware.ts` and duplicated in `api/_brandConfig.ts` with a parity test, because both are
  unbundled ESM):
  - If the hostname ends with `.vercel.app` (an exact suffix check after lowercasing, so
    `vercel.app.evil.com` fails), the key is `slug:<wl_brand cookie>` when the cookie is a valid
    slug (`^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$`). Otherwise there is no brand.
  - Any other host gives `host:<hostname>`. On real hosts the `?brand=` query and the `wl_brand`
    cookie are **ignored**.
- **`?brand=<slug>` handling** (middleware, `*.vercel.app` only):
  - It answers a 303 to the same path and query minus `brand`.
  - The response sets `Set-Cookie: wl_brand=<slug>; Path=/; Secure; SameSite=Lax;
    Max-Age=2592000`. The cookie is not HttpOnly, because the bundled fallback (§2.6) reads it. It
    is a public slug, not a secret.
  - `?brand=` (empty) clears the cookie. An invalid slug gets a 400 neutral page.
- **No brand** (a `*.vercel.app` host with no cookie, or a real host the backend doesn't know):
  - The middleware returns a neutral 404 HTML page with `noindex`: "Unknown site." On vercel.app
    it adds "Add ?brand=<slug>". It never lists slugs.
  - The SPA shell is **never** served without a resolved brand, so an unknown host can't become an
    ungated RSV.Pizza clone.
- **Robots and the project header**:
  - Every multi-mode middleware response on `*.vercel.app` gets `X-Robots-Tag: noindex, nofollow`.
  - Every multi-mode response gets `x-wl-multi: 1` (`next({ headers })` on pass-through). The move
    script uses it to prove which project is serving a host.

### 2.3 Per-host gate with passwords in the DB

**Schema** (PR 17a, migration `backend/prisma/migrations/20261201_series_site_gates/migration.sql`).
This is a separate table, not an `event_series` column, so the hash can never ride along in the
many full-row `event_series` reads (admin GET, audit snapshots, `domainView`).
```sql
CREATE TABLE IF NOT EXISTS "series_site_gates" (
  "series_id"     UUID PRIMARY KEY REFERENCES "event_series"("id") ON DELETE CASCADE,
  "password_hash" TEXT NULL,            -- bcrypt (secretHash.hashSecret); NULL = gate off
  "version"       INTEGER NOT NULL DEFAULT 1, -- bumped on every set/clear; part of the cookie HMAC
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_by"    TEXT NULL
);
ALTER TABLE "series_site_gates" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "series_site_gates" FROM anon;
REVOKE ALL ON "series_site_gates" FROM authenticated;
```
- Prisma model `SeriesSiteGate` (`@@map("series_site_gates")`). The relation on `EventSeries` is
  optional, one-to-one: `siteGate SeriesSiteGate?`.
- Add `series_site_gates` to `scripts/anon-no-access-tables.json` (CI C1).
- No realtime changes and no grants.
- Clearing a gate keeps the row: `password_hash = NULL`, `version + 1`. Re-enabling later can't
  revive old cookies.

**Apply script** `backend/scripts/apply-series-site-gates.cjs`, in the style of
`apply-wl-self-serve.cjs`:
- `module.exports` exposes `MIGRATION`, `splitStatements` and `problems()`.
- It is a dry run by default. It prints the statements and the current state (table, RLS, grants).
- `--apply` runs the file's statements. They are `IF NOT EXISTS`, with no `BEGIN`/`SET`, because
  `DATABASE_URL` is the 6543 transaction pooler and a session `SET` leaks.
- It then verifies: the table exists, RLS is on, and anon/authenticated have no privileges
  (`has_table_privilege`).
- Static test `apply-series-site-gates.test.ts`:
  - The SQL is additive: no DROP/DELETE/TRUNCATE/GRANT/policy/realtime/SET.
  - The runner's spec matches the file, and the default mode is the dry run.
  - The table is on the anon-no-access list.

**Backend endpoints** (PR 17a, new `backend/src/routes/siteGate.routes.ts`, mounted at
`/api/site-gate`).
- Both endpoints require `Authorization: Bearer <SITE_GATE_KEY>`:
  - The comparison is constant-time over HMACs.
  - An env value under 32 characters means 503 `not configured`.
  - A wrong or missing key means 401 with no detail.
  - The gate state therefore isn't publicly enumerable.
- `GET /api/site-gate/state?host=<host>|slug=<slug>`
  - Returns `{ known, seriesId?, gated?, v? }`.
  - It resolves through the siteBrand cache. The cache gains `gated: boolean` and `gateVersion`,
    computed in `load()` from the relation (the hash is mapped to a boolean right away and never
    kept).
  - `Cache-Control: no-store`, because the middleware caches.
  - A degraded cache (DB down, no last-good) returns 503.
- `POST /api/site-gate/verify {host|slug, password}`
  - Returns `{ ok: true, seriesId, v }` or `{ ok: false }` (200).
  - It reads the hash with one indexed query and runs `verifySecret`.
  - Client IP comes from `x-gate-client-ip`. That header is trusted **only** because the bearer
    matched. The middleware fills it from `x-real-ip` or the first `x-forwarded-for` hop.
  - Rate limit via `authRateLimit`:
    - bucket `site_gate_ip`, keyed (series, client IP): 10 per 15 min
    - bucket `site_gate_series`, keyed series: 300 per hour
    - Over the limit it returns 429 with `retryAfter`.
  - Never log the password or the hash. The body parser limit is the default; reject a password
    over 200 characters.
- `brandRowFor` and `state` also resolve a series' **pending custom host** when
  `pending_domain_status IN ('attached','ready')`. This keeps parity with the old per-brand builds,
  which rendered the brand there before cutover.
  - It's safe because the TXT ownership proof comes before attach (`domainService.attachDomain`).
  - The lookup goes into a separate `byPendingHost` map that **`getSeriesOrigins()` never reads**,
    so CORS trust still starts only at cutover. A test covers this.

**Super-admin control** (PR 17a)
- `PATCH /api/admin/series/:id` accepts `sitePassword`. It is write-only:
  - A string of 8-200 characters, for new passwords. The import script bypasses the minimum so
    existing passwords move over unchanged.
  - `null` clears the gate.
- In one transaction it upserts `series_site_gates` (bcrypt hash, `version + 1`, `updated_by`) and
  writes a `series_audit` row, `action: 'gate.update'`, with `changes: {gated: {old, new}}`.
  **Never** the hash or the length.
- Then `invalidateSiteBrandCache()`.
- `GET /api/admin/series` adds `sitePasswordSet: boolean` per row (from the relation, as a
  boolean).
- Brand admins: `sitePassword` is not in `BRAND_ADMIN_FIELDS`, so the strict PATCH returns 400.
  Add an assertion to `brand-admin.routes.test.ts`.
- `AdminSeriesPage`: a "Site password" `IconInput` (type password, placeholder "New site
  password (min 8)") plus "Remove password", following the `Checkbox`/`IconInput` rules. Helper
  text (`text-xs text-white/40`): "Gate is on" or "Gate is off", and "Changes reach the site
  within about 2 minutes. Everyone must re-enter the password."

**Middleware gate in multi mode** (PR 17b). Old single-password mode stays byte-for-byte for
legacy projects. Steps, in order:
1. Resolve the effective brand (§2.2). Answer the `?brand=` redirect first.
2. **Bypass**: a valid `x-site-gate-bypass` (the existing logic, env `SITE_GATE_BYPASS` on the
   shared project) skips the gate.
3. **Gate state**: `getGateState(key)` calls `GET /api/site-gate/state`.
   - It keeps a 60 s in-isolate cache with a 2 s timeout, and keeps the last good value on error.
   - **Fail closed**: a cold isolate with the backend down gets a 503 "Temporarily unavailable"
     page (`no-store`) for HTML. Open assets (`isOpenAsset`) still pass.
4. `known: false` gives the neutral 404 (§2.2). `gated: false` passes through.
5. `POST /__gate`:
   - The middleware forwards `{host|slug, password}` to `/verify` with the bearer and the client
     IP.
   - On `ok`, it sets `site_gate=v2.<v>.<hmac>` (HttpOnly, Secure, SameSite=Lax, 30 days,
     host-only with **no `Domain=`**), then 303 to `safeNext(next)`.
   - Wrong password: the form with "Incorrect password." 429: the form with "Too many attempts,
     try again in N minutes." Backend error: the form with "Try again shortly."
6. Any other gated request: valid only if the cookie equals `v2.<v>.<hmacHex>`.

The HMAC:
- `hmac = HMAC-SHA256(cookieKey, "site-gate-v2|" + requestHostname + "|" + seriesId + "|" + v)`.
- `cookieKey = HMAC-SHA256(SITE_GATE_KEY, "site-gate-cookie-v2")`, which keeps it separate from
  the bearer use.
- `requestHostname` is the **actual** lowercased hostname with no port. On a preview it is the
  preview host.

What this rejects:
- A cookie minted on host A, on any other host. That includes another brand, the same brand's
  alias or custom domain, and a preview.
- Any cookie after a password change (`v` bumped).
- Every legacy v1 cookie.

Propagation: a password change reaches the edge in at most about 2 minutes (backend cache 60 s plus
the isolate cache 60 s). That's documented in the admin helper text and the docs.

**Import current passwords unchanged** (PR 17a, `backend/scripts/import-site-gate-passwords.cjs`).
- Inputs: `VERCEL_TOKEN` (injected from the `pizzadao` keychain item), `DATABASE_URL` (prod,
  `backend/.env`), and a fixed map `{doge, team1, monad, swc} -> rsvpizza-<slug>`.
- For each brand:
  1. List the project env to get the `SITE_PASSWORD` ids per target.
  2. `GET /v1/projects/<p>/env/<id>?teamId=...` to get the decrypted value. LIST returns ciphertext.
  3. Compare production and preview by sha256 and report only "same" or "differs". Production
     wins.
  4. Find the series by slug and `verifySecret` against any existing hash.
- **Dry run** (default) prints, per brand, one of: `would set (no gate row)`, `already matches`,
  `would replace (differs)`, or `no SITE_PASSWORD (skip)`. Never a value, length or hash.
- `--apply`: one transaction per brand. It upserts the hash, bumps the version, and writes a
  `series_audit` row (`actor_kind 'system'`, `action 'gate.import'`, `changes {gated:{old,new}}`).
- Test: a mocked fetch/DB checks that stdout never contains the fixture password and that the dry
  run never writes.

### 2.4 Shared project config and env

`rsvpizza-brands` is created by `scripts/wl-brands-project.mjs setup` (dry run by default,
`--apply` run by Snax).
- **Settings**: name `rsvpizza-brands`; framework `vite`; root `frontend`; the same git repo link
  as `rsvpizza-doge`.
- **Settings copied from `rsvpizza-doge`**:
  - the ignored-build-step command (master or `wl-*` only, frontend changes only)
  - build and install commands
  - Node version
- `ssoProtection`: see Q2. The default proposal is `null` (like doge, team1 and monad), because the
  per-brand DB gate also covers `*.vercel.app` previews.
- **Env** (production + preview, `encrypted`):

  | Var | Source |
  |---|---|
  | `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_STRIPE_PUBLISHABLE_KEY`, `VITE_UNSPLASH_ACCESS_KEY`, `VITE_WALLETCONNECT_PROJECT_ID`, `VITE_AI_ORDERING` | copied, **only if identical across all 4 brand projects** (sha256 compare per var/target; the script aborts and names the var on a mismatch, without printing values) |
  | `SITE_GATE_BYPASS` | copied if identical across the 4 (the screenshot runner and automation keep one secret); otherwise abort and ask (Q4) |
  | `VITE_BRAND_RUNTIME` | `1` |
  | `VITE_BRAND_MULTI` | `1` |
  | `SITE_GATE_KEY` | freshly generated `randomBytes(32).toString('base64url')`, written to **both** `rsvpizza-brands` and the backend project (same value), never printed |

  The project gets no `VITE_BRAND_NAME/DOMAIN/...`, no `VITE_BRAND_SERIES_SLUG`, and no
  `SITE_PASSWORD`.
- `scripts/wl-brands-project.mjs env-diff` is read-only. Claude may run it. It prints the
  equal/differs table only.

**Backend env** (prod, Snax runs; the backend redeploys on the next master deploy or a manual
redeploy):
- `SITE_GATE_KEY` (set by `setup`, above).
- `BRAND_VERCEL_PROJECTS`: changed once, after all four moves, to `{"*":"rsvpizza-brands"}`. See
  §2.7.

### 2.5 `/brand-config.js` in multi mode (PR 17b, `frontend/api/brand-config.ts`)

- The key comes from `effectiveBrand()`, built from the `host` query the rewrite passes plus the
  `cookie` header.
- On `*.vercel.app` the key is the slug from the cookie, and the response is
  `Cache-Control: private, no-store` with `Vary: Cookie`. Different preview users and brands must
  never share a CDN entry.
- Real hosts keep today's `CACHE` and the host key. The cookie is ignored there.
- Unknown brand: `EMPTY_SCRIPT` with a 30 s cache, as today. The middleware already blocked the
  page.
- `pickFromSnapshot(snapshot, slug, host)` also matches `c.hosts[]`. The backend `toBrandConfig`
  gains `hosts: string[]`: the hosts of `site_url` plus `site_aliases`. Those are already public
  through CORS.
  - Update the explicit key-list test in `brandConfig.routes.test.ts`.
  - It never includes the gate, the pending host, or email/domain internals.

### 2.6 Snapshots: function fallback plus bundled app fallback (PR 17b)

- `frontend/scripts/snapshot-brand-config.mjs` in multi mode:
  - It fetches `GET /api/series` and, for each active series with a `siteUrl`, fetches
    `/api/brand-config?slug=`.
  - It writes `api/_brand-snapshot.json` as `{configs:[...]}` (a full replace, sorted by slug).
  - Any failure keeps the committed file.
  - PR 17b commits a fresh snapshot of the 4 brands. It is public data only.
- `vite.config.ts`: when multi, `define.__BRAND_SNAPSHOT__ = JSON.stringify(snapshot.configs)`,
  read after `prebuild`. Otherwise `'null'`. `__BRAND_MULTI__` is a boolean.
- `brandRuntime.ts`: a new pure `pickBundledBrand(configs, hostname, cookieHeader)` that applies the
  same `effectiveBrand` rules.
- `brand.ts`: if `__BRAND_MULTI__` and `window.__BRAND__` is missing (the script failed to load),
  set `window.__BRAND__` from `pickBundledBrand(__BRAND_SNAPSHOT__, location.hostname,
  document.cookie)` **before** the overlay.
  - `applyThemeTokens` (already dynamic-imported) then applies the vars, classes and fonts.
  - `App.tsx` applies `themeClass`. `BrandHelmet` sets the title.
- When `__BRAND_MULTI__` is false, the whole branch constant-folds away. The PR description must
  show that the **rsv.pizza default build's JS chunks are byte-identical** to master after
  normalizing hashes, using the same method as #1363 and #1381.

### 2.7 domainService: shared project (PR 17a)

- `brandProjectFor(slug)`: `map[slug]` if valid, otherwise `map["*"]` if valid, otherwise null.
  Validation is unchanged.
  - During the move window the env still names per-slug legacy projects. After the last move Snax
    sets `{"*":"rsvpizza-brands"}`.
  - A new brand needs no env change.
- New `isSharedBrandProject(project)`: true when `project === map["*"]`. Cutover and rollback skip
  the "set `VITE_BRAND_DOMAIN` and redeploy" steps when the project is shared. The Reown and
  re-login steps stay.
- **Move-window freeze**: no custom-domain **attach/cutover** while brands are split across
  projects.
  - `wl-brands-project.mjs move` preflights `pending_domain_status` for that brand through a
    read-only `SELECT`.
  - Any attached, ready or live custom host of the brand moves **with** its rsv.pizza subdomain.
  - Snax decides whether to enforce the freeze in code. Default: ops note only, because there are
    no partner custom domains yet (verify in preflight).

### 2.8 Other frontend changes (PR 17b)

- **Crawler meta on every path in multi mode**:
  - Crawler requests for non-event paths (`/events`, `/series/<slug>`, `/create`, `/login`...)
    get `rewriteMeta(html, homeMeta(cfg))`, as `/` does now. Without it, they'd see the shared
    build's static RSV.Pizza `index.html` meta.
  - Event-slug handling is unchanged, but keyed by the effective brand.
  - Non-multi deploys keep the current code path exactly.
- **`api/event/[slug].ts`**: when `VITE_BRAND_MULTI=1`, resolve the brand from the request host,
  or the cookie slug on vercel.app.
  - It uses the backend `/api/brand-config`, inlined like `_ogBrand.ts`, with `.js` relative
    imports.
  - That gives `SITE_URL`, the brand name, the tagline, the series id for `partyAllowedOnBrand`,
    and the fallback OG image. Otherwise it uses env, as today.
- Relative imports in `middleware.ts` and `api/*` must end in `.js`, or be inlined. `middleware.ts`
  stays self-contained.

### 2.9 Screenshot diff: `frontend/e2e/brand-screens.mjs` (PR 17b, committed)

`node frontend/e2e/brand-screens.mjs --brand <slug> --a <urlA> --b <urlB> [--event <eventSlug>] [--out <dir>]`
- Runs from the repo root (Playwright resolves from root `node_modules`). Add `pngjs` and
  `pixelmatch` to frontend devDependencies.
- Gate access:
  - Both contexts send `x-site-gate-bypass` from env `SITE_GATE_BYPASS`, injected from the
    keychain or `vercel env` by the operator and never printed.
  - If B is a `*.vercel.app` URL, the context also gets the cookie `wl_brand=<slug>`.
- Pages: `/`, `/new`, `/events`, `/series/<slug>`, `/<eventSlug>` (a real brand event, passed in or
  picked as the newest approved one from the public series events list), `/login`, and
  `/__nope-404`. Plus the Log In modal and the RSVP modal.
- Viewports: 1440 and 390.
- Determinism:
  - `page.clock.setFixedTime('2026-12-01T12:00:00Z')` for countdowns.
  - `reducedMotion: 'reduce'` plus an injected `*{animation:none!important;transition:none!important;caret-color:transparent!important}`.
  - Await `document.fonts.ready` and `networkidle`.
  - The Google Maps script is blocked in both contexts.
- Diff:
  - Exact-pixel compare (pixelmatch threshold 0, `includeAA: true`). Report the differing pixel
    count and the max channel delta.
  - Re-shoot up to 3 times on a diff (gradient dither on a loaded machine, seen in #1381).
  - Pass when every page has 0 px, or only isolated pixels at 2/255 or less. Those must be listed
    in the PR or ops log.
  - Write `a.png`, `b.png` and `diff.png` per page under `--out` (default
    `<scratchpad>/brand-screens/<slug>`).
  - Exit code 1 on any failure.
- Both sides hit the same prod backend at the same moment, so data is identical.
- What is compared, per brand:
  1. **Before merging 17b**: A = `https://<slug>.rsv.pizza` (legacy prod) and B =
     `https://rsvpizza-brands-git-wl-multi-domain-pizza-dao.vercel.app` (17b preview).
  2. **Before each move**: A = legacy prod and B = `https://rsvpizza-brands-pizza-dao.vercel.app`
     (shared prod alias).
  3. **After each move**: A = the step-2 images of legacy prod and B = `https://<slug>.rsv.pizza`
     (now the shared project). Use the `--baseline <dir>` mode, which compares against saved A
     PNGs.
  4. **PR 18**: A = `https://<slug>.rsv.pizza` (prod, before PR 18) and B =
     `https://rsvpizza-brands-git-wl-ss-cleanup-pizza-dao.vercel.app` with the cookie. Also
     rsv.pizza: A = `https://www.rsv.pizza` and B = `https://rsvpizza-git-wl-ss-cleanup-pizza-dao.vercel.app`.

### 2.10 CORS / `ALLOWED_ORIGINS` impact

- **No backend CORS change and no `ALLOWED_ORIGINS` env change.**
  - Brand origins are the same hosts and come from the DB, not from the project.
  - Shared-project previews (`rsvpizza-brands-git-*-pizza-dao.vercel.app`) and the prod alias
    `rsvpizza-brands-pizza-dao.vercel.app` already match `VERCEL_PREVIEW_ORIGIN`.
  - Add `cors.test.ts` cases:
    - `https://rsvpizza-brands-git-wl-x-pizza-dao.vercel.app` and
      `https://rsvpizza-brands-pizza-dao.vercel.app` are allowed.
    - `https://rsvpizza-brands.vercel.app` is denied.
- **Pending custom hosts** resolve for the brand config and the gate (§2.3), but **not** in
  `getSeriesOrigins()`. CORS trust still begins at cutover.
- **Known preview limitation** (same as legacy previews today): from a preview origin the backend
  `siteForOrigin` / `seriesSlugForOrigin` fall back to RSV.Pizza. That affects login-code email
  branding and origin-based series scoping on create. The frontend still sends `seriesSlug`. Prod
  hosts are unaffected.
- External allowlists, which see the same prod hosts and need no change:
  - Reown/WalletConnect
  - the Google Maps key referrer list (preview hosts: check that `rsvpizza-brands-*` matches the
    existing `rsvpizza-*` pattern; Snax checks in GCP if maps fail on the preview)
  - Supabase

### 2.11 Domain move: `scripts/wl-brands-project.mjs move <slug>` (PR 17b)

Subcommands: `env-diff`, `setup`, `status`, `move <slug>`, `move <slug> --rollback`,
`freeze <slug>`, `unfreeze <slug>`.
- Every command except `status` and `env-diff` is a **dry run unless `--apply`**.
- Secrets come from the env: `VERCEL_TOKEN` from the `pizzadao` keychain item, `DATABASE_URL`
  read-only for preflight. They are never printed.

`move <slug>` preflight (all must pass, otherwise abort):
1. Hosts to move:
   - The intersection of the brand's DB hosts (`site_url`, `site_aliases`, and `pending_domain` if
     attached/ready/live) with the domains currently on `rsvpizza-<slug>`.
   - It excludes `*.vercel.app` and hard-denies `rsv.pizza` and `www.rsv.pizza`.
   - Normally that is just `<slug>.rsv.pizza`.
2. `rsvpizza-brands` has a READY production deployment whose git SHA equals the legacy project's
   current production SHA (both deploys of master).
3. Shared prod `https://rsvpizza-brands-pizza-dao.vercel.app/brand-config.js` with
   `Cookie: wl_brand=<slug>` returns `window.__BRAND__` with `"slug":"<slug>"`.
4. **Gate parity**: `GET https://<slug>.rsv.pizza/` (Accept text/html, no cookie) returns 401 on
   legacy **iff** the shared alias with the brand cookie returns 401. A legacy-gated / shared-open
   mismatch is a hard abort, because the move would expose a gated brand.
5. `--screens <dir>` points at a passing step-2 `brand-screens` result for this slug, at the same
   SHA (it reads `result.json`).

`--apply`:
- `POST /v1/projects/rsvpizza-<slug>/domains/<host>/move?teamId=... {projectId: <rsvpizza-brands id>}`
  for each host.
- Then it polls up to 120 s until all of these hold:
  - `GET /v9/projects/rsvpizza-brands/domains/<host>` shows `verified:true`.
  - `GET /v6/domains/<host>/config` shows `misconfigured:false`.
  - `https://<host>/` returns header `x-wl-multi: 1` with the expected gate status (401 if gated).
  - `/brand-config.js` slug matches.
  - Bypass-header GET `/` returns 200.
- It prints the rollback command.
- On any post-check failure it **rolls back automatically** (moves the hosts back) and exits 1.

`move <slug> --rollback --apply`:
- Moves the same hosts back from `rsvpizza-brands` to `rsvpizza-<slug>`. The legacy project still
  holds its last good production deployment.
- It verifies that `x-wl-multi` is absent and the gate status is unchanged.
- Users must re-enter the gate password, because the v2 cookie isn't valid on legacy.

`freeze <slug>` and `unfreeze <slug>`:
- `freeze` sets the legacy project's `commandForIgnoringBuildStep` to `exit 0`, so master merges no
  longer rebuild it and its production deployment stays the rollback target. It saves the previous
  command into `scripts/.wl-freeze-<slug>.json` (git-ignored) for `unfreeze`.
- This is a project-setting change, not env.

---

## 3. Files to change

**PR 17a `wl-multi-gate` (backend + admin UI)**
- `backend/prisma/migrations/20261201_series_site_gates/migration.sql` (new)
- `backend/prisma/schema.prisma`: model `SeriesSiteGate`, relation on `EventSeries`
- `backend/scripts/apply-series-site-gates.cjs` and `.test.ts` (new)
- `backend/scripts/import-site-gate-passwords.cjs` and `.test.ts` (new)
- `backend/src/routes/siteGate.routes.ts` and `.test.ts` (new); mount it in `backend/src/index.ts`
- `backend/src/lib/siteBrand.ts`:
  - `gated`/`gateVersion` in the cache
  - the `byPendingHost` map
  - `brandRowFor` and the new `gateStateFor` use it
  - `getSeriesOrigins` stays unchanged
- `backend/src/lib/brandConfig.ts`: `hosts`. Update `brandConfig.routes.test.ts`.
- `backend/src/routes/admin-series.routes.ts`: `sitePassword` write and audit; `sitePasswordSet` on
  GET.
- `backend/src/lib/domainService.ts`: `"*"` default, `isSharedBrandProject`, conditional steps;
  `brand-admin.domain.routes.test.ts`.
- `backend/src/lib/cors.test.ts`: brands preview cases (test only).
- `backend/.env.example`: `SITE_GATE_KEY`, `BRAND_VERCEL_PROJECTS` `"*"` note.
- `scripts/anon-no-access-tables.json`: `series_site_gates`.
- `frontend/src/pages/AdminSeriesPage.tsx` (site password field) and `frontend/src/lib/` admin
  series API types.

**PR 17b `wl-multi-domain` (frontend + ops)**
- `frontend/middleware.ts`: multi mode (§2.2, §2.3, §2.8). The legacy path is unchanged.
- `frontend/siteGate.test.ts` and `frontend/middlewareBrand.test.ts`: multi cases.
- `frontend/api/brand-config.ts` and `frontend/api/_brandConfig.ts`: `effectiveBrand`, host
  aliases, `no-store` on vercel.app. Update `frontend/api/brandConfig.test.ts`.
- `frontend/api/event/[slug].ts`, `frontend/api/_ogBrand.ts`, `frontend/api/event/slug.test.ts`:
  multi mode.
- `frontend/scripts/snapshot-brand-config.mjs` (multi), `frontend/api/_brand-snapshot.json`
  (refreshed).
- `frontend/vite.config.ts`: `__BRAND_MULTI__`, `__BRAND_SNAPSHOT__`.
  `frontend/src/vite-env.d.ts`: declarations.
- `frontend/src/config/brand.ts` and `brandRuntime.ts` (+ test): bundled fallback.
- `frontend/e2e/brand-screens.mjs` (new); `frontend/package.json` devDeps `pngjs`, `pixelmatch`.
- `scripts/wl-brands-project.mjs` (new) and `scripts/wl-brands-project.test.mjs` (pure helpers:
  host selection, denylist, parity decision); `.gitignore` gets `scripts/.wl-freeze-*.json`.
- `docs/whitelabel-deploy.md`: a short "Shared brands project (migration in progress)" section.
  The full rewrite is in PR 18.

**PR 18 `wl-ss-cleanup`**
- `frontend/src/index.css`:
  - Delete every rule whose selectors are only `.team1-theme`/`.monad-theme`/`.doge-theme`/
    `.swc-theme`.
  - Where a selector list mixes old and new, remove only the old selectors.
  - Grep must show 0 hits afterwards, excluding comments.
  - Keep `.gpp-theme` and every `.wl-theme`/`.brand-*` rule.
- `frontend/src/App.tsx`: remove the `doge-theme`/`monad-theme`/`swc-theme`/`team1-theme` font
  branches. Keep the `__BRAND_RUNTIME__ && brand-monad` JetBrains branch.
- `frontend/src/components/Header.tsx:65`: drop the `monad-theme` fallback.
- `frontend/src/pages/SeriesLandingPage.tsx:177`: `brand-doge` only.
- Comments in `DisplayPage.tsx` and `ThemePanel.tsx`; fixtures in `BrandAdminPage.test.tsx`.
- `frontend/src/config/brand.ts`, `vite.config.ts` `brandIndexHtml`, `middleware.ts`,
  `api/event/[slug].ts`, `api/_ogBrand.ts`, `api/brand-config.ts`,
  `scripts/snapshot-brand-config.mjs`:
  - Stop reading `VITE_BRAND_NAME/DOMAIN/LOGO_URL/FAVICON_URL/OG_IMAGE/TAGLINE/DESCRIPTION/
    SUPPORT_EMAIL/THEME_CLASS/SERIES_SLUG`. The RSV.Pizza defaults become constants, equal to
    today's fallbacks.
  - Remove the slug-keyed code paths and the single-`SITE_PASSWORD` gate mode. The frozen legacy
    deployments keep their own baked copy, so rollback still works.
  - Keep `VITE_BRAND_RUNTIME` and `VITE_BRAND_MULTI`.
- `scripts/check-no-hardcoded-brand.js` / `brand-check-allowlist.json`: adjust if the constants
  move.
- `docs/whitelabel-deploy.md`: rewrite (§5).
- Ops, not code (Snax): remove the `VITE_BRAND_*` / `SITE_PASSWORD` env from the frozen legacy
  projects, or delete the projects (Q5).

---

## 4. Ordered rollout

Legend: **[Claude]** read-only or code, no approval needed. **[Snax OK]** Claude prepares and runs
after Snax's explicit OK. **[Snax runs]** prod env or secret changes that Claude is blocked from;
Snax runs a one-line script (`! node ...` or `! bash <scratchpad>/x.sh`, clipboard offered).

**Phase 0: prerequisites**
1. [Claude] `VERCEL_TOKEN=... node scripts/wl-brands-project.mjs env-diff`, after PR 17b's script
   exists. Before that, run it from the branch. Confirm the shared vars and `SITE_GATE_BYPASS` are
   identical across the 4 projects. Any mismatch is a decision for Snax (Q4).
2. [Claude] Read-only DB check: there are no `pending_domain_status IN
   ('attached','ready','live')` rows (custom-domain freeze), and no `event_series.theme_class` uses
   an old `*-theme` class (needed for PR 18).

**Phase 1: PR 17a `wl-multi-gate`**

3. [Claude] Implement it. Run backend vitest
   `npx vitest run --changed origin/master --maxWorkers=3` and frontend `tsc`.
4. [Claude] `node --env-file=.env scripts/apply-series-site-gates.cjs` (dry run), and show Snax the
   output.
5. **[Snax OK] `apply-series-site-gates.cjs --apply` on prod. BEFORE merge.** Then
   `npm --prefix backend run check:schema-drift` and `scripts/check-rls-anon-exposure.js` must be
   green.
6. [Claude] `import-site-gate-passwords.cjs` dry run. Expect `would set` for all 4.
7. **[Snax runs] `import-site-gate-passwords.cjs --apply`.** It reads the prod secrets and writes
   the prod DB. Claude may run it instead with an explicit OK.
8. **[Snax runs] `wl-brands-project.mjs setup --apply`.** It creates `rsvpizza-brands`, copies the
   env, and generates `SITE_GATE_KEY` into the brands project **and the backend project**. A
   backend redeploy is not needed yet: step 9's merge deploys it.
9. [Snax OK, per the "merge PRs myself" memory: merge once review, tests and a Ready build are
   green] Merge 17a. The backend deploys.
   - Verify `GET /api/site-gate/state?slug=doge` with the bearer returns `{known:true, gated:true}`,
     and without the bearer returns 401. Use a curl script that reads the key from Vercel and never
     echoes it.
   - Verify rsv.pizza and the 4 legacy brand sites are unchanged (spot check, gates still 401).

**Phase 2: PR 17b `wl-multi-domain`**

10. [Claude] Implement it. Run frontend vitest `--maxWorkers=3`, `tsc -p tsconfig.app.json`, the
    hooks lint and the brand check.
    - Show the rsv.pizza default build's JS chunks are byte-identical to master.
    - Push. The previews build on `rsvpizza` (rsv.pizza), the 4 legacy projects, and
      `rsvpizza-brands`.
11. [Claude] Screenshot diff (§2.9, case 1) for all 4 brands: legacy prod vs the 17b shared
    preview with `wl_brand`. All must be 0 px (or the listed tolerance).
    - Manual preview checks:
      - `?brand=` redirect and cookie on the preview.
      - Gate form and wrong-password message.
      - A cookie from `?brand=team1` doesn't open `?brand=doge` on the same preview: a different
        series id is in the HMAC.
      - The real-host rules are unit-tested.
      - Neutral 404 with no brand.
      - `x-wl-multi: 1` present.
      - rsv.pizza preview unchanged.
12. [Claude] `/ship`. Reviewer agent. Then merge per the merge rule. Shared prod deploys with **no
    custom domains**, so there's no user traffic.
13. [Claude] Re-run the screenshot diff (case 2) for all 4 brands against
    `rsvpizza-brands-pizza-dao.vercel.app`. Save the A images per brand as the baseline for the
    move.

**Phase 3: move one brand at a time.** Suggested order: `team1`, then `monad`, then `swc`, then
`doge` (doge is the pilot brand, so it goes last). At least 24 h of soak after the first move, then
the others can follow a day apart. Snax picks the order (Q3). Per brand:

14. [Claude] `wl-brands-project.mjs move <slug> --screens <dir>` dry run. Show Snax the preflight.
15. **[Snax OK] `move <slug> --apply`.** It is a production routing change for that brand. It
    auto-rolls-back on a failed post-check.
16. [Claude] Post-move checks:
    - Screenshot diff, case 3 (baseline vs the real domain).
    - Crawler meta: `curl -A facebookexternalhit` on `/`, `/events` and one event page show the
      brand's title, OG and URL.
    - Gate: 401 without a cookie; the password works; the bypass works.
    - The doge cookie value replayed on team1 is rejected (do this after the 2nd move).
    - Spot-check login (email code) and RSVP.
    - Report to Snax.
17. **[Snax OK] `freeze <slug> --apply`.** The legacy project stops building and its last
    deployment is the rollback target.
18. Rollback, any time: **[Snax OK] `move <slug> --rollback --apply`**. It takes seconds. Users
    re-enter the gate password. If the brand was frozen, its deployment is the pre-move one.
    Unfreeze only if the rollback lasts longer than a day.

**Phase 4: after all 4 moves**

19. **[Snax runs]** Set backend `BRAND_VERCEL_PROJECTS={"*":"rsvpizza-brands"}` and redeploy the
    backend. Lift the custom-domain freeze.
20. Soak for 14 days. Watch:
    - Vercel function logs for `brand-config` and middleware errors
    - backend `site_gate` 429s and 5xx
    - `series_audit` `gate.*` rows

**Phase 5: PR 18 `wl-ss-cleanup`**

21. [Claude] Implement it.
    - Screenshot diff, case 4, for all 4 brands **and rsv.pizza** (home, event, create, /events at
      1440 and 390).
    - Frontend vitest, `tsc`, hooks lint.
    - Confirm the rsv.pizza diff is 0 px. Its CSS shrinks, and its JS changes only by the removed
      dead branches.
22. Merge per the merge rule.
23. **[Snax decides/runs]** Remove the `VITE_BRAND_*` / `SITE_PASSWORD` env from the frozen legacy
    projects, or delete the 4 legacy projects (Q5). After either, rollback means re-creating the
    project, so do it only once Snax is comfortable.

---

## 5. Docs (`docs/whitelabel-deploy.md` rewrite in PR 18)

Replace the "one Vercel + Supabase project per brand" playbook with these sections:
1. Architecture: rsv.pizza project, `rsvpizza-brands` (host-keyed, `VITE_BRAND_MULTI=1`), shared
   backend and DB.
2. Runtime config: `/api/brand-config`, `/brand-config.js`, the fallback chain including the
   bundled snapshot, and roughly 60 s propagation.
3. Brand admins: invite, accept, `/brand-admin` tabs (short, with a link to §2.1 of the parent
   plan).
4. New brand checklist:
   1. Series row with `site_url=https://<slug>.rsv.pizza`.
   2. Tokens (`apply-brand-tokens.cjs`) or the Look tab.
   3. Site password in AdminSeriesPage.
   4. Attach `<slug>.rsv.pizza` to `rsvpizza-brands`.
   5. DNS CNAME through `~/Code/namecheap/add-dns-record.py` (dry run, then `--apply`, Snax OK).
   6. Brand-screens smoke.
5. The gate: DB passwords, per-host cookie, bypass header, `/api/site-gate` bearer, and roughly
   2 minutes of propagation.
6. Previews: `rsvpizza-brands-git-<branch>-pizza-dao.vercel.app/?brand=<slug>`, honored only on
   `*.vercel.app`.
7. Custom domains (keep §6, minus the `VITE_BRAND_DOMAIN` step).
8. The ops script reference (`wl-brands-project.mjs`) and the rollback story.

---

## 6. Tests

**PR 17a (backend vitest `--maxWorkers=3`)**
- `apply-series-site-gates.test.ts`:
  - The SQL is additive: no DROP/DELETE/GRANT/SET/realtime.
  - RLS and REVOKE are present.
  - The table is on the anon-no-access list.
  - The default mode is the dry run.
- `siteGate.routes.test.ts`:
  - 503 when `SITE_GATE_KEY` is unset or under 32 characters. 401 with a missing or wrong bearer.
  - `state` by host, by alias, by pending-attached host, and by slug. An unknown host gives
    `{known:false}`. A degraded cache gives 503.
  - `verify` ok and wrong.
  - 429 per (series, IP) and per series. `x-gate-client-ip` is ignored without a valid bearer.
  - The response never has hash-like fields.
  - The password never appears in logs (spy on console).
- `admin-series.routes.test.ts`:
  - `sitePassword` set stores bcrypt, bumps the version, and writes an audit row without the
    secret.
  - `null` clears and bumps.
  - GET returns `sitePasswordSet` and no hash.
  - A password under 8 characters is a 400.
- `brand-admin.routes.test.ts`: `sitePassword` is rejected by the allowlist.
- `siteBrand.test.ts`: a pending host resolves in `brandRowFor` but is **not** in
  `getSeriesOrigins()`.
- `brandConfig.routes.test.ts`: the key list includes `hosts` and still excludes everything
  private.
- `brand-admin.domain.routes.test.ts`:
  - A `"*"` default, with the slug overriding it.
  - Cutover and rollback steps omit `VITE_BRAND_DOMAIN` on the shared project and keep it on a
    legacy one.
- `cors.test.ts`: brands preview origins are allowed; bare `rsvpizza-brands.vercel.app` is denied.
- `import-site-gate-passwords.test.ts`: no secret in stdout; the dry run doesn't write; preview
  and production values that differ are reported as "differs" only.

**PR 17b (frontend vitest `--maxWorkers=3`, `tsc -p tsconfig.app.json`, hooks lint)**
- Gate (multi):
  - A cookie minted for `doge.rsv.pizza` is rejected on `team1.rsv.pizza`, on a doge alias host,
    and on a vercel.app preview.
  - A cookie with an old `v` is rejected. A v1 cookie is rejected.
  - Bypass works.
  - `/__gate` posts to verify with the bearer and client IP.
  - On ok, the Set-Cookie has no `Domain=` and the 303 goes to a safe `next`. Wrong, 429 and
    backend-error forms behave as specified.
  - Fail closed (503) on a cold isolate with the backend down. The stale state is used on error.
  - Open assets still pass when the backend is down.
- Brand selection:
  - `?brand=` gives a 303 plus the cookie on `x-pizza-dao.vercel.app`. It is ignored on
    `doge.rsv.pizza` and `vercel.app.evil.com`. An invalid slug gives 400.
  - The `wl_brand` cookie is ignored on real hosts.
  - An unknown host or a missing brand gives the neutral 404 with noindex.
  - `x-wl-multi` is present only in multi mode.
  - `VITE_BRAND_SERIES_SLUG` is ignored when multi.
- Legacy mode: every existing `siteGate.test.ts` and `middlewareBrand.test.ts` case passes
  unchanged with `VITE_BRAND_MULTI` unset. No `x-wl-multi` header.
- `brandConfig.test.ts`:
  - vercel.app with a cookie gives a slug lookup with `private, no-store` and `Vary: Cookie`.
  - A real host gives a host lookup with `CACHE`.
  - The snapshot pick matches by alias host.
  - `effectiveBrand` parity with the middleware copy.
- `brandRuntime.test.ts`: `pickBundledBrand` by host, by alias, and by cookie only on vercel.app.
- `brand.ts` with no `window.__BRAND__` overlays from the bundled snapshot.
- `api/event/slug.test.ts`: in multi mode, `SITE_URL`, name and series scope come from the host
  config.
- Crawler meta: in multi mode `/events` gets brand meta. In legacy mode it is untouched.
- Build proof (PR description):
  - The default build's `index.html` is byte-identical (the existing test).
  - The rsv.pizza default build's JS chunks are byte-identical to master after hash normalization.
- `scripts/wl-brands-project.test.mjs`: host intersection, `rsv.pizza`/`www` denylist, vercel.app
  exclusion, gate-parity decision table.

**PR 18**
- Frontend vitest, `tsc`, hooks lint, brand check.
- Grep gate: no `(team1|monad|doge|swc)-theme` outside comments and plans.
- Screenshot diff, case 4 (4 brands + rsv.pizza), 0 px.
- Full suites once before merge: backend and frontend `npx vitest run --maxWorkers=3`.

---

## 7. Approach notes and alternatives considered

| Topic | Chosen | Alternatives (why not) |
|---|---|---|
| Gate storage | separate `series_site_gates` table, bcrypt | `event_series` column: leaks through many full-row reads (admin GET JSON, `series_audit` snapshots) unless every call site changes or Prisma global `omit` retypes the client. Env `SITE_PASSWORDS` JSON map: rejected by Snax (decision 6). |
| Password check | backend `/verify` (bearer), middleware mints the cookie | Middleware fetches the hash and verifies at the edge: hashes leave the backend, there's no rate limit, and bcrypt is awkward in Web Crypto. Public verify endpoint: the rate limit would key on the Vercel egress IP. |
| Cookie binding | HMAC over host, series id and gate version with a project secret | HMAC of the password (today): no host binding, and changing the password is the only revocation. |
| Preview brand selection | `?brand=` → 303 + `wl_brand` cookie, vercel.app only, `no-store` config | Query only: `/brand-config.js` is a separate request without the page's query. Brand in path: every route changes. |
| Unknown host | neutral 404, fail closed | Serve default RSV.Pizza: an ungated clone on any attached host. |
| Rollback | Vercel domain `move` back to the frozen legacy deployment | Remove + add: a window with no project. Rebuilding legacy: slow, and after PR 18 the code lacks slug mode. |
| Row 17 as one PR | split into 17a/17b | One PR: the shared preview can't exercise backend endpoints that aren't on prod yet. |
| `BRAND_VERCEL_PROJECTS` | `"*"` default key | New env var: one more prod env to manage. |

---

## 8. Risks

- **Exposing a gated brand.**
  - Mitigations: fail-closed gate state, the gate-parity preflight in `move`, auto-rollback on a
    post-check failure, and the neutral 404 for unknown hosts.
  - Tests cover the backend-down and unknown-host paths.
- **Shared blast radius.** One bad master build hits all moved brands.
  - Mitigations: the `wl-*`/master ignored-build-step, the screenshot diff on the shared preview
    before each merge in the brand PR family, and per-brand rollback in seconds while legacy
    projects are frozen.
  - Vercel Instant Rollback on `rsvpizza-brands` also works for all brands at once.
- **Gate depends on the backend.** A cold isolate plus backend downtime gives a 503 page on brand
  HTML. Acceptable, because the app is unusable without the backend anyway. Warm isolates keep
  serving stale state.
- **`SITE_GATE_KEY` leak** would let someone mint cookies for any gated host.
  - It lives only in the brands project and backend env, is never printed, and is at least 32
    random bytes.
  - Rotation = new key in both places (all gate cookies become invalid). Document it.
- **Everyone re-enters the gate password once** after the move (v1 cookie is invalid), and again
  after a rollback. Gated brands are pre-launch with small audiences. Tell partner contacts (Q3).
- **CDN mixing on previews.** Prevented by `private, no-store` + `Vary: Cookie` on vercel.app.
  Real hosts are keyed by `?host=`, as the rewrite does today.
- **Vercel CNAME recommendations.** The move script checks `misconfigured:false`. If Vercel asks
  for a new CNAME, that's a DNS change through `~/Code/namecheap` (dry run, then Snax OK).
- **Env drift between brand projects** (for example `VITE_AI_ORDERING` differing per brand). It
  can't be per-brand on one build. `env-diff` catches it before setup, and Snax decides.
- **rsv.pizza drift.** Every new path is behind `VITE_BRAND_MULTI` or `__BRAND_MULTI__`.
  - Proof: byte-identical JS for the default build, and the existing middleware tests pass
    unchanged.
  - `vercel.json` is shared with rsv.pizza: 17b makes **no** `vercel.json` change.
- **PR 18 deletes CSS that rsv.pizza `/series/<slug>` might still use**, through
  `series.themeClass`. The phase 0 DB check confirms no row holds an old class. The rsv.pizza
  screenshot diff includes `/series/<slug>` for each brand.

---

## 9. Verification summary

- **Unit tests**: §6.
- **Vercel previews**:
  - rsv.pizza: `https://rsvpizza-git-wl-multi-gate-pizza-dao.vercel.app` and the `wl-multi-domain`
    and `wl-ss-cleanup` equivalents must look unchanged (home, event, create).
  - Shared: `https://rsvpizza-brands-git-wl-multi-domain-pizza-dao.vercel.app/?brand=<slug>`.
- **Screenshot diffs**: §2.9 cases 1-4, 0 px per brand.
- **Live checks after each move**: step 16.
- **CI**: schema-drift, rls-anon-exposure (C1 with `series_site_gates`), hooks lint, brand check.

---

## 10. Open questions for Snax

1. **Gate password minimum**: 8 characters for new passwords set in the UI (imported ones are kept
   as they are). OK?
2. **Preview protection on `rsvpizza-brands`**:
   - Proposed: no Vercel SSO, matching doge, team1 and monad. The per-brand DB gate also covers
     previews.
   - Or enable `all_except_custom_domains`, as swc has. Then the screenshot runner also needs the
     protection-bypass secret.
3. **Move order and partner notice**:
   - Proposed order: team1, monad, swc, then doge.
   - Should partner contacts be told they'll re-enter the site password once?
4. **If `env-diff` finds per-brand differences** (for example `VITE_AI_ORDERING` or
   `SITE_GATE_BYPASS`): which value wins, or does that feature need to become runtime config?
5. **Legacy projects after PR 18**: keep them frozen as a rollback target (cheap, no builds), or
   delete them? Proposed: keep them frozen for 30 days, then delete with your OK.
6. **Custom-domain freeze during the move window**: ops note only (proposed, since there are no
   partner domains today), or a code guard?

## Snax decisions (2026-12-01: "defaults")
1. 8-character minimum for new gate passwords; imported ones unchanged.
2. No Vercel SSO on rsvpizza-brands previews.
3. Move order team1, monad, swc, doge; tell partner contacts they'll re-enter the site password once.
4. env-diff differences: Claude shows them to Snax, Snax picks.
5. Delete legacy brand projects 30 days after PR 18.
6. Pausing custom-domain attach during moves is a note only.

## 17b notes from 17a review
- The middleware must trust the `v` returned by `/verify` when it mints the cookie (or refresh its cached gate state on a successful verify). Otherwise, right after a password change, the isolate's cached `v` (up to about 60 s stale) disagrees with the new cookie and the visitor is re-prompted.
- The middleware must always send `x-gate-client-ip`. A missing header lands every visitor in one shared `unknown` rate-limit bucket (10 attempts per 15 min for everyone).
- The per-series budget (300 per hour) counts successful logins as well as failures, so a busy site or a scripted check can exhaust it.
- bcrypt ignores bytes past 72, so two passwords that share their first 72 bytes are equivalent. The 200-character cap is not a strength guarantee.
