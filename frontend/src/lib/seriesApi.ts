// White-label event-series API client, extracted from lib/api.ts (first slice of
// decomposing that ~8k-line file). Re-exported from ./api so existing
// `import { ... } from '../lib/api'` call sites are unchanged. apiRequest is
// imported from ./api (hoisted; called at runtime, so the cycle resolves).
import { apiRequest } from './api';

// ---- White-label event series (admin) ----
export interface EventSeries {
  id: string;
  slug: string;
  name: string;
  displayName: string;
  isActive: boolean;
  themeClass: string | null;
  logoUrl: string | null;
  ogImageUrl: string | null;
  flyerTemplateKey: string | null;
  siteUrl: string | null;
  brandName: string | null;
  createFlow: string | null;
  nameTemplate: string | null;
  description: string | null;
  eventType: string | null;
  publicTags: string[];
  internalTags: string[];
  requireApproval: boolean;
  hideGuests: boolean;
  photosEnabled: boolean;
  photosPublic: boolean;
  eventDate: string | null;
  eventStartTime: string | null;
  eventEndTime: string | null;
  fundingWalletAddress: string | null;
  // Custom domain + sender (super-admin API only). `emailDomainVerifiedAt` is server-written.
  siteAliases?: string[];
  emailFromAddress?: string | null;
  emailFromName?: string | null;
  emailReplyTo?: string | null;
  emailDomain?: string | null;
  emailDomainVerifiedAt?: string | null;
  /** Whether a site gate password is set (admin list only; the hash never leaves the backend). */
  sitePasswordSet?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SeriesChecklistDefault {
  id: string;
  name: string;
  dueDate: string | null;
  isAuto: boolean;
  autoRule: string | null;
  linkTab: string | null;
  sortOrder: number;
  seriesId: string | null;
}

export type SeriesInput = Partial<Omit<EventSeries, 'id' | 'createdAt' | 'updatedAt' | 'emailDomainVerifiedAt' | 'sitePasswordSet'>> & {
  slug?: string;
  name?: string;
  /** Write-only site gate password: 8-200 chars sets it, null removes it, omitted leaves it unchanged. */
  sitePassword?: string | null;
};

export async function fetchEventSeriesList(): Promise<{ series: EventSeries[] }> {
  return apiRequest<{ series: EventSeries[] }>('/api/admin/series');
}

export async function createEventSeries(data: SeriesInput): Promise<{ series: EventSeries }> {
  return apiRequest<{ series: EventSeries }>('/api/admin/series', { method: 'POST', body: data });
}

export async function updateEventSeries(id: string, data: SeriesInput): Promise<{ series: EventSeries }> {
  return apiRequest<{ series: EventSeries }>(`/api/admin/series/${id}`, { method: 'PATCH', body: data });
}

export async function fetchSeriesChecklist(seriesId: string): Promise<{ items: SeriesChecklistDefault[] }> {
  return apiRequest<{ items: SeriesChecklistDefault[] }>(`/api/admin/series/${seriesId}/checklist`);
}

export async function addSeriesChecklistDefault(
  seriesId: string,
  data: { name: string; dueDate?: string | null; linkTab?: string | null; isAuto?: boolean; autoRule?: string | null; sortOrder?: number },
): Promise<{ item: SeriesChecklistDefault }> {
  return apiRequest<{ item: SeriesChecklistDefault }>(`/api/admin/series/${seriesId}/checklist`, { method: 'POST', body: data });
}

export async function updateSeriesChecklistDefault(
  seriesId: string,
  defaultId: string,
  data: { name?: string; dueDate?: string | null; linkTab?: string | null; isAuto?: boolean; autoRule?: string | null; sortOrder?: number },
): Promise<{ item: SeriesChecklistDefault }> {
  return apiRequest<{ item: SeriesChecklistDefault }>(`/api/admin/series/${seriesId}/checklist/${defaultId}`, { method: 'PATCH', body: data });
}

export async function deleteSeriesChecklistDefault(seriesId: string, defaultId: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(`/api/admin/series/${seriesId}/checklist/${defaultId}`, { method: 'DELETE' });
}

// ---- Public series (landing page) ----
export interface PublicSeries {
  slug: string;
  name: string;
  displayName: string;
  isActive: boolean;
  themeClass: string | null;
  logoUrl: string | null;
  ogImageUrl: string | null;
  description: string | null;
  eventType: string | null;
  publicTags: string[];
  requireApproval: boolean;
  hideGuests: boolean;
  photosEnabled: boolean;
  photosPublic: boolean;
  eventDate: string | null;
  eventStartTime: string | null;
  eventEndTime: string | null;
  // Streamlined create flow (wl-create-backend). Optional: absent on older backends,
  // which means the generic create form.
  /** Create-flow preset key: 'global_day' | 'meetup' | 'hackathon', or null (generic flow). */
  createFlow?: string | null;
  /** Optional event-name template override ({city} {brand} {series}); null = preset default. */
  nameTemplate?: string | null;
  brandName?: string | null;
}

export interface PublicSeriesEvent {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  region: string | null;
  date: string | null;
  latitude: number | null;
  longitude: number | null;
  eventImageUrl: string | null;
  slug: string;
  community: boolean;
  /** blackolive-70521: host-chosen public tags (curated keys). */
  labels?: string[];
  // Branded series only (absent for GPP).
  venueName?: string | null;
  address?: string | null;
  guestCount?: number | null;
}

export interface PublicSeriesWithId extends PublicSeries {
  id: string;
  flyerTemplateKey: string | null;
  siteUrl: string | null;
  brandName: string | null;
  // Standard flyer inputs (self-serve PR 15). Optional: absent on older backends.
  themeTokens?: unknown;
  flyerArt?: { poster?: string; rollup?: string } | null;
  logoLightUrl?: string | null;
}

export async function fetchPublicSeriesList(): Promise<{ series: PublicSeriesWithId[] }> {
  return apiRequest<{ series: PublicSeriesWithId[] }>(`/api/series`, { requireAuth: false });
}

export async function fetchPublicSeries(slug: string): Promise<{ series: PublicSeries }> {
  return apiRequest<{ series: PublicSeries }>(`/api/series/${encodeURIComponent(slug)}`, { requireAuth: false });
}

export async function fetchPublicSeriesEvents(slug: string): Promise<{ events: PublicSeriesEvent[] }> {
  return apiRequest<{ events: PublicSeriesEvent[] }>(`/api/series/${encodeURIComponent(slug)}/events`, { requireAuth: false });
}


// ---- Brand event approval (super-admin) ----
export interface SeriesPendingEvent {
  id: string;
  name: string;
  customUrl: string | null;
  inviteCode: string;
  city: string | null;
  country: string | null;
  date: string | null;
  venueName: string | null;
  address: string | null;
  underbossStatus: string;
  createdAt: string;
  user: { email: string | null; name: string | null } | null;
}

export async function fetchSeriesEventsByStatus(seriesId: string, status = 'pending'): Promise<{ events: SeriesPendingEvent[] }> {
  return apiRequest<{ events: SeriesPendingEvent[] }>(`/api/admin/series/${seriesId}/events?status=${encodeURIComponent(status)}`);
}

export async function setSeriesEventStatus(
  seriesId: string,
  partyId: string,
  status: 'approved' | 'rejected' | 'hidden',
): Promise<{ party: { id: string; underbossStatus: string } }> {
  return apiRequest<{ party: { id: string; underbossStatus: string } }>(
    `/api/admin/series/${seriesId}/events/${partyId}/status`,
    { method: 'PATCH', body: { status } },
  );
}

// ---- Brand admins (super-admin manages; invitee accepts) ----
export interface SeriesAdminMember {
  id: string;
  seriesId: string;
  email: string;
  role: 'owner' | 'editor';
  status: 'invited' | 'active' | 'revoked';
  alertsEnabled: boolean;
  inviteExpiresAt: string | null;
  invitedBy: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

type AdminMemberResult = { admin: SeriesAdminMember; emailSent: boolean };

export async function fetchSeriesAdmins(seriesId: string): Promise<{ admins: SeriesAdminMember[] }> {
  return apiRequest<{ admins: SeriesAdminMember[] }>(`/api/admin/series/${seriesId}/admins`);
}

export async function inviteSeriesAdmin(seriesId: string, email: string): Promise<AdminMemberResult> {
  return apiRequest<AdminMemberResult>(`/api/admin/series/${seriesId}/admins`, { method: 'POST', body: { email, role: 'editor' } });
}

export async function resendSeriesAdminInvite(seriesId: string, adminId: string): Promise<AdminMemberResult> {
  return apiRequest<AdminMemberResult>(`/api/admin/series/${seriesId}/admins/${adminId}/resend`, { method: 'POST' });
}

export async function revokeSeriesAdmin(seriesId: string, adminId: string): Promise<{ admin: SeriesAdminMember }> {
  return apiRequest<{ admin: SeriesAdminMember }>(`/api/admin/series/${seriesId}/admins/${adminId}`, { method: 'PATCH', body: { status: 'revoked' } });
}

export async function setSeriesAdminAlerts(seriesId: string, adminId: string, alertsEnabled: boolean): Promise<{ admin: SeriesAdminMember }> {
  return apiRequest<{ admin: SeriesAdminMember }>(`/api/admin/series/${seriesId}/admins/${adminId}`, { method: 'PATCH', body: { alertsEnabled } });
}

export async function acceptBrandAdminInvite(token: string): Promise<{ success: boolean; seriesId: string }> {
  return apiRequest<{ success: boolean; seriesId: string }>('/api/brand-admin/accept', { method: 'POST', body: { token } });
}

// ---- Brand images (PR 13): signed upload to the private tmp bucket, then the server re-encodes ----
export type BrandAssetSlot = 'logo' | 'logoLight' | 'favicon' | 'og' | 'flyerPoster' | 'flyerRollup';
export const BRAND_UPLOADS_BUCKET = 'brand-uploads';

export interface BrandAssetResult {
  slot: BrandAssetSlot;
  /** Same-origin /cdn/brand-assets/... URL, or null after a remove. */
  url: string | null;
  changed: boolean;
  width?: number;
  height?: number;
}

export type BrandUploadStage = 'preparing' | 'uploading' | 'processing';

/** `onStage` reports coarse progress (the storage client exposes no byte events). */
export async function uploadBrandAsset(
  seriesId: string,
  slot: BrandAssetSlot,
  file: File,
  onStage?: (stage: BrandUploadStage) => void,
): Promise<BrandAssetResult> {
  onStage?.('preparing');
  const { supabase } = await import('./supabase');
  const target = await apiRequest<{ path: string; token: string }>(`/api/brand-admin/${seriesId}/assets/upload-url`, {
    method: 'POST',
    body: { slot, mimeType: file.type, fileSize: file.size },
  });
  onStage?.('uploading');
  const up = await supabase.storage.from(BRAND_UPLOADS_BUCKET).uploadToSignedUrl(target.path, target.token, file, { contentType: file.type });
  if (up.error) {
    // Keep the storage status so the caller can map 413 / 415 / 429 / 503 to a clear message.
    const e = up.error as { message?: string; statusCode?: string | number; status?: number };
    const status = Number(e.statusCode ?? e.status);
    const err = new Error('The upload failed. Please try again.') as Error & { code?: string; status?: number };
    if (Number.isFinite(status) && status > 0) {
      err.status = status;
      if (status === 413) err.code = 'FILE_TOO_BIG';
      else if (status === 415) err.code = 'BAD_FILE_TYPE';
      else if (status === 429) err.code = 'RATE_LIMITED';
      else if (status === 503) err.code = 'UNAVAILABLE';
    }
    throw err;
  }
  onStage?.('processing');
  return apiRequest<BrandAssetResult>(`/api/brand-admin/${seriesId}/assets/attach`, { method: 'POST', body: { slot, path: target.path } });
}

export async function removeBrandAsset(seriesId: string, slot: BrandAssetSlot): Promise<BrandAssetResult> {
  return apiRequest<BrandAssetResult>(`/api/brand-admin/${seriesId}/assets/${slot}`, { method: 'DELETE' });
}
