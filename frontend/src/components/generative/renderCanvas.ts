import type { FormatConfig, CanvasPositions, StandardLayers } from './types';
import { drawFlyerQr } from './flyerQr';
import { drawDogeSpeak, ensureDogeFont, type DogePhrase } from './dogeSpeak';
import {
  fitText, loadImg,
  CITY_COLOR,
} from '../flyer/renderFlyer';

export interface RenderCanvasOptions {
  config: FormatConfig;
  positions: CanvasPositions;
  textValues: {
    city: string;
    dateDisplay: string;
    timeDisplay: string;
    venueName: string;
    streetAddress: string;
  };
  sponsors: { id?: string; logoUrl: string }[];
  sponsorBoxSize: { width: number; height: number };
  logoSizes: Record<string, number>;
  poppedLogos: Record<string, { x: number; y: number }>;
  scaleFactor?: number;
  /** Doge templates only (config.dogeSpeak): phrases from buildDogePhrases. */
  dogePhrases?: DogePhrase[];
  /** Event URL to encode in the config.qr tile. Omit to skip the QR. */
  qrUrl?: string | null;
}

type Ctx2D = Pick<CanvasRenderingContext2D, 'fillRect' | 'drawImage'> & { fillStyle: string | CanvasGradient | CanvasPattern };

/**
 * Standard template layers (config.standard only; a no-op when `std` is undefined, so bespoke
 * templates are untouched). Call with phase 'before' ahead of the template image (page fill) and
 * 'after' once the art is drawn (info band, then the logo when there is no art).
 * Coordinates are canvas px multiplied by `s`.
 */
export function drawStandardLayers(
  ctx: Ctx2D,
  std: StandardLayers | undefined,
  s: number,
  logoImg: { width: number; height: number } | null,
  phase: 'before' | 'after',
  size: { w: number; h: number },
): void {
  if (!std) return;
  if (phase === 'before') {
    ctx.fillStyle = std.pageColor;
    ctx.fillRect(0, 0, size.w, size.h);
    return;
  }
  ctx.fillStyle = std.band.color;
  ctx.fillRect(0, std.band.y * s, size.w, std.band.height * s);
  if (std.logo && logoImg && logoImg.width > 0 && logoImg.height > 0) {
    const l = std.logo;
    const fit = Math.min(l.w / logoImg.width, l.h / logoImg.height);
    const dw = logoImg.width * fit * s;
    const dh = logoImg.height * fit * s;
    ctx.drawImage(logoImg as CanvasImageSource, (l.x + l.w / 2) * s - dw / 2, (l.y + l.h / 2) * s - dh / 2, dw, dh);
  }
}

/**
 * Render the generative canvas (poster or rollup) to an offscreen canvas.
 * When scaleFactor is provided, all coordinates and sizes are multiplied by it
 * for full-resolution output.
 */
export async function renderCanvas(opts: RenderCanvasOptions): Promise<HTMLCanvasElement> {
  const { config, positions, textValues, sponsors, sponsorBoxSize, logoSizes, poppedLogos, scaleFactor = 1, dogePhrases, qrUrl } = opts;
  const { city, dateDisplay, timeDisplay, venueName, streetAddress } = textValues;

  const w = Math.round(config.canvasWidth * scaleFactor);
  const h = Math.round(config.canvasHeight * scaleFactor);
  const s = scaleFactor;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 1) Draw template
  const templateSrc = scaleFactor > 1 ? config.fullResUrl : config.templatePath;
  const std = config.standard;
  drawStandardLayers(ctx, std, s, null, 'before', { w, h });
  if (std) {
    // Standard art is partner-uploaded: a failed art or logo load must not break the download.
    try { ctx.drawImage(await loadImg(templateSrc), 0, 0, w, h); } catch { /* page colour shows */ }
    let logoImg: HTMLImageElement | null = null;
    if (std.logo) { try { logoImg = await loadImg(std.logo.src); } catch { logoImg = null; } }
    drawStandardLayers(ctx, std, s, logoImg, 'after', { w, h });
  } else {
    const templateImg = await loadImg(templateSrc);
    ctx.drawImage(templateImg, 0, 0, w, h);
  }

  if (config.dogeSpeak && dogePhrases?.length) {
    await ensureDogeFont();
    drawDogeSpeak(ctx, dogePhrases, config.dogeSpeak.slots, s);
  }

  ctx.textBaseline = 'top';

  // Get text field configs
  const cityField = config.textFields.find(f => f.key === 'city')!;
  const timeField = config.textFields.find(f => f.key === 'time')!;
  const venueField = config.textFields.find(f => f.key === 'venue')!;

  // 2) City name
  const cityFontSize = fitText(city, 'Hub 191 Display', cityField.maxFontSize * s, cityField.boxWidth * s, (cityField.minFontSize || 14) * s);
  ctx.fillStyle = cityField.color;
  ctx.font = `${cityFontSize}px "Hub 191 Display"`;
  ctx.fillText(city.toUpperCase(), positions.city.x * s, positions.city.y * s);

  // 3) Date + Time
  if (!timeField.hidden) {
    const fullTimeDisplay = timeDisplay ? `${dateDisplay}  ${timeDisplay}` : dateDisplay;
    const timeFontSize = fitText(fullTimeDisplay, 'Hub 191', timeField.maxFontSize * s, timeField.boxWidth * s, (timeField.minFontSize || 14) * s);
    ctx.font = `${timeFontSize}px "Hub 191"`;
    ctx.fillStyle = timeField.dateColor ?? CITY_COLOR;
    const dateStr = dateDisplay.toUpperCase();
    ctx.fillText(dateStr, positions.time.x * s, positions.time.y * s);
    const dateWidth = ctx.measureText(dateStr).width;
    const gap = 15 * s;
    if (timeDisplay) {
      ctx.fillStyle = timeField.color;
      ctx.fillText(timeDisplay, positions.time.x * s + dateWidth + gap, positions.time.y * s);
    }
  }

  // 4) Venue name + street address
  if (!venueField.hidden) {
    const venueX = positions.city.x * s;
    const venueNameFontSize = fitText(venueName, 'Hub 191', venueField.maxFontSize * s, venueField.boxWidth * s, (venueField.minFontSize || 14) * s);
    ctx.fillStyle = venueField.color;
    ctx.font = `${venueNameFontSize}px "Hub 191"`;
    ctx.fillText(venueName.toUpperCase(), venueX, positions.venue.y * s);
    if (streetAddress) {
      const streetFontSize = fitText(streetAddress, 'Hub 191', venueField.maxFontSize * s, venueField.boxWidth * s, (venueField.minFontSize || 14) * s);
      ctx.font = `${streetFontSize}px "Hub 191"`;
      ctx.fillText(streetAddress.toUpperCase(), venueX, positions.venue.y * s + venueNameFontSize + 4 * s);
    }
  }

  // 5) Sponsor logos
  if (sponsors.length > 0) {
    const gap = 16 * s;
    const boxX = positions.sponsors.x * s;
    const boxW = sponsorBoxSize.width * s;
    const boxH = sponsorBoxSize.height * s;

    const groupSponsors = sponsors.filter(sp => !sp.id || !poppedLogos[sp.id]);
    const poppedSponsors = sponsors.filter(sp => sp.id && poppedLogos[sp.id]);

    // Popped logos
    for (const sp of poppedSponsors) {
      try {
        const logoImg = await loadImg(sp.logoUrl);
        const pos = poppedLogos[sp.id!];
        const customSize = (logoSizes[sp.id!] || 80) * s;
        const maxW = customSize * 2.5;
        const maxH = customSize;
        const fitScale = Math.min(maxW / logoImg.width, maxH / logoImg.height);
        const lw = logoImg.width * fitScale;
        const lh = logoImg.height * fitScale;
        ctx.drawImage(logoImg, pos.x * s - lw / 2, pos.y * s - lh / 2, lw, lh);
      } catch {
        // Skip logos that fail to load
      }
    }

    // Group logos in flex layout
    if (groupSponsors.length > 0) {
      const sponsorCount = groupSponsors.length;
      const targetRows = config.sponsorBox.defaultRows ?? (sponsorCount <= 4 ? 1 : 2);
      const sponsorRows = Math.max(1, Math.min(targetRows, Math.ceil(sponsorCount / 2)));
      const sponsorCols = Math.max(1, Math.ceil(sponsorCount / sponsorRows));
      const maxLogoWidth = sponsorCols > 0 ? (boxW - (sponsorCols - 1) * gap) / sponsorCols : 0;
      const maxLogoHeight = sponsorRows > 0 ? (boxH - (sponsorRows - 1) * 12 * s) / sponsorRows : 0;
      const autoLogoSize = Math.min(maxLogoWidth / 2.5, maxLogoHeight) * (config.sponsorBox.logoScale ?? 1);

      type LogoItem = { img: HTMLImageElement; w: number; h: number };
      const items: LogoItem[] = [];
      for (const sp of groupSponsors) {
        try {
          const logoImg = await loadImg(sp.logoUrl);
          const customSize = sp.id && logoSizes[sp.id]
            ? logoSizes[sp.id] * s
            : Math.min(80 * s, autoLogoSize);
          const maxW = customSize * 2.5;
          const maxH = customSize;
          const fitScale = Math.min(maxW / logoImg.width, maxH / logoImg.height);
          items.push({ img: logoImg, w: logoImg.width * fitScale, h: logoImg.height * fitScale });
        } catch {
          // Skip logos that fail to load
        }
      }

      type Row = { items: LogoItem[]; width: number; height: number };
      const rows: Row[] = [];
      let currentRow: Row = { items: [], width: 0, height: 0 };
      for (const item of items) {
        const neededW = currentRow.items.length > 0 ? currentRow.width + gap + item.w : item.w;
        if (neededW > boxW && currentRow.items.length > 0) {
          rows.push(currentRow);
          currentRow = { items: [item], width: item.w, height: item.h };
        } else {
          currentRow.items.push(item);
          currentRow.width = neededW;
          currentRow.height = Math.max(currentRow.height, item.h);
        }
      }
      if (currentRow.items.length > 0) rows.push(currentRow);

      const totalH = rows.reduce((sum, r) => sum + r.height, 0) + Math.max(0, rows.length - 1) * gap;
      let drawY = positions.sponsors.y * s + (boxH - totalH) / 2;

      for (const row of rows) {
        let drawX = boxX + (boxW - row.width) / 2;
        for (const item of row.items) {
          const itemY = drawY + (row.height - item.h) / 2;
          ctx.drawImage(item.img, drawX, itemY, item.w, item.h);
          drawX += item.w + gap;
        }
        drawY += row.height + gap;
      }
    }
  }

  // 6) QR code to the event page (config.qr; skipped when no url)
  if (config.qr && qrUrl) {
    drawFlyerQr(ctx, config.qr, qrUrl, s);
  }

  return canvas;
}
