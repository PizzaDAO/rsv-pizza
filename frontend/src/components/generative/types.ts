export interface TextFieldConfig {
  key: string;
  label: string;
  defaultX: number;
  defaultY: number;
  boxWidth: number;
  boxHeight: number;
  color: string;
  fontFamily: string;
  maxFontSize: number;
  minFontSize?: number;
  hidden?: boolean;
  /** Time field only: color of the date part (defaults to the GPP red). */
  dateColor?: string;
}

export interface CanvasPositions {
  [key: string]: { x: number; y: number };
}

/** Slot for one doge-speak phrase (canvas px, top-left anchored). See dogeSpeak.ts. */
export interface DogeSpeakSlot {
  x: number;
  y: number;
  fontSize: number;
  maxWidth: number;
}

/** QR code tile linking to the event page (canvas px, top-left anchored, square). */
export interface FlyerQrConfig {
  x: number;
  y: number;
  /** Tile width/height. The QR (with a 4-module quiet zone) fills the tile above the caption band. */
  size: number;
  /** Tile fill behind the code (the quiet zone). Keep high contrast with `dark`. */
  tileColor: string;
  /** Module color. */
  dark: string;
  /** Optional caption under the code, e.g. "SCAN TO RSVP". */
  caption?: string;
  captionColor?: string;
  /** Tile corner radius in canvas px. */
  radius?: number;
}

/**
 * Standard template layers (brand series without a hand-coded flyer). Painted around the template
 * image; absent (undefined) on every bespoke config, so bespoke render paths are unchanged.
 */
export interface StandardLayers {
  /** Fill under the art (shows when there is no art or the art is transparent). */
  pageColor: string;
  /** Solid info band over the bottom of the art. */
  band: { y: number; height: number; color: string };
  /** Contain-fit series logo, only when no art is uploaded. `src` is same-origin by construction. */
  logo?: { src: string; x: number; y: number; w: number; h: number };
}

export interface FormatConfig {
  /** Standard template only: page fill, info band and logo layers (see StandardLayers). */
  standard?: StandardLayers;
  /** Draw a QR code to the event page at this spot (user can toggle it off). */
  qr?: FlyerQrConfig;
  /** Doge templates only: draw Much-Wow style doge-speak phrases at these slots. */
  dogeSpeak?: { slots: DogeSpeakSlot[] };
  id: string;
  label: string;
  templatePath: string;
  fullResUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  fullResWidth: number;
  fullResHeight: number;
  previewMaxWidth: number;
  previewMaxHeight?: number;
  textFields: TextFieldConfig[];
  sponsorBox: {
    defaultX: number;
    defaultY: number;
    width: number;
    height: number;
    /** Preferred number of rows for the sponsor grid auto-sizing. Default 2.
     *  Drives both autoLogoSize and the flex-wrap target (wider logos = fewer
     *  per row). */
    defaultRows?: number;
    /** Multiplier applied to the auto-computed logo size. >1 makes logos
     *  larger (and likely wraps to more rows than the heuristic intended). */
    logoScale?: number;
  };
  dbImageField: string;
  dbTimestampField: string;
  storageKey: (partyId: string) => string;
  /** Color for hover outlines and drag handles. Default white. Use a dark
   *  shade for light-background templates where the default would vanish. */
  handleColor?: string;
}

export interface CanvasConfig {
  positions: CanvasPositions;
  poppedLogos: Record<string, { x: number; y: number }>;
  logoSizes: Record<string, number>;
  sponsorBoxSize: { width: number; height: number };
  editVenueName?: string | null;
  editStreetAddress?: string | null;
  editCity?: string | null;
  editTime?: string | null;
}
