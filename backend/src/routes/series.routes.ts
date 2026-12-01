/**
 * Public, read-only event-series config (white-label Phase 2c/2d foundation).
 *
 *   GET /api/series           List active series (public branding fields).
 *   GET /api/series/:slug     One series by slug.
 *
 * event_series is RLS-locked to the backend (Phase 1); this serves its
 * NON-SENSITIVE branding config to public surfaces (landing / map / flyer)
 * through the service-role Prisma client, so the browser never gets direct DB
 * access. internalTags is intentionally never returned.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database.js';
import { AppError } from '../middleware/error.js';
import { isTestParty } from '../lib/testParty.js';
import { normalizeThemeTokens } from '../lib/themeTokens.js';
import { sanitizeFlyerArt } from '../lib/flyerArt.js';

const router = Router();

function publicFlyerArt(v: unknown): { poster?: string; rollup?: string } | null {
  const a = sanitizeFlyerArt(v);
  if (!a) return null;
  const out: { poster?: string; rollup?: string } = {};
  if (a.poster) out.poster = a.poster;
  if (a.rollup) out.rollup = a.rollup;
  return Object.keys(out).length ? out : null;
}

function toPublic(s: {
  id: string; slug: string; name: string; displayName: string; isActive: boolean;
  themeClass: string | null; logoUrl: string | null; ogImageUrl: string | null;
  flyerTemplateKey: string | null;
  logoLightUrl?: string | null; themeTokens?: unknown; flyerArt?: unknown;
  siteUrl: string | null; brandName: string | null;
  createFlow: string | null; nameTemplate: string | null;
  description: string | null; eventType: string | null; publicTags: string[];
  requireApproval: boolean; hideGuests: boolean; photosEnabled: boolean; photosPublic: boolean;
  eventDate: Date | null; eventStartTime: string | null; eventEndTime: string | null;
}) {
  return {
    id: s.id,
    slug: s.slug,
    name: s.name,
    displayName: s.displayName,
    isActive: s.isActive,
    themeClass: s.themeClass,
    logoUrl: s.logoUrl,
    ogImageUrl: s.ogImageUrl,
    flyerTemplateKey: s.flyerTemplateKey,
    logoLightUrl: s.logoLightUrl ?? null,
    // Standard flyer inputs (non-sensitive, §2.8). Tokens are re-validated on the way out; flyer
    // art is sanitized and `bespokeKey` is dropped (only the poster/rollup URLs are public).
    themeTokens: normalizeThemeTokens(s.themeTokens),
    flyerArt: publicFlyerArt(s.flyerArt),
    siteUrl: s.siteUrl,
    brandName: s.brandName,
    createFlow: s.createFlow,
    nameTemplate: s.nameTemplate,
    description: s.description,
    eventType: s.eventType,
    publicTags: s.publicTags,
    requireApproval: s.requireApproval,
    hideGuests: s.hideGuests,
    photosEnabled: s.photosEnabled,
    photosPublic: s.photosPublic,
    eventDate: s.eventDate ? s.eventDate.toISOString() : null,
    eventStartTime: s.eventStartTime,
    eventEndTime: s.eventEndTime,
  };
}

// Only public branding columns — never internalTags.
const PUBLIC_SELECT = {
  id: true, slug: true, name: true, displayName: true, isActive: true,
  themeClass: true, logoUrl: true, ogImageUrl: true, flyerTemplateKey: true, logoLightUrl: true, themeTokens: true, flyerArt: true, siteUrl: true, brandName: true, createFlow: true, nameTemplate: true, description: true,
  eventType: true, publicTags: true, requireApproval: true, hideGuests: true,
  photosEnabled: true, photosPublic: true, eventDate: true,
  eventStartTime: true, eventEndTime: true,
} as const;

// GET /api/series — active series (public branding).
router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = await prisma.eventSeries.findMany({
      where: { isActive: true },
      orderBy: [{ createdAt: 'asc' }],
      select: PUBLIC_SELECT,
    });
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.json({ series: rows.map(toPublic) });
  } catch (error) {
    next(error);
  }
});

// GET /api/series/:slug — one series by slug.
router.get('/:slug', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const slug = req.params.slug?.trim();
    if (!slug) throw new AppError('slug is required', 400, 'VALIDATION_ERROR');
    const row = await prisma.eventSeries.findUnique({
      where: { slug },
      select: PUBLIC_SELECT,
    });
    if (!row) throw new AppError('Series not found', 404, 'NOT_FOUND');
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.json({ series: toPublic(row) });
  } catch (error) {
    next(error);
  }
});

// GET /api/series/:slug/cities/:city/count — how many live events the series already has in a
// city (soft "a party already exists in <city>" hint for the global_day create flow). Returns only
// a number: no event data, no PII.
router.get('/:slug/cities/:city/count', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const slug = req.params.slug?.trim();
    const city = req.params.city?.trim();
    if (!slug || !city) throw new AppError('slug and city are required', 400, 'VALIDATION_ERROR');
    const series = await prisma.eventSeries.findUnique({ where: { slug }, select: { id: true, siteUrl: true, isActive: true } });
    if (!series || !series.isActive || !series.siteUrl) throw new AppError('Series not found', 404, 'NOT_FOUND');
    // lower(city) = lower($1): parameterized exact match (no ILIKE wildcards), uses idx_parties_city_lower.
    const rows = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*)::bigint AS n FROM parties
      WHERE event_series_id = ${series.id}::uuid
        AND lower(city) = lower(${city.slice(0, 100)})
        AND cancelled_at IS NULL
        AND underboss_status IN ('pending', 'approved', 'listed')`;
    const count = Number(rows[0]?.n ?? 0);
    res.set('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
    res.json({ city, count });
  } catch (error) {
    next(error);
  }
});

// GET /api/series/:slug/events — public event cards for the series (approved or
// community-listed, not cancelled). Powers the series landing page + map.
router.get('/:slug/events', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const slug = req.params.slug?.trim();
    if (!slug) throw new AppError('slug is required', 400, 'VALIDATION_ERROR');
    const series = await prisma.eventSeries.findUnique({ where: { slug }, select: { id: true, siteUrl: true, isActive: true } });
    if (!series) throw new AppError('Series not found', 404, 'NOT_FOUND');

    // Every series lists only admin-approved/community-listed events (D5: brand events
    // need approval, same as GPP). Active branded series (site_url set) additionally
    // exclude password-protected events and return venue/address/guest count.
    const branded = !!series.siteUrl && series.isActive;
    const underbossFilter = { in: ['approved', 'listed'] };

    const rows = await prisma.party.findMany({
      where: {
        eventSeriesId: series.id,
        underbossStatus: underbossFilter,
        cancelledAt: null,
        ...(branded ? { password: null } : {}),
      },
      orderBy: [{ date: 'asc' }],
      select: {
        id: true, name: true, customUrl: true, inviteCode: true, city: true,
        country: true, region: true, date: true, latitude: true, longitude: true,
        eventImageUrl: true, underbossStatus: true, labels: true,
        // Branded series only: venue/address/guest count, same fields a public event page shows.
        ...(branded ? { venueName: true, address: true, hideGuests: true, _count: { select: { guests: true } } } : {}),
      },
      take: 2000,
    });

    const events = rows.filter((e) => !isTestParty(e.name)).map((e) => ({
      id: e.id,
      name: e.name,
      city: e.city,
      country: e.country,
      region: e.region,
      date: e.date ? e.date.toISOString() : null,
      latitude: e.latitude,
      longitude: e.longitude,
      eventImageUrl: e.eventImageUrl,
      slug: e.customUrl || e.inviteCode,
      labels: e.labels ?? [],
      community: e.underbossStatus === 'listed',
      ...(branded ? {
        venueName: (e as any).venueName ?? null,
        address: (e as any).address ?? null,
        // Honors the host's hideGuests flag, like the public event page.
        guestCount: (e as any).hideGuests ? null : ((e as any)._count?.guests ?? 0),
      } : {}),
    }));
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.json({ events });
  } catch (error) {
    next(error);
  }
});

export default router;
