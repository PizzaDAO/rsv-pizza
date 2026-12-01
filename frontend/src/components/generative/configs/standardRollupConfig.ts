import type { FormatConfig } from '../types';
import { ROLLUP_CONFIG } from './rollupConfig';
import { BLANK_TEMPLATE } from './standardPosterConfig';

/** Art area (top) and info band (bottom) of the standard roll-up, in canvas px. */
export const STANDARD_ROLLUP_ART_AREA = { x: 0, y: 0, w: 1080, h: 1800 } as const;
export const STANDARD_ROLLUP_BAND = { y: 1800, height: 1140 } as const;
export const STANDARD_ROLLUP_LOGO_BOX = { x: 140, y: 500, w: 800, h: 900 } as const;

/** Standard brand roll-up banner 1080x2940. Geometry copied from the swc roll-up. */
export const STANDARD_ROLLUP_CONFIG: FormatConfig = {
  ...ROLLUP_CONFIG,
  id: 'rollup-standard',
  templatePath: BLANK_TEMPLATE,
  fullResUrl: BLANK_TEMPLATE,
  handleColor: 'rgba(255,255,255,0.85)',
  qr: { x: 410, y: 1960, size: 260, tileColor: '#FFFFFF', dark: '#000000', caption: 'SCAN TO RSVP', captionColor: '#000000', radius: 18 },
  sponsorBox: { ...ROLLUP_CONFIG.sponsorBox, defaultY: 2600, height: 290 },
  textFields: ROLLUP_CONFIG.textFields.map((f) => ({
    ...f,
    defaultY: f.key === 'city' ? 2380 : f.key === 'time' ? 2490 : 2590,
    color: '#FFFFFF',
    ...(f.key === 'time' ? { dateColor: '#FFFFFF' } : {}),
  })),
};
