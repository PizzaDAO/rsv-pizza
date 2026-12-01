import React from 'react';
import { buildStandardFlyerTemplate, type StandardFlyerSeries } from '../generative/configs/standardFlyer';

const WIDTH = 160;

/**
 * Small DOM preview of the standard poster (art or logo, token-coloured band, sample text, QR
 * placeholder). Built from the same buildStandardFlyerTemplate() the generator uses.
 */
export const StandardFlyerThumb: React.FC<{ series: StandardFlyerSeries }> = ({ series }) => {
  const cfg = buildStandardFlyerTemplate(series).poster;
  const std = cfg.standard!;
  const scale = WIDTH / cfg.canvasWidth;
  const city = cfg.textFields.find((f) => f.key === 'city')!;
  const time = cfg.textFields.find((f) => f.key === 'time')!;
  const venue = cfg.textFields.find((f) => f.key === 'venue')!;
  const q = cfg.qr!;
  const text = (f: typeof city, fontSize: number, color: string, content: React.ReactNode) => (
    <div style={{ position: 'absolute', left: f.defaultX, top: f.defaultY, fontSize, lineHeight: 1.1, color, whiteSpace: 'nowrap', fontWeight: 700 }}>{content}</div>
  );
  return (
    <div
      data-testid="standard-flyer-thumb"
      aria-label="Preview of the standard poster"
      role="img"
      style={{ width: WIDTH, height: cfg.canvasHeight * scale, overflow: 'hidden', borderRadius: 6, border: '1px solid rgba(128,128,128,0.4)' }}
    >
      <div style={{ width: cfg.canvasWidth, height: cfg.canvasHeight, position: 'relative', transform: `scale(${scale})`, transformOrigin: 'top left', background: std.pageColor, overflow: 'hidden' }}>
        <img src={cfg.templatePath} alt="" style={{ width: '100%', height: '100%', display: 'block' }} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
        <div style={{ position: 'absolute', left: 0, width: '100%', top: std.band.y, height: std.band.height, background: std.band.color }} />
        {std.logo && (
          <img
            src={std.logo.src}
            alt=""
            onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
            style={{ position: 'absolute', objectFit: 'contain', left: std.logo.x, top: std.logo.y, width: std.logo.w, height: std.logo.h }}
          />
        )}
        {text(city, 64, city.color, 'YOUR CITY')}
        {text(time, 50, time.color, <><span style={{ color: time.dateColor }}>JAN 1</span>{'  7:00 PM'}</>)}
        {text(venue, 40, venue.color, 'YOUR VENUE')}
        <div style={{ position: 'absolute', left: q.x, top: q.y, width: q.size, height: q.size, borderRadius: q.radius, background: q.tileColor, border: `14px solid ${q.tileColor}`, boxSizing: 'border-box' }}>
          <div style={{ width: '100%', height: '100%', background: `repeating-conic-gradient(${q.dark} 0% 25%, transparent 0% 50%) 50% / 40px 40px` }} />
        </div>
      </div>
    </div>
  );
};
