# White-label playbook

How white-label brands (Team1, Monad, Own The Doge, Stand With Crypto, and any new one) run on RSV.Pizza.
Brands are **data, not deploys**: a brand is an `event_series` row plus theme tokens, served by one shared
Vercel project, keyed by the request host. There is no per-brand Vercel project, no per-brand Supabase
project, and no `VITE_BRAND_*` build env.

Plans: `plans/wl-multi-domain.md` (this architecture), `plans/wl-self-serve-brands.md` (brand admins and the
runtime config), `plans/wl-custom-domain-email.md` (custom domains and sending email).

---

## 1. Architecture

| Piece | What it is |
|---|---|
| rsv.pizza project | The default site. Built with no brand env; the RSV.Pizza defaults are constants in `frontend/src/config/brand.ts`. Unscoped, no gate. |
| `rsvpizza-brands` project | The shared brands project. Built with `VITE_BRAND_RUNTIME=1` and `VITE_BRAND_MULTI=1`. Every brand host (`<slug>.rsv.pizza`, partner custom domains) is attached to it. The brand comes from the request host. |
| Backend and DB | One backend project and one Supabase project for everything. Brand config, gate passwords and brand admins live in the DB. |

Those two flags are the only brand-related build env that still exists. Everything else (name, tagline,
domain, logo, favicon, OG image, support email, theme class, series scope, description) comes from the
series row at runtime.

`BRAND` in `frontend/src/config/brand.ts` starts as the RSV.Pizza constants. On a runtime build the series
config (`window.__BRAND__`) is overlaid on it, so brand-scoped behaviour (`BRAND.isBranded`,
`BRAND.seriesSlug`, the series-scoped pages) switches on only when a brand resolves for the host.

---

## 2. Runtime config

- **`GET /api/brand-config`** (backend, public): the public brand config for a series, looked up by `host`
  or `slug`. It never includes private fields (gate password, admin emails). Cached upstream.
- **`/brand-config.js`** (`frontend/api/brand-config.ts`): a blocking script loaded first in `<head>` that
  sets `window.__BRAND__` and the theme variables before the app runs, so the brand never flashes. On the
  shared project the brand is the real `Host` header (never the spoofable `?host=`), or on `*.vercel.app`
  only the `wl_brand` cookie.
- **Fallback chain**: backend (CDN-cached) -> this function instance's last good copy -> the build-time
  snapshot (`frontend/api/_brand-snapshot.json`, refreshed by `prebuild`) -> an empty script (the app then
  shows the RSV.Pizza defaults). The app also bundles the snapshot (`__BRAND_SNAPSHOT__`) and picks the
  brand by host if `/brand-config.js` fails to load.
- **Propagation**: a brand edit reaches the edge in roughly 60 seconds (function and CDN caches).
- **Crawler HTML**: `frontend/middleware.ts` rewrites the home and event `<head>` per host for crawlers, and
  `frontend/api/event/[slug].ts` serves event OG pages per host. An unknown host gets a neutral 404, never
  the default tags.

---

## 3. Brand admins

A super-admin invites a brand admin by email from the series admin page. The invitee accepts the emailed
link, then manages their own brand at `/brand-admin`: Look (theme tokens, with a live preview), Details,
Domain and Email tabs. See section 2.1 of `plans/wl-self-serve-brands.md` for roles and the invite flow.

---

## 4. New brand checklist

1. **Series row** in the super-admin series page, with `site_url=https://<slug>.rsv.pizza`.
2. **Tokens**: `node backend/scripts/apply-brand-tokens.cjs` (dry run, then `--apply`) for a seeded brand, or
   the Look tab for a self-serve one. A brand needing styling the tokens cannot express gets a
   `.wl-theme.brand-<slug>` block in `frontend/src/index.css` and `theme_class = 'brand-<slug>'`.
3. **Site password** (optional): set it in the series admin page. It is stored hashed in `series_site_gates`.
   Empty means an open site.
4. **Attach `<slug>.rsv.pizza` to `rsvpizza-brands`** (Vercel domain add).
5. **DNS CNAME** through `~/Code/namecheap/add-dns-record.py` (dry run first, then `--apply`; needs Snax's OK).
   Never edit the zone by hand.
6. **Smoke**: `node frontend/e2e/brand-screens.mjs` (home, event, create, `/events` at 1440 and 390), and
   `?brand=<slug>` on the shared preview URL.

---

## 5. The gate

- Passwords live in `series_site_gates` (bcrypt), set in the super-admin series page. A change bumps a
  version, which invalidates old cookies.
- The middleware asks the backend (`/api/site-gate/state`, bearer `SITE_GATE_KEY`) which hosts are gated, and
  verifies submissions through `/api/site-gate/verify` (rate limited per series and IP).
- A correct password sets a **per-host** cookie `site_gate=v2.<version>.<hmac>` (HttpOnly, Secure, no
  `Domain`): a cookie from one host is rejected on every other host.
- **Bypass**: `SITE_GATE_BYPASS` (at least 32 characters) lets automation skip the gate with the
  `x-site-gate-bypass` header. Header only, never a query param.
- **Propagation**: state is cached about 60 seconds per isolate, so password changes reach the edge in
  roughly 2 minutes.
- **Fail closed**: backend or `SITE_GATE_KEY` unavailable means a 503 page, never an open site.
- The single-password `SITE_PASSWORD` mode is gone.

---

## 6. Previews

`https://rsvpizza-brands-git-<branch>-pizza-dao.vercel.app/?brand=<slug>`

`?brand=<slug>` is honored only on `*.vercel.app`: it sets the public `wl_brand` cookie and redirects. Without
a brand, previews and unknown hosts show a neutral 404. The cookie and query are ignored on real hosts.
Responses on vercel.app are `noindex` and never CDN-cached.

---

## 7. Custom domains and sending email (self-serve)

Brand admins set both up at `/brand-admin` (Domain and Email tabs). Subdomains only
(`events.partner.com`, `mail.partner.com`).

Backend env (all optional; a missing one makes only that feature answer 503 "not configured"):
`VERCEL_DOMAINS_TOKEN` + `VERCEL_TEAM_ID` (PizzaDAO-team token), `RESEND_ADMIN_KEY` (full access,
domains API only; `RESEND_API_KEY` stays send-only), `BRAND_VERCEL_PROJECTS` (JSON
`{"*":"rsvpizza-brands"}`, with per-slug overrides), `PARTNER_EMAIL_DOMAIN_LIMIT` (default 5),
`RESERVED_DOMAINS` (extra blocked domains).

Web domain: the partner requests a host and adds `_rsvpizza.<host> TXT rsvpizza-verify=<token>` plus a
CNAME. Statuses: requested, dns_ok (TXT proven), attached, ready, live. A super-admin attaches the host to the
shared project (only after the TXT matches), then cuts over once every check is green: `site_url` becomes the
new host, the old origin stays in `site_aliases`, and the old host is set to a 308 redirect. Add the new origin
to Reown. No env change or redeploy is needed, because the brand comes from the request host. Rollback restores
the previous `site_url`; the old domain is never detached (printed flyer QR codes). The partner removes their
own DNS before we ever detach a domain.

Sending domain: the backend creates the domain in Resend; `email_domain_verified_at` is set only when Resend
reports it verified and the from address is on it. Crons: `/api/cron/recheck-domains` (15 min; also clears
unproven `requested` claims after 14 days), `/api/cron/recheck-live-domains` (daily health check of ready/live
hosts: audit row + `[wl-domain-alert]` log, never auto-removes), `/api/cron/recheck-email-domains` (hourly, GET
only; clears verification only when Resend reports failed/not_found records). Super-admins can also remove a
site alias and reset a domain claim (optionally detaching it from Vercel; not while live).

---

## 8. Ops script and rollback

`node scripts/wl-brands-project.mjs <command>`:

| Command | What it does |
|---|---|
| `env-diff` | Read-only: are the shared env vars identical across the brand projects? |
| `setup [--apply]` | Create `rsvpizza-brands`, copy env, generate `SITE_GATE_KEY` into it and the backend. |
| `status` | Read-only: project, domains, latest production deploys. |
| `move <slug> [--screens <dir>] [--apply]` | Move a brand host to the shared project, after a parity and screenshot check. |
| `move <slug> --rollback [--apply]` | Move it back. |
| `freeze` / `unfreeze <slug> [--apply]` | Stop or resume builds on a legacy brand project. |

Everything except `status` and `env-diff` is a dry run unless `--apply`. The script never prints a secret.
It needs `VERCEL_TOKEN` (the PizzaDAO team token, from the keychain) and, for `move`, a read-only
`DATABASE_URL`.

**Rollback story**: while the legacy per-brand projects exist they are frozen (no builds) and keep their own
baked copy of the pre-cleanup code, so `move <slug> --rollback` points the domain back at the frozen
deployment. Once those projects are deleted, rollback means re-creating a project from an old commit, because
current code no longer has the per-brand build paths. Delete the legacy projects only once Snax is comfortable.

After PR 18, never `unfreeze` a legacy project: a legacy project rebuilt from current code has no `SITE_PASSWORD`
gate and no brand scoping. Rebuild one from a pre-PR-18 commit instead.

---

## 9. Guardrail

CI (`.github/workflows/brand-check.yml`) fails PRs that add new hardcoded
`rsv.pizza`/`RSV.Pizza`/Supabase-project-id in `frontend/src` or `backend/src`.
Keep new brand chrome flowing through `BRAND` / `brand` / `brandUrl`.

---

## Backend env (brand-related)

Existing: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `FRONTEND_URL`,
`RESEND_API_KEY`, `SITE_GATE_KEY` (at least 32 characters, shared with `rsvpizza-brands`).

Defaults for the no-series (RSV.Pizza) case; unset keeps today's behavior:

| Var | Default | Notes |
|---|---|---|
| `BRAND_NAME` | `RSV.Pizza` | email display name (`fromEmail` = `${BRAND_NAME} <${BRAND_NOREPLY_EMAIL}>`) |
| `BRAND_DOMAIN` | `rsv.pizza` | |
| `BRAND_API_DOMAIN` | `api.<domain>` | |
| `BRAND_NOREPLY_EMAIL` | `noreply@rsv.pizza` | must be a Resend-verified sender |
| `BRAND_SUPPORT_EMAIL` | `help@rsv.pizza` | |

---

## Known not-yet-parameterized

- A few code comments and admin-facing prose (e.g. SWC reimbursement tooltips: "processed through SWC, not
  rsv.pizza").
- "PizzaDAO" references: many name the operating org rather than brand chrome; triage by hand.
- The pizza domain model itself (Party/Topping/Beverage/Pizzeria) is unchanged.
