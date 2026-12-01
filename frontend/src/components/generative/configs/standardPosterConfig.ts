import type { FormatConfig } from '../types';
import { POSTER_CONFIG } from './posterConfig';

/** 1x1 transparent PNG (same-origin by construction: a data: URL, no network). */
export const BLANK_TEMPLATE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const FONT = '"Hub 191", "Comic Sans MS", "Comic Sans", cursive';

/** Art area (top) and info band (bottom) of the standard poster, in canvas px. */
export const STANDARD_POSTER_ART_AREA = { x: 0, y: 0, w: 1080, h: 960 } as const;
export const STANDARD_POSTER_BAND = { y: 960, height: 480 } as const;
/** Where the series logo sits (contain-fit) when no art is uploaded. */
export const STANDARD_POSTER_LOGO_BOX = { x: 140, y: 200, w: 800, h: 560 } as const;

/**
 * Standard brand poster 1080x1440: art on top, info band below. Geometry copied from the
 * team1/swc posters (covered by flyerQr.test.ts). Inks here are neutral placeholders;
 * buildStandardFlyerTemplate() replaces them from the series theme tokens.
 */
export const STANDARD_POSTER_CONFIG: FormatConfig = {
  ...POSTER_CONFIG,
  id: 'poster-standard',
  templatePath: BLANK_TEMPLATE,
  fullResUrl: BLANK_TEMPLATE,
  handleColor: 'rgba(255,255,255,0.85)',
  qr: { x: 790, y: 985, size: 230, tileColor: '#FFFFFF', dark: '#000000', caption: 'SCAN TO RSVP', captionColor: '#000000', radius: 18 },
  textFields: [
    { key: 'city', label: 'City', defaultX: 60, defaultY: 990, boxWidth: 700, boxHeight: 72, color: '#FFFFFF', fontFamily: `"Hub 191 Display", ${FONT}`, maxFontSize: 64 },
    { key: 'time', label: 'Time', defaultX: 60, defaultY: 1072, boxWidth: 700, boxHeight: 60, color: '#FFFFFF', dateColor: '#FFFFFF', fontFamily: FONT, maxFontSize: 50 },
    { key: 'venue', label: 'Venue', defaultX: 60, defaultY: 1140, boxWidth: 700, boxHeight: 100, color: '#C8C8C8', fontFamily: FONT, maxFontSize: 40 },
  ],
  sponsorBox: { defaultX: 60, defaultY: 1265, width: 960, height: 150, defaultRows: 2 },
};
