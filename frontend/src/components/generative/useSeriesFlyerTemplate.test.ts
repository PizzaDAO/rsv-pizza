import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ fetchPublicSeriesList: vi.fn() }));
vi.mock('../../lib/api', () => ({ fetchPublicSeriesList: api.fetchPublicSeriesList }));

import { useSeriesFlyerTemplateState, useSeriesFlyerTemplate, resetSeriesFlyerCache } from './useSeriesFlyerTemplate';
import { DOGE_POSTER_CONFIG } from './configs/dogePosterConfig';

const SERIES = [
  { id: 'doge-id', flyerTemplateKey: 'doge', siteUrl: 'https://doge.example' },
  { id: 'monad-id', flyerTemplateKey: null, siteUrl: 'https://monad.example', themeTokens: null, flyerArt: null, logoUrl: '/brands/monad/logo.png' },
  { id: 'gpp-id', flyerTemplateKey: null, siteUrl: null },
];

beforeEach(() => {
  resetSeriesFlyerCache();
  api.fetchPublicSeriesList.mockReset();
  api.fetchPublicSeriesList.mockResolvedValue({ series: SERIES });
});

describe('useSeriesFlyerTemplateState', () => {
  it('a doge series resolves to the exact bespoke config', async () => {
    const { result } = renderHook(() => useSeriesFlyerTemplateState('doge-id'));
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.template!.poster).toBe(DOGE_POSTER_CONFIG);
  });

  it('a branded series with no key resolves to the standard template', async () => {
    const { result } = renderHook(() => useSeriesFlyerTemplateState('monad-id'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.template!.poster.id).toBe('poster-standard');
    expect(result.current.template!.poster.standard!.logo!.src).toBe('/brands/monad/logo.png');
  });

  it('a GPP series (no siteUrl) resolves to null', async () => {
    const { result } = renderHook(() => useSeriesFlyerTemplateState('gpp-id'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.template).toBeNull();
  });

  it('a party without a series is ready immediately with no template', () => {
    const { result } = renderHook(() => useSeriesFlyerTemplateState(null));
    expect(result.current).toEqual({ template: null, ready: true });
  });

  it('is ready on the first render once the series are cached (no spinner flash)', async () => {
    const first = renderHook(() => useSeriesFlyerTemplateState('doge-id'));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    const second = renderHook(() => useSeriesFlyerTemplateState('doge-id'));
    expect(second.result.current.ready).toBe(true);
    expect(second.result.current.template!.poster).toBe(DOGE_POSTER_CONFIG);
    expect(api.fetchPublicSeriesList).toHaveBeenCalledTimes(1);
  });

  it('a fetch failure gives null and ready', async () => {
    api.fetchPublicSeriesList.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useSeriesFlyerTemplateState('monad-id'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.template).toBeNull();
  });

  it('keeps the same template object across re-renders (stable config identity)', async () => {
    const { result, rerender } = renderHook(() => useSeriesFlyerTemplateState('monad-id'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const first = result.current.template;
    rerender();
    expect(result.current.template).toBe(first);
  });

  it('the thin wrapper returns just the template', async () => {
    const { result } = renderHook(() => useSeriesFlyerTemplate('doge-id'));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current!.poster).toBe(DOGE_POSTER_CONFIG);
  });
});
