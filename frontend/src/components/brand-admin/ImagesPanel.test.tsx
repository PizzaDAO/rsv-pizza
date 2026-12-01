import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const guide = vi.hoisted(() => ({ downloadStandardFlyerGuide: vi.fn(async () => undefined) }));
vi.mock('../generative/flyerGuide', async (orig) => ({ ...(await orig<typeof import('../generative/flyerGuide')>()), ...guide }));
vi.mock('../../lib/seriesApi', async (orig) => ({ ...(await orig<typeof import('../../lib/seriesApi')>()), uploadBrandAsset: vi.fn(), removeBrandAsset: vi.fn() }));

import { ImagesPanel } from './ImagesPanel';

const SID = '11111111-1111-4111-8111-111111111111';
const ASSETS = { logo: null, logoLight: null, favicon: null, og: null, flyerPoster: null, flyerRollup: null };
const TOKENS = { mode: 'light', bg: '#ffffff', surface: '#f4f4f5', text: '#111111', textMuted: '#52525b', accent: '#6e54ff', onAccent: '#ffffff', border: '#d4d4d8', radius: 'soft', fontHeading: 'inter', fontBody: 'inter' };

describe('ImagesPanel Flyers section', () => {
  it('bespoke key shows the bespoke status line and no thumb', () => {
    render(<ImagesPanel seriesId={SID} assets={ASSETS} onChanged={() => {}} themeTokens={TOKENS} siteUrl="https://x.example" flyerTemplateKey="team1" />);
    expect(screen.getByTestId('flyer-mode-bespoke').textContent).toMatch(/custom design made for you/);
    expect(screen.queryByTestId('standard-flyer-thumb')).toBeNull();
    expect(screen.queryByTestId('flyer-mode-standard')).toBeNull();
  });

  it('a branded series with no key shows the standard line, the thumb and both guide buttons', () => {
    render(<ImagesPanel seriesId={SID} assets={ASSETS} onChanged={() => {}} themeTokens={TOKENS} siteUrl="https://x.example" flyerTemplateKey={null} />);
    expect(screen.getByTestId('flyer-mode-standard').textContent).toMatch(/standard template with your art and colours/);
    expect(screen.getByTestId('standard-flyer-thumb')).toBeTruthy();
    expect(screen.getAllByText('Download layout guide')).toHaveLength(2);
    expect(screen.getByText(/bottom third is covered/)).toBeTruthy();
  });

  it('the guide buttons download the matching format', () => {
    guide.downloadStandardFlyerGuide.mockClear();
    render(<ImagesPanel seriesId={SID} assets={ASSETS} onChanged={() => {}} themeTokens={TOKENS} siteUrl="https://x.example" flyerTemplateKey={null} />);
    const [posterBtn, rollupBtn] = screen.getAllByText('Download layout guide');
    fireEvent.click(posterBtn);
    fireEvent.click(rollupBtn);
    expect(guide.downloadStandardFlyerGuide.mock.calls.map((c: unknown[]) => c[0])).toEqual(['poster', 'rollup']);
  });

  it('keeps the existing flyer upload cards', () => {
    render(<ImagesPanel seriesId={SID} assets={ASSETS} onChanged={() => {}} themeTokens={TOKENS} siteUrl="https://x.example" flyerTemplateKey={null} />);
    expect(screen.getByTestId('image-slot-flyerPoster')).toBeTruthy();
    expect(screen.getByTestId('image-slot-flyerRollup')).toBeTruthy();
  });
});
