import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';

const KEY = 'k'.repeat(40);
const m = vi.hoisted(() => ({
  prisma: { seriesSiteGate: { findUnique: vi.fn() } },
  gateStateFor: vi.fn(),
  reserve: vi.fn(),
}));
vi.mock('../config/database.js', () => ({ prisma: m.prisma }));
vi.mock('../lib/siteBrand.js', () => ({ gateStateFor: m.gateStateFor }));
vi.mock('../lib/seriesInviteLimit.js', () => ({ reserveKeyBucketTimed: m.reserve }));

import router from './siteGate.routes.js';

const app = express();
app.use(express.json());
app.use('/api/site-gate', router);

const auth = { Authorization: `Bearer ${KEY}` };
const PW = 'the-site-password';
let HASH: string;
const STATE = { seriesId: 's1', gated: true, v: 4 };

beforeEach(async () => {
  vi.clearAllMocks();
  process.env.SITE_GATE_KEY = KEY;
  HASH ??= await bcrypt.hash(PW, 4);
  m.gateStateFor.mockResolvedValue({ state: STATE, degraded: false });
  m.reserve.mockResolvedValue({ ok: true, retryAfterMs: null });
  m.prisma.seriesSiteGate.findUnique.mockResolvedValue({ passwordHash: HASH, version: 4 });
});
afterEach(() => { delete process.env.SITE_GATE_KEY; });

describe('bearer auth', () => {
  it('503 when SITE_GATE_KEY is unset or under 32 chars', async () => {
    delete process.env.SITE_GATE_KEY;
    expect((await request(app).get('/api/site-gate/state?slug=doge').set(auth)).status).toBe(503);
    process.env.SITE_GATE_KEY = 'short';
    expect((await request(app).get('/api/site-gate/state?slug=doge').set({ Authorization: 'Bearer short' })).status).toBe(503);
  });

  it('401 with a missing or wrong bearer, with no detail and no lookup', async () => {
    for (const r of [
      request(app).get('/api/site-gate/state?slug=doge'),
      request(app).get('/api/site-gate/state?slug=doge').set({ Authorization: 'Bearer nope' }),
      request(app).get('/api/site-gate/state?slug=doge').set({ Authorization: KEY }),
      request(app).post('/api/site-gate/verify').send({ slug: 'doge', password: PW }),
      request(app).post('/api/site-gate/verify').set({ Authorization: 'Bearer wrong' }).send({ slug: 'doge', password: PW }),
    ]) {
      const res = await r;
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'unauthorized' });
    }
    expect(m.gateStateFor).not.toHaveBeenCalled();
  });

  it('x-gate-client-ip is ignored without a valid bearer (no rate-limit bucket is touched)', async () => {
    await request(app).post('/api/site-gate/verify').set({ 'x-gate-client-ip': '1.2.3.4' }).send({ slug: 'doge', password: PW });
    expect(m.reserve).not.toHaveBeenCalled();
  });

  it('responses are no-store', async () => {
    const res = await request(app).get('/api/site-gate/state?slug=doge').set(auth);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('GET /state', () => {
  it('resolves by host (alias and pending hosts are gateStateFor\'s job) and by slug', async () => {
    const byHost = await request(app).get('/api/site-gate/state?host=Doge.Example.org').set(auth);
    expect(byHost.body).toEqual({ known: true, seriesId: 's1', gated: true, v: 4 });
    expect(m.gateStateFor).toHaveBeenLastCalledWith({ host: 'doge.example.org' });
    await request(app).get('/api/site-gate/state?slug=doge').set(auth);
    expect(m.gateStateFor).toHaveBeenLastCalledWith({ slug: 'doge' });
  });

  it('unknown host is known:false; degraded cache is 503; bad input is 400', async () => {
    m.gateStateFor.mockResolvedValue({ state: null, degraded: false });
    expect((await request(app).get('/api/site-gate/state?host=nope.example.org').set(auth)).body).toEqual({ known: false });
    m.gateStateFor.mockResolvedValue({ state: null, degraded: true });
    expect((await request(app).get('/api/site-gate/state?host=nope.example.org').set(auth)).status).toBe(503);
    expect((await request(app).get('/api/site-gate/state').set(auth)).status).toBe(400);
    expect((await request(app).get('/api/site-gate/state?host=a/b').set(auth)).status).toBe(400);
  });

  it('never returns hash-like fields', async () => {
    const res = await request(app).get('/api/site-gate/state?slug=doge').set(auth);
    expect(Object.keys(res.body).sort()).toEqual(['gated', 'known', 'seriesId', 'v']);
  });
});

describe('POST /verify', () => {
  const verify = (body: object, headers: Record<string, string> = {}) =>
    request(app).post('/api/site-gate/verify').set({ ...auth, ...headers }).send(body);

  it('ok with the right password: returns the fresh version from the row', async () => {
    m.prisma.seriesSiteGate.findUnique.mockResolvedValue({ passwordHash: HASH, version: 5 });
    const res = await verify({ host: 'doge.example.org', password: PW });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, seriesId: 's1', v: 5 });
  });

  it('wrong password is 200 {ok:false}; an ungated row, unknown host and missing row too', async () => {
    expect((await verify({ slug: 'doge', password: 'wrong-wrong' })).body).toEqual({ ok: false });
    m.prisma.seriesSiteGate.findUnique.mockResolvedValue({ passwordHash: null, version: 2 });
    expect((await verify({ slug: 'doge', password: PW })).body).toEqual({ ok: false });
    m.prisma.seriesSiteGate.findUnique.mockResolvedValue(null);
    expect((await verify({ slug: 'doge', password: PW })).body).toEqual({ ok: false });
    m.gateStateFor.mockResolvedValue({ state: null, degraded: false });
    expect((await verify({ slug: 'nope', password: PW })).body).toEqual({ ok: false });
  });

  it('400 on a missing, non-string or over-long password; 503 when degraded', async () => {
    expect((await verify({ slug: 'doge' })).status).toBe(400);
    expect((await verify({ slug: 'doge', password: 123 })).status).toBe(400);
    expect((await verify({ slug: 'doge', password: 'x'.repeat(201) })).status).toBe(400);
    expect((await verify({ password: PW })).status).toBe(400);
    m.gateStateFor.mockResolvedValue({ state: null, degraded: true });
    expect((await verify({ slug: 'doge', password: PW })).status).toBe(503);
  });

  it('rate limits per (series, client IP) and per series, and 429s with retryAfter', async () => {
    await verify({ slug: 'doge', password: PW }, { 'x-gate-client-ip': '203.0.113.9' });
    expect(m.reserve).toHaveBeenNthCalledWith(1, 'site_gate_ip', 's1:203.0.113.9', 10, 15 * 60 * 1000);
    expect(m.reserve).toHaveBeenNthCalledWith(2, 'site_gate_series', 's1', 300, 60 * 60 * 1000);

    m.prisma.seriesSiteGate.findUnique.mockClear();
    m.reserve.mockResolvedValueOnce({ ok: false, retryAfterMs: 61_500 });
    const ipLimited = await verify({ slug: 'doge', password: PW });
    expect(ipLimited.status).toBe(429);
    expect(ipLimited.body.retryAfter).toBe(62); // real remaining time, rounded up
    expect(m.prisma.seriesSiteGate.findUnique).not.toHaveBeenCalled(); // password not checked when limited

    m.reserve.mockResolvedValueOnce({ ok: true, retryAfterMs: null }).mockResolvedValueOnce({ ok: false, retryAfterMs: null });
    const seriesLimited = await verify({ slug: 'doge', password: PW });
    expect(seriesLimited.status).toBe(429);
    expect(seriesLimited.body.retryAfter).toBe(3600); // store gave no time: full window
  });

  it('fails closed (503) when the rate-limit store is down', async () => {
    m.reserve.mockRejectedValue(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await verify({ slug: 'doge', password: PW })).status).toBe(503);
    spy.mockRestore();
  });

  it('never logs the password or the hash', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    m.reserve.mockRejectedValueOnce(new Error('boom'));
    await verify({ slug: 'doge', password: PW });
    await verify({ slug: 'doge', password: PW });
    await verify({ slug: 'doge', password: 'wrong-wrong' });
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain(PW);
    expect(logged).not.toContain('wrong-wrong');
    expect(logged).not.toContain(HASH);
    spies.forEach((s) => s.mockRestore());
  });

  it('the response never carries hash-like fields', async () => {
    const res = await verify({ slug: 'doge', password: PW });
    expect(res.text).not.toContain('$2');
    expect(Object.keys(res.body).sort()).toEqual(['ok', 'seriesId', 'v']);
  });
});
