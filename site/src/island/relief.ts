import { bandLevelHeight, drawnBandOfSample, isWater, MAX_HEIGHT, MIN_HEIGHT, type Heightmap } from '@terrace/shared';
import { CLIFF_PALETTE, TERRAIN_PALETTE, bandPaletteIndex, isSeabedPaletteIndex, seabedRimColor, type Rgb } from '../../../client/src/terrain/bandColors.ts';
import type { View } from './view.ts';

/** Pixels plus, for each pixel, the cell drawn there: the pick buffer. */
export interface ReliefTarget {
  readonly image: ImageData;
  readonly pixels: Uint32Array;
  readonly cellAt: Int32Array;
}

export interface Brush {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export const NO_CELL = -1;

const SHADE = { lit: 0.95, shadow: 0.62, wallAlongX: 0.84, wallAlongY: 0.66, brush: 1.35, rim: 0.85 } as const;
/** Height units a shadow falls per cell travelled away from the light. */
const SHADOW_FALL = 9;
/** Where the slab is cut off underneath. Deeper sea floor is drawn at this height. */
const SLAB_FLOOR = -420;

const BAND_OFFSET = -drawnBandOfSample(MIN_HEIGHT);
const BAND_COUNT = drawnBandOfSample(MAX_HEIGHT) + BAND_OFFSET + 1;

function pack([r, g, b]: Rgb, shade: number): number {
  const byte = (channel: number): number => Math.min(255, Math.round(channel * shade * 255));
  return ((255 << 24) | (byte(b) << 16) | (byte(g) << 8) | byte(r)) >>> 0;
}

function bake(colorOf: (index: number) => Rgb, shade: number): Uint32Array {
  return Uint32Array.from({ length: BAND_COUNT }, (_, i) =>
    pack(colorOf(bandPaletteIndex(bandLevelHeight(i - BAND_OFFSET))), shade),
  );
}

/** The game lays a sheet of water over the sea floor; here the floor is tinted instead. */
const WATER: Rgb = [0.05, 0.3, 0.42];
const WATER_SHARE = 0.5;

function underWater(index: number, [r, g, b]: Rgb): Rgb {
  if (!isSeabedPaletteIndex(index)) return [r, g, b];
  const mix = (floor: number, water: number): number => floor + (water - floor) * WATER_SHARE;
  return [mix(r, WATER[0]), mix(g, WATER[1]), mix(b, WATER[2])];
}

const top = (index: number): Rgb => underWater(index, TERRAIN_PALETTE[index]);
const wall = (index: number): Rgb => underWater(index, CLIFF_PALETTE[index]);

const TOP_LIT = bake(top, SHADE.lit);
const TOP_SHADOW = bake(top, SHADE.shadow);
const TOP_BRUSH = bake(top, SHADE.brush);
const WALL_X = bake(wall, SHADE.wallAlongX);
const WALL_Y = bake(wall, SHADE.wallAlongY);
const RIM = bake((index) => seabedRimColor(top(index)), SHADE.rim);

export function createReliefTarget(width: number, height: number): ReliefTarget {
  const image = new ImageData(width, height);
  return { image, pixels: new Uint32Array(image.data.buffer), cellAt: new Int32Array(width * height) };
}

/** 1 where higher ground toward -x blocks the light. */
export function castShadows(map: Heightmap, out: Uint8Array): void {
  const { size, cells } = map;
  for (let y = 0; y < size; y++) {
    let ceiling = MIN_HEIGHT;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const height = Math.max(cells[i], 0);
      out[i] = ceiling > height ? 1 : 0;
      ceiling = Math.max(ceiling, height) - SHADOW_FALL;
    }
  }
}

/** Draws the map as a slab seen from above at an angle, one screen column at a time, near to far. */
export function drawRelief(
  target: ReliefTarget,
  map: Heightmap,
  shadows: Uint8Array,
  view: View,
  rise: number,
  brush: Brush | null,
): void {
  const { pixels, cellAt } = target;
  const { width, height: rows } = target.image;
  const { size, cells } = map;
  const half = size / 2;
  const { cos, sin, scale, depthScale, heightScale, originX, originY } = view;
  pixels.fill(0);
  cellAt.fill(NO_CELL);
  const brushSquared = brush === null ? -1 : brush.radius * brush.radius;

  for (let column = 0; column < width; column++) {
    const across = (column + 0.5 - originX) / scale;
    // Ray over the ground: (x, y) = base + t * (sin, -cos), t growing away from the viewer.
    const baseX = half + across * cos;
    const baseY = half + across * sin;
    const enter = Math.max(sin > 0 ? -baseX / sin : (size - baseX) / sin, (baseY - size) / cos);
    const leave = Math.min(sin > 0 ? (size - baseX) / sin : -baseX / sin, baseY / cos);
    if (enter >= leave) continue;

    let t = enter;
    let x = Math.min(size - 1, Math.max(0, Math.floor(baseX + sin * (t + 1e-6))));
    let y = Math.min(size - 1, Math.max(0, Math.floor(baseY - cos * (t + 1e-6))));
    const stepX = sin > 0 ? 1 : -1;
    let nextX = ((sin > 0 ? x + 1 : x) - baseX) / sin;
    let nextY = (baseY - y) / cos;
    let crossedX = nextX - 1 / Math.abs(sin) > nextY - 1 / cos;
    let ceiling = Math.min(rows, Math.ceil(originY - enter * depthScale - SLAB_FLOOR * rise * heightScale));
    let previous = SLAB_FLOOR;

    while (t < leave && ceiling > 0) {
      const i = y * size + x;
      const cell = Math.max(cells[i], SLAB_FLOOR);
      const band = drawnBandOfSample(cell) + BAND_OFFSET;
      const lift = cell * rise * heightScale;
      const ground = originY - t * depthScale;

      if (cell > previous) {
        const foot = Math.min(ceiling, Math.ceil(originY - t * depthScale - previous * rise * heightScale));
        const head = Math.max(0, Math.ceil(ground - lift));
        const colors = crossedX ? WALL_X : WALL_Y;
        for (let row = Math.min(ceiling, foot) - 1; row >= head; row--) {
          const at = rise > 0 ? (ground - row) / (rise * heightScale) : cell;
          const face = drawnBandOfSample(Math.min(cell, Math.max(SLAB_FLOOR, at))) + BAND_OFFSET;
          pixels[row * width + column] = colors[Math.min(face, band)];
          cellAt[row * width + column] = i;
        }
        ceiling = Math.min(ceiling, head);
      }

      const exit = Math.min(nextX, nextY, leave);
      const far = Math.max(0, Math.ceil(originY - exit * depthScale - lift));
      if (far < ceiling) {
        const inBrush = brush !== null && (x - brush.x) ** 2 + (y - brush.y) ** 2 <= brushSquared;
        const drops = cell > previous && isWater(cell);
        const color = inBrush ? TOP_BRUSH[band] : drops ? RIM[band] : shadows[i] === 1 ? TOP_SHADOW[band] : TOP_LIT[band];
        for (let row = ceiling - 1; row >= far; row--) {
          pixels[row * width + column] = color;
          cellAt[row * width + column] = i;
        }
        ceiling = far;
      }

      previous = cell;
      t = exit;
      crossedX = nextX < nextY;
      if (crossedX) {
        x += stepX;
        nextX += 1 / Math.abs(sin);
      } else {
        y -= 1;
        nextY += 1 / cos;
      }
      if (x < 0 || y < 0 || x >= size) break;
    }
  }
}
