import { Loader2 } from 'lucide-react';
import { usePizza } from '../../contexts/PizzaContext';
import { GenerativeCanvas } from './GenerativeCanvas';
import { POSTER_CONFIG } from './configs/posterConfig';
import { AVAX_POSTER_CONFIG } from './configs/avaxPosterConfig';
import { useSeriesFlyerTemplateState } from './useSeriesFlyerTemplate';
import { BrandFlyerNotice } from './BrandFlyerNotice';
import { IS_SERIES_SCOPED } from '../../config/brandScope';

export function PosterGenerator() {
  const { party } = usePizza();
  // Prefer the party's series flyer template (Phase 2c, or the standard template for a brand
  // series); fall back to the avax-tag check, then the default GPP poster.
  const { template: seriesTpl, ready } = useSeriesFlyerTemplateState(party?.eventSeriesId);
  // Wait for /api/series so a brand party never flashes GPP art or "coming soon".
  if (!ready) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin text-theme-text-muted" /></div>;
  // White-label builds never fall back to GPP art: no series template means no GPP flyer.
  if (IS_SERIES_SCOPED && !seriesTpl) return <BrandFlyerNotice />;
  const isAvax = party?.eventTags?.includes('avax');
  const config = seriesTpl?.poster ?? (isAvax ? AVAX_POSTER_CONFIG : POSTER_CONFIG);
  return <GenerativeCanvas config={config} />;
}
