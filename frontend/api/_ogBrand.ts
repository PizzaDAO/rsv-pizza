/**
 * White-label helpers for the OG endpoint (api/event/[slug].ts). The leading underscore keeps
 * Vercel from deploying this file as its own function. Pure: series data is passed in.
 *
 * `series` is the brand's series on the shared brands project (resolved from the request host),
 * or null on the default site, which is unscoped.
 */

export interface OgSeries {
  id: string;
  slug: string;
  ogImageUrl?: string | null;
  logoUrl?: string | null;
}

/**
 * Whether a party may be served for this brand. The default site (no series) serves everything. A
 * brand site serves only parties in its own series.
 */
export function partyAllowedOnBrand(
  party: { event_series_id?: string | null },
  series: OgSeries | null,
): boolean {
  if (!series) return true;
  return !!party.event_series_id && party.event_series_id === series.id;
}

/**
 * Image used when an event has none (and for the "not found" page). The default site keeps
 * /logo.png. A brand uses its series' OG image, then its logo, before falling back to /logo.png.
 */
export function ogFallbackImage(siteUrl: string, series: OgSeries | null): string {
  if (!series) return `${siteUrl}/logo.png`;
  const pick = (series.ogImageUrl || '').trim() || (series.logoUrl || '').trim() || '/logo.png';
  if (/^https?:\/\//i.test(pick)) return pick;
  return `${siteUrl}${pick.startsWith('/') ? '' : '/'}${pick}`;
}
