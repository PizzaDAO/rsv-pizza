import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const m = vi.hoisted(() => ({
  party: { id: 'p1', eventType: null as string | null, eventSeriesId: 's1' } as any,
  scoped: false,
  state: { template: null as any, ready: true },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('../../contexts/PizzaContext', () => ({ usePizza: () => ({ party: m.party }) }));
vi.mock('../../config/brandScope', () => ({ get IS_SERIES_SCOPED() { return m.scoped; } }));
vi.mock('../../config/brand', () => ({ BRAND: { name: 'Acme' } }));
vi.mock('./FlyerGenerator', () => ({ FlyerGenerator: () => <div>flyer-generator</div> }));
vi.mock('../generative/PosterGenerator', () => ({ PosterGenerator: () => <div>poster-generator</div> }));
vi.mock('../generative/RollupGenerator', () => ({ RollupGenerator: () => <div>rollup-generator</div> }));
vi.mock('../generative/useSeriesFlyerTemplate', () => ({ useSeriesFlyerTemplateState: () => m.state }));

import { FlyerTab } from './FlyerTab';

const TPL = { poster: {}, rollup: {} };

beforeEach(() => {
  m.party = { id: 'p1', eventType: null, eventSeriesId: 's1' };
  m.scoped = false;
  m.state = { template: null, ready: true };
});

describe('FlyerTab', () => {
  it('a scoped brand build with a template renders the poster and roll-up sections', () => {
    m.scoped = true;
    m.state = { template: TPL, ready: true };
    render(<FlyerTab />);
    expect(screen.getByText('poster-generator')).toBeTruthy();
    expect(screen.getByText('rollup-generator')).toBeTruthy();
    expect(screen.queryByText('flyer-generator')).toBeNull();
  });

  it('a scoped build with no template shows the coming-soon notice', () => {
    m.scoped = true;
    render(<FlyerTab />);
    expect(screen.getByText(/flyer templates are coming soon/)).toBeTruthy();
    expect(screen.queryByText('poster-generator')).toBeNull();
  });

  it('a scoped build waits for the series instead of flashing the notice', () => {
    m.scoped = true;
    m.state = { template: null, ready: false };
    render(<FlyerTab />);
    expect(screen.queryByText(/coming soon/)).toBeNull();
  });

  it('a GPP party on the main site keeps the FlyerGenerator, unchanged', () => {
    m.party = { id: 'p1', eventType: 'gpp', eventSeriesId: null };
    render(<FlyerTab />);
    expect(screen.getByText('flyer-generator')).toBeTruthy();
    expect(screen.queryByText('poster-generator')).toBeNull();
  });

  it('a non-GPP series party with a template on the main site gets the brand generators', () => {
    m.state = { template: TPL, ready: true };
    render(<FlyerTab />);
    expect(screen.getByText('poster-generator')).toBeTruthy();
  });

  it('sponsorLogoOnly (graphics edit route) keeps the gpp-only message for a non-GPP series party', () => {
    m.state = { template: TPL, ready: true };
    render(<FlyerTab sponsorLogoOnly />);
    expect(screen.getByText('flyer.gppOnly')).toBeTruthy();
    expect(screen.queryByText('poster-generator')).toBeNull();
  });

  it('a non-GPP party with no template keeps the gpp-only message', () => {
    m.party = { id: 'p1', eventType: null, eventSeriesId: null };
    render(<FlyerTab />);
    expect(screen.getByText('flyer.gppOnly')).toBeTruthy();
  });
});
