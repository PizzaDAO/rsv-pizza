/** PATCH/GET /api/admin/series: write-only `sitePassword` (series_site_gates). wl-multi-domain PR 17a. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';

const m = vi.hoisted(() => ({
  prisma: {
    eventSeries: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    seriesSiteGate: { findUnique: vi.fn(), upsert: vi.fn() },
    seriesAudit: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  invalidate: vi.fn(),
}));
vi.mock('../config/database.js', () => ({ prisma: m.prisma }));
vi.mock('../lib/siteBrand.js', () => ({ invalidateSiteBrandCache: m.invalidate }));
vi.mock('../services/partyStatusEmailNotify.js', () => ({ emailHostOfStatusChange: vi.fn() }));
vi.mock('../helpers/statusAudit.js', () => ({ writeStatusAudit: vi.fn() }));
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req: any, _res: any, next: any) => { req.userId = 'u1'; req.userEmail = 'boss@example.com'; next(); },
  isSuperAdmin: async () => true,
  AuthRequest: {},
}));

import router from './admin-series.routes.js';
import { errorHandler } from '../middleware/error.js';

const app = express();
app.use(express.json());
app.use('/api/admin/series', router);
app.use(errorHandler);

const SID = '11111111-1111-4111-8111-111111111111';
const BEFORE = {
  id: SID, slug: 'acme', name: 'Acme', displayName: 'Acme', isActive: true, siteUrl: 'https://acme.example.org',
  siteAliases: [], brandName: 'Acme Pizza', configVersion: 1,
};
const patch = (body: unknown) => request(app).patch(`/api/admin/series/${SID}`).send(body as object);
const PASSWORD = 'correct horse battery';
const gateAudit = () =>
  m.prisma.seriesAudit.create.mock.calls.map((c: any) => c[0].data).find((d: any) => d.action === 'gate.update');

beforeEach(() => {
  vi.clearAllMocks();
  m.prisma.$transaction.mockImplementation(async (fn: any) => fn(m.prisma));
  m.prisma.eventSeries.findUnique.mockResolvedValue({ ...BEFORE });
  m.prisma.eventSeries.update.mockImplementation(async ({ data }: any) => ({ ...BEFORE, ...data, configVersion: 2 }));
  m.prisma.seriesSiteGate.findUnique.mockResolvedValue(null);
});

describe('PATCH sitePassword', () => {
  it('stores a bcrypt hash, bumps the version on update, audits without the secret, busts the cache', async () => {
    m.prisma.seriesSiteGate.findUnique.mockResolvedValue({ passwordHash: 'old-hash' });
    const res = await patch({ sitePassword: PASSWORD });
    expect(res.status).toBe(200);
    const up = m.prisma.seriesSiteGate.upsert.mock.calls[0][0];
    expect(up.where).toEqual({ seriesId: SID });
    expect(up.update.version).toEqual({ increment: 1 });
    expect(up.update.updatedBy).toBe('boss@example.com');
    expect(await bcrypt.compare(PASSWORD, up.update.passwordHash)).toBe(true);
    expect(await bcrypt.compare(PASSWORD, up.create.passwordHash)).toBe(true);

    expect(gateAudit()).toMatchObject({
      seriesId: SID, actorKind: 'super_admin', actorEmail: 'boss@example.com', changes: { gated: { old: true, new: true } },
    });
    const everything = JSON.stringify([m.prisma.seriesAudit.create.mock.calls, res.body]);
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain('$2');
    expect(m.invalidate).toHaveBeenCalled();
  });

  it('a first-time password records gated old=false new=true', async () => {
    await patch({ sitePassword: PASSWORD });
    expect(gateAudit().changes).toEqual({ gated: { old: false, new: true } });
  });

  it('null clears the gate, keeps the row (hash NULL, version + 1), and audits true -> false', async () => {
    m.prisma.seriesSiteGate.findUnique.mockResolvedValue({ passwordHash: 'old-hash' });
    const res = await patch({ sitePassword: null });
    expect(res.status).toBe(200);
    const up = m.prisma.seriesSiteGate.upsert.mock.calls[0][0];
    expect(up.update).toMatchObject({ passwordHash: null, version: { increment: 1 } });
    expect(gateAudit().changes).toEqual({ gated: { old: true, new: false } });
    expect(m.invalidate).toHaveBeenCalled();
  });

  it('clearing a gate that was never set is a no-op (no row, no gate audit)', async () => {
    const res = await patch({ sitePassword: null });
    expect(res.status).toBe(200);
    expect(m.prisma.seriesSiteGate.upsert).not.toHaveBeenCalled();
    expect(gateAudit()).toBeUndefined();
  });

  it.each([['short', 'abcdefg'], ['empty', ''], ['too long', 'x'.repeat(201)], ['number', 12345678], ['object', {}]])(
    'rejects %s with a 400 and no write', async (_n, value) => {
      const res = await patch({ sitePassword: value });
      expect(res.status).toBe(400);
      expect(m.prisma.eventSeries.update).not.toHaveBeenCalled();
      expect(m.prisma.seriesSiteGate.upsert).not.toHaveBeenCalled();
    });

  it('accepts exactly 8 and exactly 200 characters', async () => {
    expect((await patch({ sitePassword: 'abcdefgh' })).status).toBe(200);
    expect((await patch({ sitePassword: 'x'.repeat(200) })).status).toBe(200);
  });

  it('a password-only PATCH does not bump configVersion or write a settings.update audit row', async () => {
    const res = await patch({ sitePassword: PASSWORD });
    expect(res.status).toBe(200);
    expect(m.prisma.eventSeries.update).not.toHaveBeenCalled();
    const actions = m.prisma.seriesAudit.create.mock.calls.map((c: any) => c[0].data.action);
    expect(actions).toEqual(['gate.update']);
    expect(res.body.series.configVersion).toBe(1);
  });

  it('a password plus a settings change still bumps configVersion and audits both', async () => {
    await patch({ sitePassword: PASSWORD, brandName: 'Other' });
    expect(m.prisma.eventSeries.update.mock.calls[0][0].data.configVersion).toEqual({ increment: 1 });
    const actions = m.prisma.seriesAudit.create.mock.calls.map((c: any) => c[0].data.action).sort();
    expect(actions).toEqual(['gate.update', 'settings.update']);
  });

  it('a PATCH without sitePassword never touches the gate', async () => {
    await patch({ brandName: 'Other' });
    expect(m.prisma.seriesSiteGate.upsert).not.toHaveBeenCalled();
    expect(m.invalidate).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/series', () => {
  it('returns sitePasswordSet as a boolean and never the hash or the relation', async () => {
    m.prisma.eventSeries.findMany.mockResolvedValue([
      { ...BEFORE, siteGate: { passwordHash: '$2a$10$secrethashsecrethashsecrethashsecrethashsecrethashsecre' } },
      { ...BEFORE, id: 'b', siteGate: { passwordHash: null } },
      { ...BEFORE, id: 'c', siteGate: null },
    ]);
    const res = await request(app).get('/api/admin/series');
    expect(res.status).toBe(200);
    expect(res.body.series.map((s: any) => s.sitePasswordSet)).toEqual([true, false, false]);
    expect(res.text).not.toContain('$2a$');
    expect(res.text).not.toContain('siteGate');
    expect(res.text).not.toContain('passwordHash');
  });
});
