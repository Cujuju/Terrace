import { describe, expect, it } from 'vitest';
import { Group, Mesh, type BufferAttribute } from 'three';
import { BAND_HEIGHT, cellIndex, chunksPerEdge, computeRiverNetwork } from '@terrace/shared';
import { createRiverRig, WATER_TILE_FRAME_BUDGET_MS } from '../src/render/riverRig.ts';
import { EMPTY_RIVER_SURFACE, flattenRiverNetwork } from '../src/render/water/riverSurface.ts';
import { CELL_WORLD_SIZE } from '../src/config.ts';
import { createDrawnGround } from '../src/terrain/drawnGround.ts';
import { createDrawnGroundStore, publishPlannedWorld } from '../src/terrain/drawnGroundStore.ts';
import { createTerrainMirror } from '../src/terrain/mirror.ts';

const WORLD = 64;
const SUMMIT = BAND_HEIGHT * 20;
const DROP_PER_CELL = BAND_HEIGHT * 5;
const CLOCK_STEP_MS = 0.4;
const MAX_TILES_PER_FRAME = Math.ceil(WATER_TILE_FRAME_BUDGET_MS / CLOCK_STEP_MS);
const FRAME_LIMIT = 200;

function coneMirror() {
  const mirror = createTerrainMirror(WORLD);
  const cx = WORLD / 2;
  for (let y = 0; y < WORLD; y++) {
    for (let x = 0; x < WORLD; x++) {
      const r = Math.max(Math.abs(x - cx), Math.abs(y - cx));
      mirror.map.cells[cellIndex(mirror.map, x, y)] = Math.max(0, SUMMIT - r * DROP_PER_CELL);
    }
  }
  const chunkCount = chunksPerEdge(WORLD) ** 2;
  for (let c = 0; c < chunkCount; c++) mirror.received.add(c);
  return mirror;
}

function rigOn(mirror: ReturnType<typeof coneMirror>, now: () => number) {
  const parent = new Group();
  let frame: ((dt: number) => void) | null = null;
  const rig = createRiverRig(parent, (h) => ((frame = h), () => {}), {
    networkSource: { compute: () => flattenRiverNetwork(mirror.map, computeRiverNetwork(mirror.map)), dispose: () => {} },
    now,
  });
  const store = createDrawnGroundStore(WORLD);
  publishPlannedWorld(store, mirror);
  const ground = createDrawnGround(mirror, store);
  const water = parent.children.find((c): c is Mesh => c instanceof Mesh)!;
  const triangles = (): string[] => {
    const pos = water.geometry.getAttribute('position') as BufferAttribute;
    const live = water.geometry.drawRange.count;
    const DEGENERATE = Array(9).fill((0).toFixed(4)).join(",");
    const out: string[] = [];
    for (let v = 0; v < live; v += 3) {
      out.push(Array.from(pos.array.subarray(v * 3, v * 3 + 9), (n) => n.toFixed(4)).join(','));
    }
    // Unused slot space is zero-area padding.
    return out.filter((t) => t !== DEGENERATE).sort();
  };
  return { rig, ground, pump: () => frame!(1 / 60), triangles };
}

const frozenClock = () => 0;

describe('the water-tile drain', () => {
  it('never marches more tiles than the budget allows, and always one', () => {
    const mirror = coneMirror();
    let calls = 0;
    const { rig, ground, pump } = rigOn(mirror, () => ++calls * CLOCK_STEP_MS);
    rig.forceRefresh(mirror, ground);
    const tilesPerFrame: number[] = [];
    for (let f = 0; f < FRAME_LIMIT; f++) {
      calls = 0;
      pump();
      if (calls === 0) break;
      tilesPerFrame.push(calls - 1);
    }
    expect(tilesPerFrame.length).toBeGreaterThan(1);
    for (const tiles of tilesPerFrame) {
      expect(tiles).toBeGreaterThanOrEqual(1);
      expect(tiles).toBeLessThanOrEqual(MAX_TILES_PER_FRAME);
    }
  });

  it('ends with the same triangles as an unbudgeted rebuild', () => {
    const mirror = coneMirror();
    let calls = 0;
    const budgeted = rigOn(mirror, () => ++calls * CLOCK_STEP_MS);
    const whole = rigOn(mirror, frozenClock);
    budgeted.rig.forceRefresh(mirror, budgeted.ground);
    whole.rig.forceRefresh(mirror, whole.ground);
    for (let f = 0; f < FRAME_LIMIT; f++) {
      budgeted.pump();
      whole.pump();
    }
    expect(budgeted.triangles().length).toBeGreaterThan(0);
    expect(budgeted.triangles()).toEqual(whole.triangles());
  });

  it('carries undrained tiles into the next rebuild', () => {
    const mirror = coneMirror();
    let calls = 0;
    const budgeted = rigOn(mirror, () => ++calls * CLOCK_STEP_MS);
    const whole = rigOn(mirror, frozenClock);
    budgeted.rig.forceRefresh(mirror, budgeted.ground);
    budgeted.pump();
    budgeted.rig.forceRefresh(mirror, budgeted.ground);
    whole.rig.forceRefresh(mirror, whole.ground);
    for (let f = 0; f < FRAME_LIMIT; f++) {
      budgeted.pump();
      whole.pump();
    }
    expect(budgeted.triangles()).toEqual(whole.triangles());
  });
});

/** riverRig.ts: ring centre lines sweep 0.18 → 0.45 cells per 4.5 s; domes swell over 6 s. */
const RINGS_PER_SITE = 3;
const DOME_MID_PROFILE = Math.SQRT1_2;
/** A quarter swell: two staggered domes reach opposite extremes. */
const QUARTER_SWELL_SECONDS = 6 / 4;
const RING_GROWTH_CELLS = ((0.45 - 0.18) * QUARTER_SWELL_SECONDS) / 4.5;
/** Flat ground past the cone's foot, so each ring keeps its full radius. */
const FLAT_SPRING_SITES = [{ x: WORLD / 8, y: WORLD / 8 }, { x: (WORLD * 7) / 8, y: WORLD / 8 }];
const FLOAT32_DIGITS = 3;

describe('the spring animation', () => {
  it('ripples each first ring and swells staggered domes in opposite directions', () => {
    const mirror = coneMirror();
    const sources = Int32Array.from(FLAT_SPRING_SITES, (s) => cellIndex(mirror.map, s.x, s.y));
    const parent = new Group();
    let frame: ((dt: number) => void) | null = null;
    const rig = createRiverRig(parent, (h) => ((frame = h), () => {}), {
      networkSource: { compute: () => ({ ...EMPTY_RIVER_SURFACE, sources }), dispose: () => {} },
      now: frozenClock,
    });
    const store = createDrawnGroundStore(WORLD);
    publishPlannedWorld(store, mirror);
    rig.forceRefresh(mirror, createDrawnGround(mirror, store));
    frame!(0);
    // Indexed meshes: rings (inner circle, then outer), then domes (rim, mid ring, apex).
    const [rings, domes] = parent.children
      .filter((c): c is Mesh => c instanceof Mesh && c.geometry.getIndex() !== null)
      .map((m) => m.geometry.getAttribute('position') as BufferAttribute);
    const ringStride = rings!.count / FLAT_SPRING_SITES.length;
    const domeStride = domes!.count / FLAT_SPRING_SITES.length;
    const poseOf = (w: number) => {
      const outer = w * ringStride + ringStride / RINGS_PER_SITE / 2;
      const rimY = domes!.getY(w * domeStride);
      return {
        ringX: (rings!.getX(w * ringStride) + rings!.getX(outer)) / 2 / CELL_WORLD_SIZE,
        rimY,
        midLift: domes!.getY(w * domeStride + (domeStride - 1) / 2) - rimY,
        apexLift: domes!.getY(w * domeStride + domeStride - 1) - rimY,
      };
    };
    const before = FLAT_SPRING_SITES.map((_, w) => poseOf(w));
    frame!(QUARTER_SWELL_SECONDS);
    const after = FLAT_SPRING_SITES.map((_, w) => poseOf(w));
    for (const [w, pose] of after.entries()) {
      expect(pose.ringX - before[w]!.ringX).toBeCloseTo(RING_GROWTH_CELLS, FLOAT32_DIGITS);
      expect(pose.rimY).toBe(before[w]!.rimY);
      expect(pose.midLift / pose.apexLift).toBeCloseTo(DOME_MID_PROFILE, FLOAT32_DIGITS);
    }
    expect(after.map((p, w) => Math.sign(p.apexLift - before[w]!.apexLift))).toEqual([1, -1]);
    rig.dispose();
  });
});
