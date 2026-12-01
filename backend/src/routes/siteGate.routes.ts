/**
 * /api/site-gate (wl-multi-domain PR 17a): per-host site gate for the shared brands project.
 *
 * Server-to-server only. The frontend middleware calls these with `Authorization: Bearer
 * <SITE_GATE_KEY>`; anything else is a 401 (so gate state is not publicly enumerable), and an unset
 * or short (<32 chars) key is a 503.
 *
 *   GET  /api/site-gate/state?host=<host>|slug=<slug>   -> { known, seriesId?, gated?, v? }
 *   POST /api/site-gate/verify {host|slug, password}    -> { ok: true, seriesId, v } | { ok: false }
 *
 * `x-gate-client-ip` is trusted ONLY after the bearer matched (the middleware fills it from
 * x-real-ip / x-forwarded-for). Never logs the password or the hash.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '../config/database.js';
import { gateStateFor } from '../lib/siteBrand.js';
import { verifySecret } from '../lib/secretHash.js';
import { reserveKeyBucketTimed } from '../lib/seriesInviteLimit.js';
import { normalizeIp } from '../lib/normalizeIp.js';

const router = Router();

export const SITE_GATE_IP_BUCKET = 'site_gate_ip';
export const SITE_GATE_IP_LIMIT = 10;
export const SITE_GATE_IP_WINDOW_MS = 15 * 60 * 1000;
export const SITE_GATE_SERIES_BUCKET = 'site_gate_series';
export const SITE_GATE_SERIES_LIMIT = 300;
export const SITE_GATE_SERIES_WINDOW_MS = 60 * 60 * 1000;
export const MAX_GATE_PASSWORD_LENGTH = 200;

const HOST_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/;
const SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;

/** Constant-time bearer check: compare HMACs of both sides so length never leaks. */
function bearerMatches(header: string | undefined, key: string): boolean {
  const m = /^Bearer (.+)$/.exec(header || '');
  if (!m) return false;
  const mac = (v: string) => createHmac('sha256', 'site-gate-bearer').update(v).digest();
  return timingSafeEqual(mac(m[1]), mac(key));
}

function requireGateKey(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  const key = process.env.SITE_GATE_KEY;
  if (!key || key.length < 32) return res.status(503).json({ error: 'not configured' });
  if (!bearerMatches(req.headers.authorization, key)) return res.status(401).json({ error: 'unauthorized' });
  next();
}
router.use(requireGateKey);

function one(v: unknown): string {
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === 'string' ? x.trim().toLowerCase() : '';
}

/** `{host}` or `{slug}` from a query/body; null when neither is valid. */
function target(src: Record<string, unknown>): { host?: string; slug?: string } | null {
  const slug = one(src.slug);
  const host = one(src.host);
  if (slug) return SLUG_RE.test(slug) ? { slug } : null;
  if (host) return HOST_RE.test(host) ? { host } : null;
  return null;
}

router.get('/state', async (req: Request, res: Response) => {
  const t = target(req.query as Record<string, unknown>);
  if (!t) return res.status(400).json({ error: 'host or slug is required' });
  const { state, degraded } = await gateStateFor(t);
  if (!state) {
    if (degraded) return res.status(503).json({ error: 'unavailable' });
    return res.json({ known: false });
  }
  return res.json({ known: true, seriesId: state.seriesId, gated: state.gated, v: state.v });
});

router.post('/verify', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const t = target(body);
    const password = body.password;
    if (!t || typeof password !== 'string' || !password || password.length > MAX_GATE_PASSWORD_LENGTH) {
      return res.status(400).json({ error: 'host or slug and password are required' });
    }
    const { state, degraded } = await gateStateFor(t);
    if (!state) {
      if (degraded) return res.status(503).json({ error: 'unavailable' });
      return res.json({ ok: false });
    }

    // Trusted only because the bearer matched above.
    const rawIp = typeof req.headers['x-gate-client-ip'] === 'string' ? (req.headers['x-gate-client-ip'] as string).trim() : undefined;
    const ip = normalizeIp(rawIp);
    const ipRes = await reserveKeyBucketTimed(
      SITE_GATE_IP_BUCKET, `${state.seriesId}:${ip}`, SITE_GATE_IP_LIMIT, SITE_GATE_IP_WINDOW_MS,
    );
    const seriesRes = ipRes.ok
      ? await reserveKeyBucketTimed(SITE_GATE_SERIES_BUCKET, state.seriesId, SITE_GATE_SERIES_LIMIT, SITE_GATE_SERIES_WINDOW_MS)
      : null;
    if (!ipRes.ok || !seriesRes?.ok) {
      const refused = ipRes.ok ? seriesRes! : ipRes;
      const fallbackMs = ipRes.ok ? SITE_GATE_SERIES_WINDOW_MS : SITE_GATE_IP_WINDOW_MS;
      // Real time until a slot frees up; the full window only if the store didn't say.
      const retryAfter = Math.max(1, Math.ceil((refused.retryAfterMs ?? fallbackMs) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'too many attempts', retryAfter });
    }

    // Fresh read (not the 60 s cache) so a just-changed password and version apply immediately.
    const row = await prisma.seriesSiteGate.findUnique({
      where: { seriesId: state.seriesId },
      select: { passwordHash: true, version: true },
    });
    if (!row?.passwordHash) return res.json({ ok: false });
    const ok = await verifySecret(row.passwordHash, password);
    return ok ? res.json({ ok: true, seriesId: state.seriesId, v: row.version }) : res.json({ ok: false });
  } catch (err) {
    // Rate-limit store outage or DB error: fail closed. Log the message only, never the request body.
    console.error('site-gate verify failed:', err instanceof Error ? err.message : 'unknown error');
    return res.status(503).json({ error: 'unavailable' });
  }
});

export default router;
