import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FlyerGenerator } from './FlyerGenerator';
import { usePizza } from '../../contexts/PizzaContext';
import { BrandFlyerNotice } from '../generative/BrandFlyerNotice';
import { PosterGenerator } from '../generative/PosterGenerator';
import { RollupGenerator } from '../generative/RollupGenerator';
import { useSeriesFlyerTemplateState } from '../generative/useSeriesFlyerTemplate';
import { IS_SERIES_SCOPED } from '../../config/brandScope';

/** Poster + roll-up generators for a brand party (bespoke or standard template). */
function BrandFlyerGenerators() {
  return (
    <div className="space-y-8">
      <section>
        <h3 className="text-lg font-semibold text-theme-text mb-3">Event Poster</h3>
        <PosterGenerator />
      </section>
      <section>
        <h3 className="text-lg font-semibold text-theme-text mb-3">Roll-Up Banner</h3>
        <RollupGenerator />
      </section>
    </div>
  );
}

export function FlyerTab({ sponsorLogoOnly }: { sponsorLogoOnly?: boolean } = {}) {
  const { t } = useTranslation('host');
  const { party } = usePizza();
  // Hooks stay above every early return (rules-of-hooks gate).
  const { template, ready } = useSeriesFlyerTemplateState(party?.eventSeriesId);

  if (!party) return null;

  const spinner = <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin text-theme-text-muted" /></div>;

  // White-label builds: FlyerGenerator renders GPP art only, so never show it here. Brand parties
  // get the series template (hand-coded, or the standard one); no template means "coming soon".
  if (IS_SERIES_SCOPED) {
    if (!ready) return spinner;
    return template ? <BrandFlyerGenerators /> : <BrandFlyerNotice />;
  }

  if (party.eventType !== 'gpp') {
    // A brand party opened on the main site still gets its brand template (not on the
    // sponsor-logo-only /graphics edit route, which stays GPP-only).
    if (!sponsorLogoOnly) {
      if (!ready) return spinner;
      if (template) return <BrandFlyerGenerators />;
    }
    // Only show for GPP events
    return (
      <div className="card p-8 text-center">
        <p className="text-theme-text-secondary">{t('flyer.gppOnly')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-center">
        <h2 className="text-xl font-bold text-theme-text">{t('flyer.eventFlyer')}</h2>
        <p className="text-sm text-theme-text-secondary mt-1">
          {t('flyer.downloadCustomFlyer')}
        </p>
      </div>
      <FlyerGenerator sponsorLogoOnly={sponsorLogoOnly} />
    </div>
  );
}
