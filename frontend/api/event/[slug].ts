import type { IncomingMessage, ServerResponse } from 'node:http';
import { brandSeriesSlug, ogFallbackImage, partyAllowedOnBrand, type OgBrandEnv, type OgSeries } from '../_ogBrand.js';
import { brandMultiOn, cleanHost, effectiveBrand, type RuntimeBrandConfig } from '../_brandConfig.js';

// The helpers Vercel's Node runtime adds to req/res. Declared here instead of importing
// @vercel/node, which only supplied these types and pulled in a vulnerable undici.
type VercelRequest = IncomingMessage & { query: Record<string, string | string[]> };
type VercelResponse = ServerResponse & {
  status(code: number): VercelResponse;
  send(body: string): VercelResponse;
  redirect(status: number, url: string): VercelResponse;
};

const SUPABASE_URL = process.env.VITE_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY!;
// Default keeps today's www host; a brand deploy sets VITE_BRAND_DOMAIN.
const BRAND_DOMAIN = (process.env.VITE_BRAND_DOMAIN || '').trim().replace(/\/+$/, '');
const SITE_URL = BRAND_DOMAIN ? `https://${BRAND_DOMAIN}` : 'https://www.rsv.pizza'; // brand-check-ignore-line
const BRAND_NAME = (process.env.VITE_BRAND_NAME || 'RSV.Pizza').trim(); // brand-check-ignore-line
const BRAND_TAGLINE = (process.env.VITE_BRAND_TAGLINE || 'Pizza Party Planning').trim();

// User agents for social media crawlers
const CRAWLER_USER_AGENTS = [
  'facebookexternalhit',
  'Facebot',
  'Twitterbot',
  'LinkedInBot',
  'Pinterest',
  'Slackbot',
  'TelegramBot',
  'WhatsApp',
  'Discordbot',
  'Googlebot',
  'bingbot',
];

function isCrawler(userAgent: string | undefined): boolean {
  if (!userAgent) return false;
  return CRAWLER_USER_AGENTS.some(crawler =>
    userAgent.toLowerCase().includes(crawler.toLowerCase())
  );
}

// Explicit allowlist: anon must never `select=*` from parties (password and other host-only
// columns are not granted to anon). Every column here must be in scripts/parties-anon-columns.json.
const OG_PARTY_COLUMNS = 'name,date,duration,description,address,event_image_url,custom_url,invite_code,event_series_id';

const API_URL = process.env.VITE_API_URL || 'https://backend-pizza-dao.vercel.app';

// White-label: a series-scoped deployment resolves its own series (id + OG/logo) from the public
// series list, cached briefly per function instance. Null when unscoped or unresolvable.
let seriesCache: { at: number; series: OgSeries | null } | null = null;
async function getBrandSeries(): Promise<OgSeries | null> {
  const slug = brandSeriesSlug(process.env);
  if (!slug) return null;
  if (seriesCache && Date.now() - seriesCache.at < 60_000) return seriesCache.series;
  let series: OgSeries | null = null;
  try {
    const r = await fetch(`${API_URL}/api/series`, { headers: { Accept: 'application/json' } });
    if (r.ok) {
      const body = await r.json();
      series = (body?.series || []).find((s: OgSeries) => s.slug === slug) ?? null;
    }
  } catch {
    series = null;
  }
  if (series) seriesCache = { at: Date.now(), series };
  return series;
}

/** What this request renders as: site origin, brand name/tagline, and the series scope. */
interface BrandCtx {
  siteUrl: string;
  name: string;
  tagline: string;
  /** Env-shaped scope for the _ogBrand helpers. */
  env: OgBrandEnv;
  series: OgSeries | null;
}

// Multi-brand mode (VITE_BRAND_MULTI=1): the brand comes from the request host (or the wl_brand
// cookie on *.vercel.app), via the backend's public /api/brand-config. VITE_BRAND_SERIES_SLUG and
// the VITE_BRAND_* env are ignored. Null = no/unknown brand (the caller answers 404).
const multiCache = new Map<string, { at: number; cfg: RuntimeBrandConfig | null }>();
async function getMultiBrandCtx(req: VercelRequest): Promise<BrandCtx | null> {
  const host = cleanHost(req.headers['x-forwarded-host']) || cleanHost(req.headers.host);
  const eff = effectiveBrand(host, req.headers.cookie);
  if (!eff) return null;
  const key = eff.kind === 'slug' ? `slug:${eff.slug}` : `host:${eff.host}`;
  let hit = multiCache.get(key);
  if (!hit || Date.now() - hit.at >= 60_000) {
    let cfg: RuntimeBrandConfig | null = hit?.cfg ?? null;
    let failed = false;
    try {
      const qs = eff.kind === 'slug' ? `slug=${encodeURIComponent(eff.slug)}` : `host=${encodeURIComponent(eff.host)}`;
      const r = await fetch(`${API_URL}/api/brand-config?${qs}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2500) });
      if (r.status === 404) cfg = null;
      else if (r.ok) {
        const body = (await r.json()) as RuntimeBrandConfig;
        if (body && typeof body.slug === 'string' && typeof body.seriesId === 'string') cfg = body;
        else failed = true;
      } else failed = true;
    } catch {
      failed = true; // keep the last good copy
    }
    // Never cache a miss caused by a backend error: only a real 404 or a good config is cached.
    if (failed && !cfg) return null;
    hit = { at: Date.now(), cfg };
    if (multiCache.size >= 200) multiCache.clear();
    multiCache.set(key, hit);
  }
  const cfg = hit.cfg;
  if (!cfg || !cfg.slug || !cfg.seriesId || !cfg.url) return null;
  return {
    siteUrl: cfg.url.replace(/\/+$/, ''),
    name: (cfg.name || '').trim() || BRAND_NAME,
    tagline: (cfg.tagline || '').trim() || BRAND_TAGLINE,
    env: { VITE_BRAND_SERIES_SLUG: cfg.slug },
    series: { id: cfg.seriesId, slug: cfg.slug, ogImageUrl: cfg.ogImageUrl, logoUrl: cfg.logoUrl },
  };
}

async function getPartyBySlug(slug: string) {
  // Try custom URL first
  let response = await fetch(
    `${SUPABASE_URL}/rest/v1/parties?custom_url=eq.${encodeURIComponent(slug)}&select=${OG_PARTY_COLUMNS}`,
    {
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      },
    }
  );

  if (response.ok) {
    const data = await response.json();
    if (data && data.length > 0) {
      return data[0];
    }
  }

  // Try invite_code
  response = await fetch(
    `${SUPABASE_URL}/rest/v1/parties?invite_code=eq.${encodeURIComponent(slug)}&select=${OG_PARTY_COLUMNS}`,
    {
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      },
    }
  );

  if (response.ok) {
    const data = await response.json();
    if (data && data.length > 0) {
      return data[0];
    }
  }

  // Alias fallback: check slug_aliases table
  const aliasResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/slug_aliases?old_slug=eq.${encodeURIComponent(slug)}&select=party_id`,
    {
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      },
    }
  );

  if (aliasResponse.ok) {
    const aliasData = await aliasResponse.json();
    if (aliasData && aliasData.length > 0) {
      const partyResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/parties?id=eq.${encodeURIComponent(aliasData[0].party_id)}&select=${OG_PARTY_COLUMNS}`,
        {
          headers: {
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          },
        }
      );

      if (partyResponse.ok) {
        const partyData = await partyResponse.json();
        if (partyData && partyData.length > 0) {
          return partyData[0];
        }
      }
    }
  }

  return null;
}

/**
 * Real slugs: custom_url / invite_code are all [A-Za-z0-9_-] (checked against prod,
 * 2026-11). Legacy slug_aliases (old city slugs) also contain unicode letters and the
 * odd parenthesis, e.g. "sãopaulo", "alicante(alacant)". None contain / \ : . or spaces.
 */
const SAFE_SLUG = /^[\p{L}\p{M}\p{N}_()-]+$/u;
function isSafeSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && SAFE_SLUG.test(slug);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const { slug } = req.query;
  const userAgent = req.headers['user-agent'];

  // If not a crawler, redirect to the SPA event page
  // The slug comes straight from the URL, so only redirect for slug-shaped values:
  // anything containing a slash, backslash, colon or dot would be an open redirect.
  if (!isCrawler(userAgent)) {
    if (!isSafeSlug(slug)) {
      return res.status(404).setHeader('Content-Type', 'text/plain').send('Not found');
    }
    return res.redirect(302, `/${slug}`);
  }

  // Multi mode: no resolvable brand means no page (never the default tags).
  let ctx: BrandCtx = { siteUrl: SITE_URL, name: BRAND_NAME, tagline: BRAND_TAGLINE, env: process.env, series: null };
  if (brandMultiOn()) {
    const multi = await getMultiBrandCtx(req);
    if (!multi) return res.status(404).setHeader('Content-Type', 'text/plain').send('Not found');
    ctx = multi;
  }
  const siteUrl = ctx.siteUrl;
  const brandName = ctx.name;

  try {
    const brandSeries = brandMultiOn() ? ctx.series : await getBrandSeries();
    const fallbackImage = ogFallbackImage(ctx.env, siteUrl, brandSeries);
    let party = await getPartyBySlug(slug as string);
    // White-label: a brand deployment only serves its own series' events; anything else looks
    // exactly like an unknown slug.
    if (party && !partyAllowedOnBrand(ctx.env, party, brandSeries)) party = null;

    if (!party) {
      return res.status(200).setHeader('Content-Type', 'text/html').send(generateHTML({
        title: `Event Not Found | ${brandName}`,
        description: 'This event could not be found.',
        image: fallbackImage,
        url: `${siteUrl}/${slug}`,
      }, brandName));
    }

    // Build meta tag content
    const title = party.name || 'Pizza Party';
    const hostName = party.host_name;

    // Format date if available
    let dateStr = '';
    if (party.date) {
      const eventDate = new Date(party.date);
      dateStr = eventDate.toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
    }

    // Build description
    let description = party.description ? stripMarkdown(party.description) : '';
    if (!description) {
      const parts = [];
      if (hostName) parts.push(`Join ${hostName} for ${title}`);
      else parts.push(`Join us for ${title}`);
      if (dateStr) parts.push(`on ${dateStr}`);
      if (party.address) parts.push(`at ${party.address}`);
      parts.push('RSVP now!');
      description = parts.join(' ');
    }
    if (description.length > 200) {
      description = description.substring(0, 197) + '...';
    }

    // Get image URL (ensure absolute)
    let imageUrl = party.event_image_url;
    if (imageUrl) {
      if (imageUrl.startsWith('/')) {
        imageUrl = `${siteUrl}${imageUrl}`;
      } else if (!imageUrl.startsWith('http')) {
        imageUrl = `${siteUrl}/${imageUrl}`;
      }
    } else {
      imageUrl = fallbackImage;
    }

    const pageUrl = party.custom_url
      ? `${siteUrl}/${party.custom_url}`
      : `${siteUrl}/${party.invite_code}`;

    return res.status(200).setHeader('Content-Type', 'text/html').send(generateHTML({
      title: `${title} | ${brandName}`,
      description,
      image: imageUrl,
      url: pageUrl,
      eventDate: party.date,
      eventLocation: party.address,
      eventDuration: party.duration,
    }, brandName));

  } catch (error) {
    console.error('Error fetching party for OG tags:', error);
    return res.status(200).setHeader('Content-Type', 'text/html').send(generateHTML({
      title: `${brandName} - ${ctx.tagline}`,
      description: 'Plan the perfect pizza order for your party guests.',
      image: ogFallbackImage(ctx.env, siteUrl, brandMultiOn() ? ctx.series : null),
      url: `${siteUrl}/${slug}`,
    }, brandName));
  }
}

interface MetaTagsOptions {
  title: string;
  description: string;
  image: string;
  url: string;
  eventDate?: string;
  eventLocation?: string;
  eventDuration?: number;
}

function generateHTML(options: MetaTagsOptions, siteName: string): string {
  const { title, description, image, url, eventDate, eventLocation, eventDuration } = options;

  let endTime = '';
  if (eventDate && eventDuration) {
    const start = new Date(eventDate);
    const end = new Date(start.getTime() + eventDuration * 3600000);
    endTime = end.toISOString();
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">

  <!-- Primary Meta Tags -->
  <title>${escapeHtml(title)}</title>
  <meta name="title" content="${escapeHtml(title)}">
  <meta name="description" content="${escapeHtml(description)}">

  <!-- Open Graph / Facebook -->
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:site_name" content="${escapeHtml(siteName)}">

  <!-- Twitter -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:url" content="${escapeHtml(url)}">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(image)}">

  ${eventDate ? `<!-- Event Meta -->
  <meta property="event:start_time" content="${new Date(eventDate).toISOString()}">
  ${endTime ? `<meta property="event:end_time" content="${endTime}">` : ''}
  ${eventLocation ? `<meta property="event:location" content="${escapeHtml(eventLocation)}">` : ''}` : ''}

  <!-- Redirect to actual page -->
  <meta http-equiv="refresh" content="0;url=${escapeHtml(url)}">
  <link rel="canonical" href="${escapeHtml(url)}">
</head>
<body>
  <p>Redirecting to <a href="${escapeHtml(url)}">${escapeHtml(title)}</a>...</p>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return text.replace(/[&<>"']/g, (m) => map[m]);
}

function stripMarkdown(text: string): string {
  return text
    // Remove markdown links [text](url) -> text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove bold **text** or __text__
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    // Remove italic *text* or _text_
    .replace(/(\*|_)(.*?)\1/g, '$2')
    // Remove inline code `text`
    .replace(/`([^`]+)`/g, '$1')
    // Remove headers
    .replace(/^#{1,6}\s+/gm, '')
    // Remove blockquotes
    .replace(/^>\s+/gm, '')
    // Remove horizontal rules
    .replace(/^[-*_]{3,}\s*$/gm, '')
    // Remove list markers
    .replace(/^[\s]*[-*+]\s+/gm, '')
    .replace(/^[\s]*\d+\.\s+/gm, '')
    // Clean up multiple spaces
    .replace(/\s+/g, ' ')
    .trim();
}
