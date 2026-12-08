import { describe, it, expect } from 'vitest';
import { BRAND } from '../../config/brand';
import { flyerEventUrl, flyerFileName } from './flyerQr';
import { POSTER_CONFIG } from './configs/posterConfig';
import { ROLLUP_CONFIG } from './configs/rollupConfig';
import { AVAX_POSTER_CONFIG } from './configs/avaxPosterConfig';
import { AVAX_ROLLUP_CONFIG } from './configs/avaxRollupConfig';
import { DOGE_POSTER_CONFIG } from './configs/dogePosterConfig';
import { DOGE_ROLLUP_CONFIG } from './configs/dogeRollupConfig';
import { TEAM1_POSTER_CONFIG } from './configs/team1PosterConfig';
import { TEAM1_ROLLUP_CONFIG } from './configs/team1RollupConfig';
import { SWC_POSTER_CONFIG } from './configs/swcPosterConfig';
import { SWC_ROLLUP_CONFIG } from './configs/swcRollupConfig';
import { STANDARD_POSTER_CONFIG } from './configs/standardPosterConfig';
import { STANDARD_ROLLUP_CONFIG } from './configs/standardRollupConfig';
import { buildStandardFlyerTemplate } from './configs/standardFlyer';

describe('flyerEventUrl', () => {
  it('prefers the custom URL slug on the brand domain', () => {
    expect(flyerEventUrl({ customUrl: 'paris', inviteCode: 'abc123' })).toBe(`${BRAND.url}/paris`);
  });
  it('falls back to the invite code', () => {
    expect(flyerEventUrl({ customUrl: null, inviteCode: 'abc123' })).toBe(`${BRAND.url}/abc123`);
  });
  it('returns null with no slug', () => {
    expect(flyerEventUrl({})).toBeNull();
    expect(flyerEventUrl({}, 'https://pizza.partner.example')).toBeNull();
  });
  it("uses the brand's own site when given, whatever site the flyer was made on", () => {
    expect(flyerEventUrl({ customUrl: 'nyc', inviteCode: 'abc123' }, 'https://pizza.partner.example/')).toBe('https://pizza.partner.example/nyc');
    expect(flyerEventUrl({ inviteCode: 'abc123' }, 'https://events.partner.com')).toBe('https://events.partner.com/abc123');
  });
  it('ignores a blank site origin', () => {
    expect(flyerEventUrl({ customUrl: 'paris' }, '  ')).toBe(`${BRAND.url}/paris`);
  });
});

describe('flyerFileName', () => {
  it('names brand flyers after the brand', () => {
    expect(flyerFileName('poster-standard', { inviteCode: '78083375' }, 'monad')).toBe('monad-poster-standard-78083375.png');
  });
  it('keeps the gpp- prefix for non-brand events', () => {
    expect(flyerFileName('poster', { inviteCode: 'abc' })).toBe('gpp-poster-abc.png');
    expect(flyerFileName('rollup', {}, null)).toBe('gpp-rollup-event.png');
  });
});

describe('flyer QR configs', () => {
  const configs = [POSTER_CONFIG, ROLLUP_CONFIG, AVAX_POSTER_CONFIG, AVAX_ROLLUP_CONFIG, DOGE_POSTER_CONFIG, DOGE_ROLLUP_CONFIG, TEAM1_POSTER_CONFIG, TEAM1_ROLLUP_CONFIG, SWC_POSTER_CONFIG, SWC_ROLLUP_CONFIG, STANDARD_POSTER_CONFIG, STANDARD_ROLLUP_CONFIG, ...Object.values(buildStandardFlyerTemplate({ id: 'qr-test', siteUrl: 'x' }))];

  it.each(configs.map((c) => [c.id, c] as const))('%s has an in-bounds, print-sized QR', (_id, c) => {
    const q = c.qr!;
    expect(q).toBeDefined();
    expect(q.x).toBeGreaterThanOrEqual(0);
    expect(q.y).toBeGreaterThanOrEqual(0);
    expect(q.x + q.size).toBeLessThanOrEqual(c.canvasWidth);
    expect(q.y + q.size).toBeLessThanOrEqual(c.canvasHeight);
    // Assume ~1080 canvas px across the printed width (poster 18in = 60px/in; rollup is wider, so larger in print).
    expect(q.size).toBeGreaterThanOrEqual(180);
  });

  it('doge QR stays clear of every doge-speak slot', () => {
    for (const c of [DOGE_POSTER_CONFIG, DOGE_ROLLUP_CONFIG]) {
      const q = c.qr!;
      for (const s of c.dogeSpeak!.slots) {
        const overlapX = s.x < q.x + q.size && s.x + s.maxWidth > q.x;
        const overlapY = s.y < q.y + q.size && s.y + s.fontSize * 1.4 > q.y;
        expect(overlapX && overlapY).toBe(false);
      }
    }
  });

  it('QR does not overlap the sponsor box', () => {
    for (const c of configs) {
      const q = c.qr!;
      const b = c.sponsorBox;
      const overlap = q.x < b.defaultX + b.width && q.x + q.size > b.defaultX && q.y < b.defaultY + b.height && q.y + q.size > b.defaultY;
      expect(overlap).toBe(false);
    }
  });
});

describe('standard flyer layout', () => {
  const built = buildStandardFlyerTemplate({ id: 'qr-test', siteUrl: 'x' });
  it.each([['poster', STANDARD_POSTER_CONFIG], ['rollup', STANDARD_ROLLUP_CONFIG], ['built poster', built.poster], ['built rollup', built.rollup]] as const)(
    '%s: QR, text and sponsors sit inside the info band',
    (_n, c) => {
      const band = (c.standard ?? (c === STANDARD_POSTER_CONFIG ? { band: { y: 960, height: 480 } } : { band: { y: 1800, height: 1140 } })).band;
      expect(c.qr!.y).toBeGreaterThanOrEqual(band.y);
      expect(c.qr!.y + c.qr!.size).toBeLessThanOrEqual(band.y + band.height);
      for (const f of c.textFields) expect(f.defaultY).toBeGreaterThanOrEqual(band.y);
      expect(c.sponsorBox.defaultY).toBeGreaterThanOrEqual(band.y);
      expect(c.sponsorBox.defaultY + c.sponsorBox.height).toBeLessThanOrEqual(band.y + band.height);
    },
  );
});
