import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockPrisma = vi.hoisted(() => ({
  eventSeries: { findMany: vi.fn(), findUnique: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock('../config/database.js', () => ({ prisma: mockPrisma }));
import seriesRoutes from './series.routes.js';
import { errorHandler } from '../middleware/error.js';

const app = express();
app.use('/api/series', seriesRoutes);
app.use(errorHandler);

const ROW = {
  id: 's1', slug: 'monad', name: 'monad', displayName: 'Monad', isActive: true,
  themeClass: null, logoUrl: 'https://monad.example.org/brands/monad/logo.png', logoLightUrl: '/cdn/brand-assets/s1/logoLight/a.png',
  ogImageUrl: null, flyerTemplateKey: null, siteUrl: 'https://monad.example.org', brandName: 'Monad Pizza',
  createFlow: 'hackathon', nameTemplate: null, description: null, eventType: null, publicTags: ['t'],
  requireApproval: false, hideGuests: false, photosEnabled: true, photosPublic: true,
  eventDate: null, eventStartTime: null, eventEndTime: null,
  themeTokens: null, flyerArt: null,
};
const GOOD_TOKENS = {
  mode: 'light', bg: '#ffffff', surface: '#f4f4f4', text: '#111111', textMuted: '#444444',
  accent: '#6e54ff', onAccent: '#ffffff', border: '#dddddd', radius: 'soft', fontHeading: 'inter', fontBody: 'inter',
};

const EXPECTED_KEYS = [
  'id', 'slug', 'name', 'displayName', 'isActive', 'themeClass', 'logoUrl', 'logoLightUrl', 'ogImageUrl',
  'flyerTemplateKey', 'themeTokens', 'flyerArt', 'siteUrl', 'brandName', 'createFlow', 'nameTemplate',
  'description', 'eventType', 'publicTags', 'requireApproval', 'hideGuests', 'photosEnabled', 'photosPublic',
  'eventDate', 'eventStartTime', 'eventEndTime',
].sort();

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.eventSeries.findMany.mockResolvedValue([ROW]);
  mockPrisma.eventSeries.findUnique.mockResolvedValue(ROW);
});

describe('public series fields', () => {
  it('exposes exactly the approved key list and never leaks private columns', async () => {
    mockPrisma.eventSeries.findMany.mockResolvedValue([{
      ...ROW, internalTags: ['i'], fundingWalletAddress: '0xSECRET', pendingDomainToken: 'tok', contactEmail: 'a@b.c',
      flyerArt: { poster: '/cdn/brand-assets/s1/flyerPoster/a.png', bespokeKey: 'team1' },
    }]);
    const res = await request(app).get('/api/series');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.series[0]).sort()).toEqual(EXPECTED_KEYS);
    expect(JSON.stringify(res.body)).not.toMatch(/internalTags|SECRET|pendingDomainToken|contactEmail|bespokeKey/);
  });

  it('selects the new columns and never internalTags', async () => {
    await request(app).get('/api/series');
    const sel = mockPrisma.eventSeries.findMany.mock.calls[0][0].select;
    expect(sel).toMatchObject({ themeTokens: true, flyerArt: true, logoLightUrl: true });
    expect(sel).not.toHaveProperty('internalTags');
  });

  it('passes valid tokens through and turns invalid tokens into null', async () => {
    mockPrisma.eventSeries.findMany.mockResolvedValue([
      { ...ROW, themeTokens: GOOD_TOKENS },
      { ...ROW, id: 's2', themeTokens: { mode: 'neon', bg: 'red' } },
    ]);
    const res = await request(app).get('/api/series');
    expect(res.body.series[0].themeTokens).toMatchObject({ mode: 'light', accent: '#6e54ff' });
    expect(res.body.series[1].themeTokens).toBeNull();
  });

  it('sanitizes flyerArt: drops unknown keys, bespokeKey and bad URLs', async () => {
    mockPrisma.eventSeries.findMany.mockResolvedValue([
      { ...ROW, flyerArt: { poster: '/cdn/brand-assets/s1/flyerPoster/a.png', rollup: 'javascript:alert(1)', evil: 'x', bespokeKey: 'team1' } },
      { ...ROW, id: 's2', flyerArt: { poster: 'http://evil/x.png', bespokeKey: 'doge' } },
      { ...ROW, id: 's3', flyerArt: null },
    ]);
    const res = await request(app).get('/api/series');
    expect(res.body.series[0].flyerArt).toEqual({ poster: '/cdn/brand-assets/s1/flyerPoster/a.png' });
    expect(res.body.series[1].flyerArt).toBeNull();
    expect(res.body.series[2].flyerArt).toBeNull();
  });

  it('serves logoLightUrl, and the single-series route has the same shape', async () => {
    const res = await request(app).get('/api/series/monad');
    expect(res.body.series.logoLightUrl).toBe('/cdn/brand-assets/s1/logoLight/a.png');
    expect(Object.keys(res.body.series).sort()).toEqual(EXPECTED_KEYS);
  });
});
