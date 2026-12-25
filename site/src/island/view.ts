/** Orthographic camera over the slab, in canvas pixels. */
export interface View {
  readonly cos: number;
  readonly sin: number;
  /** Pixels per cell across the screen. */
  readonly scale: number;
  /** Pixels per cell going away from the viewer. */
  readonly depthScale: number;
  /** Pixels per height unit. */
  readonly heightScale: number;
  readonly originX: number;
  readonly originY: number;
}

const YAW = (33 * Math.PI) / 180;
const PITCH = (38 * Math.PI) / 180;
/** Height units per cell width. Flatter than the game, so the far shore stays in view. */
const UNITS_PER_CELL = 11;
/** Widest the slab may span, as a multiple of the canvas height, before its corners leave a short window. */
const MAX_SPAN_PER_HEIGHT = 1.3;

/** Where the slab's centre sits, as shares of the canvas, and how much of the width it spans. */
export interface Framing {
  readonly across: number;
  readonly down: number;
  readonly span: number;
}

export const WIDE_FRAMING: Framing = { across: 0.565, down: 0.53, span: 0.84 };
/** On narrow screens the slab runs off both sides, so its terraces stay legible. */
export const NARROW_FRAMING: Framing = { across: 0.5, down: 0.58, span: 1.55 };
/** Matches the hero's narrow layout in styles/hero.css. */
export const NARROW_WINDOW = '(max-width: 719px) and (orientation: portrait)';

export function fitView(size: number, width: number, height: number, framing: Framing): View {
  const cos = Math.cos(YAW);
  const sin = Math.sin(YAW);
  const fullSpan = width * framing.span;
  const span = Math.min(fullSpan, height * MAX_SPAN_PER_HEIGHT);
  const scale = span / (size * (cos + sin));
  return {
    cos,
    sin,
    scale,
    depthScale: scale * Math.sin(PITCH),
    heightScale: (scale * Math.cos(PITCH)) / UNITS_PER_CELL,
    // A slab held back by height keeps its right edge, leaving the words clear.
    originX: width * framing.across + (fullSpan - span) / 2,
    originY: height * framing.down,
  };
}
