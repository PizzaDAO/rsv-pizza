import { STANDARD_POSTER_CONFIG, STANDARD_POSTER_ART_AREA, STANDARD_POSTER_BAND } from './configs/standardPosterConfig';
import { STANDARD_ROLLUP_CONFIG, STANDARD_ROLLUP_ART_AREA, STANDARD_ROLLUP_BAND } from './configs/standardRollupConfig';

export type GuideFormat = 'poster' | 'rollup';

const GEOMETRY = {
  poster: { config: STANDARD_POSTER_CONFIG, art: STANDARD_POSTER_ART_AREA, band: STANDARD_POSTER_BAND },
  rollup: { config: STANDARD_ROLLUP_CONFIG, art: STANDARD_ROLLUP_ART_AREA, band: STANDARD_ROLLUP_BAND },
} as const;

/** Output size of the guide PNG (the 2x art size brand admins should upload). */
export const GUIDE_SCALE = 2;

export function guideFileName(format: GuideFormat): string {
  return format === 'poster' ? 'flyer-poster-guide.png' : 'flyer-rollup-guide.png';
}

/**
 * Safe-area guide for the standard flyer, drawn from the same geometry the generator uses so it
 * cannot drift: the art safe area is outlined, the info band is hatched, and the QR and sponsor
 * boxes are outlined. Returned at 2x (2160 wide) so it can double as a template.
 */
export function drawStandardFlyerGuide(format: GuideFormat): HTMLCanvasElement {
  const { config, art, band } = GEOMETRY[format];
  const s = GUIDE_SCALE;
  const canvas = document.createElement('canvas');
  canvas.width = config.canvasWidth * s;
  canvas.height = config.canvasHeight * s;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Art safe area
  ctx.strokeStyle = '#1a7f37';
  ctx.lineWidth = 6 * s;
  ctx.setLineDash([]);
  ctx.strokeRect(art.x * s + 3 * s, art.y * s + 3 * s, art.w * s - 6 * s, art.h * s - 6 * s);
  ctx.fillStyle = '#1a7f37';
  ctx.font = `${34 * s}px sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText('ART SAFE AREA: keep key art inside', 30 * s, 24 * s);

  // Band, hatched
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, band.y * s, canvas.width, band.height * s);
  ctx.clip();
  ctx.fillStyle = 'rgba(200,30,30,0.10)';
  ctx.fillRect(0, band.y * s, canvas.width, band.height * s);
  ctx.strokeStyle = 'rgba(200,30,30,0.35)';
  ctx.lineWidth = 3 * s;
  for (let x = -band.height * s; x < canvas.width; x += 36 * s) {
    ctx.beginPath();
    ctx.moveTo(x, band.y * s + band.height * s);
    ctx.lineTo(x + band.height * s, band.y * s);
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = '#b3261e';
  ctx.font = `bold ${30 * s}px sans-serif`;
  ctx.fillText('COVERED BY CITY, DATE, VENUE, QR, SPONSORS', 30 * s, band.y * s + 14 * s);

  // QR and sponsor boxes
  ctx.strokeStyle = '#1f2937';
  ctx.lineWidth = 4 * s;
  ctx.setLineDash([16 * s, 10 * s]);
  const q = config.qr!;
  ctx.strokeRect(q.x * s, q.y * s, q.size * s, q.size * s);
  const b = config.sponsorBox;
  ctx.strokeRect(b.defaultX * s, b.defaultY * s, b.width * s, b.height * s);
  ctx.setLineDash([]);
  ctx.fillStyle = '#1f2937';
  ctx.font = `${26 * s}px sans-serif`;
  ctx.fillText('QR', q.x * s + 10 * s, q.y * s + 10 * s);
  ctx.fillText('SPONSORS', b.defaultX * s + 10 * s, b.defaultY * s + 10 * s);

  // Size label
  ctx.font = `${26 * s}px sans-serif`;
  ctx.fillText(`Upload size ${config.canvasWidth * 2} x ${config.canvasHeight * 2}`, 30 * s, art.h * s - 50 * s);
  return canvas;
}

/** Trigger a browser download of the guide PNG. */
export function downloadStandardFlyerGuide(format: GuideFormat): Promise<void> {
  const canvas = drawStandardFlyerGuide(format);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('Could not create the guide image')); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = guideFileName(format);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve();
    }, 'image/png');
  });
}
