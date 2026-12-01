import { Loader2 } from 'lucide-react';
import { usePizza } from '../../contexts/PizzaContext';
import { GenerativeCanvas } from './GenerativeCanvas';
import { ROLLUP_CONFIG } from './configs/rollupConfig';
import { AVAX_ROLLUP_CONFIG } from './configs/avaxRollupConfig';
import { useSeriesFlyerTemplateState } from './useSeriesFlyerTemplate';
import { BrandFlyerNotice } from './BrandFlyerNotice';
import { IS_SERIES_SCOPED } from '../../config/brandScope';

export function RollupGenerator() {
  const { party } = usePizza();
  // Prefer the party's series flyer template (Phase 2c, or the standard template for a brand
  // series); fall back to the avax-tag check, then the default GPP roll-up.
  const { template: seriesTpl, ready } = useSeriesFlyerTemplateState(party?.eventSeriesId);
  // Wait for /api/series so a brand party never flashes GPP art or "coming soon".
  if (!ready) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin text-theme-text-muted" /></div>;
  // White-label builds never fall back to GPP art: no series template means no GPP roll-up.
  if (IS_SERIES_SCOPED && !seriesTpl) return <BrandFlyerNotice />;
  const isAvax = party?.eventTags?.includes('avax');
  const config = seriesTpl?.rollup ?? (isAvax ? AVAX_ROLLUP_CONFIG : ROLLUP_CONFIG);
  return <GenerativeCanvas config={config} />;
}
