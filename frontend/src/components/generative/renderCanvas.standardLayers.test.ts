import { describe, it, expect } from 'vitest';
import { drawStandardLayers } from './renderCanvas';
import type { StandardLayers } from './types';

function fakeCtx() {
  const calls: unknown[][] = [];
  const ctx: any = {
    fillStyle: '',
    fillRect: (...a: unknown[]) => { calls.push(['fillRect', ctx.fillStyle, ...a]); },
    drawImage: (...a: unknown[]) => { calls.push(['drawImage', ...a]); },
  };
  return { ctx, calls };
}

const STD: StandardLayers = {
  pageColor: '#101010',
  band: { y: 960, height: 480, color: '#202020' },
  logo: { src: '/brands/x/logo.png', x: 140, y: 200, w: 800, h: 560 },
};
const SIZE = { w: 1080, h: 1440 };

describe('drawStandardLayers', () => {
  it('is a no-op when the config has no standard layers (bespoke templates)', () => {
    const { ctx, calls } = fakeCtx();
    drawStandardLayers(ctx, undefined, 1, null, 'before', SIZE);
    drawStandardLayers(ctx, undefined, 1, { width: 10, height: 10 }, 'after', SIZE);
    expect(calls).toEqual([]);
  });

  it('paints the page colour before the art', () => {
    const { ctx, calls } = fakeCtx();
    drawStandardLayers(ctx, STD, 1, null, 'before', SIZE);
    expect(calls).toEqual([['fillRect', '#101010', 0, 0, 1080, 1440]]);
  });

  it('paints the band at scale s, and skips a null logo', () => {
    const { ctx, calls } = fakeCtx();
    drawStandardLayers(ctx, STD, 2, null, 'after', { w: 2160, h: 2880 });
    expect(calls).toEqual([['fillRect', '#202020', 0, 1920, 2160, 960]]);
  });

  it('draws the logo contain-fit and centred in its box', () => {
    const { ctx, calls } = fakeCtx();
    // 1600x560 logo into an 800x560 box: width limits, scale 0.5 => 800x280, centred vertically.
    drawStandardLayers(ctx, STD, 1, { width: 1600, height: 560 }, 'after', SIZE);
    const draw = calls.find((c) => c[0] === 'drawImage')!;
    expect(draw.slice(2)).toEqual([140, 200 + 280 - 140, 800, 280]);
  });

  it('scales the logo placement with the render scale', () => {
    const { ctx, calls } = fakeCtx();
    drawStandardLayers(ctx, STD, 2, { width: 800, height: 560 }, 'after', { w: 2160, h: 2880 });
    const draw = calls.find((c) => c[0] === 'drawImage')!;
    expect(draw.slice(2)).toEqual([280, 400, 1600, 1120]);
  });

  it('draws no logo when the config has none (art uploaded)', () => {
    const { ctx, calls } = fakeCtx();
    drawStandardLayers(ctx, { ...STD, logo: undefined }, 1, { width: 10, height: 10 }, 'after', SIZE);
    expect(calls.filter((c) => c[0] === 'drawImage')).toEqual([]);
  });
});
