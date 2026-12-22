import streamLoopUrl from './assets/stream-loop.ogg?url';
import waterfallLoopUrl from './assets/waterfall-loop.ogg?url';
import { CELL_WORLD_SIZE, WORLD_UNITS_PER_BAND, WORLD_UNIT_CELLS } from '@terrace/shared';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import type { ClientPluginCtx, DrawnRivers } from '../../../client/src/plugins/types.ts';

const STREAM_CARRY = 11;
const FALL_CARRY = 18;
const STREAM_GAIN = 0.7;

/** One place per block of this many cells: closer ones cannot be told apart. */
const STREAM_BLOCK_CELLS = 8 * WORLD_UNIT_CELLS;
const FALL_BLOCK_CELLS = 5 * WORLD_UNIT_CELLS;

/** Water with more wet neighbours than this is a pool, and a pool is silent. */
const MAX_CHANNEL_NEIGHBOURS = 4;

const FALL_MIN_BANDS = 2;
const FALL_FULL_BANDS = 8;

const LOOK_SECONDS = 0.25;

interface WaterPlace {
  readonly id: number;
  readonly cellX: number;
  readonly cellY: number;
  readonly worldY: number;
  readonly gain: number;
}

interface HeardWater {
  readonly streams: readonly WaterPlace[];
  readonly falls: readonly WaterPlace[];
}

function findWater(rivers: DrawnRivers, size: number): HeardWater {
  const bandAt = new Map<number, number>();
  rivers.cells.forEach((cell, index) => bandAt.set(cell, rivers.bands[index]!));

  const streams = new Map<number, WaterPlace>();
  const falls = new Map<number, WaterPlace>();

  for (const [cell, band] of bandAt) {
    const cellX = cell % size;
    const cellY = (cell - cellX) / size;
    let wetNeighbours = 0;
    let drop = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = cellX + dx;
        if ((dx === 0 && dy === 0) || x < 0 || x >= size) continue;
        const neighbour = bandAt.get((cellY + dy) * size + x);
        if (neighbour === undefined) continue;
        wetNeighbours++;
        drop = Math.max(drop, band - neighbour);
      }
    }

    const blockOf = (cells: number): number =>
      Math.floor(cellY / cells) * size + Math.floor(cellX / cells);
    const worldY = band * WORLD_UNITS_PER_BAND;

    if (drop >= FALL_MIN_BANDS) {
      const block = blockOf(FALL_BLOCK_CELLS);
      const gain = Math.sqrt(Math.min(1, drop / FALL_FULL_BANDS));
      if (gain > (falls.get(block)?.gain ?? 0)) falls.set(block, { id: block, cellX, cellY, worldY, gain });
    }
    if (wetNeighbours <= MAX_CHANNEL_NEIGHBOURS) {
      const block = blockOf(STREAM_BLOCK_CELLS);
      if (!streams.has(block)) streams.set(block, { id: block, cellX, cellY, worldY, gain: STREAM_GAIN });
    }
  }
  return { streams: [...streams.values()], falls: [...falls.values()] };
}

export function attachRunningWater(ctx: ClientPluginCtx): void {
  const stream = createLoopEmitter(ctx, streamLoopUrl, { carry: STREAM_CARRY, bus: 'ambience' });
  const fall = createLoopEmitter(ctx, waterfallLoopUrl, { carry: FALL_CARRY, bus: 'ambience' });
  let mapped: DrawnRivers | null = null;
  let water: HeardWater = { streams: [], falls: [] };
  let sinceLook = 0;

  ctx.onFrame((dt) => {
    sinceLook += dt;
    if (sinceLook < LOOK_SECONDS) return;
    sinceLook = 0;

    const rivers = ctx.drawnRivers();
    if (rivers !== mapped) {
      mapped = rivers;
      water = findWater(rivers, Math.max(1, ctx.worldSize()));
    }
    for (const [emitter, places] of [[stream, water.streams], [fall, water.falls]] as const) {
      emitter.begin();
      for (const place of places) {
        if (!ctx.revealedAt(place.cellX, place.cellY)) continue;
        emitter.add(
          place.id,
          place.cellX * CELL_WORLD_SIZE,
          place.worldY,
          place.cellY * CELL_WORLD_SIZE,
          place.gain,
        );
      }
      emitter.end();
    }
  });
}
