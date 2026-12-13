import { describe, expect, it } from 'vitest';
import { Group, Mesh, type BufferAttribute } from 'three';
import { BAND_HEIGHT, cellIndex, chunksPerEdge, computeRiverNetwork } from '@terrace/shared';
import { createRiverRig, WATER_TILE_FRAME_BUDGET_MS } from '../src/render/riverRig.ts';
import {
  EMPTY_RIVER_SURFACE,
  flattenRiverNetwork,
  type RiverSurface,
} from '../src/render/water/riverSurface.ts';
import { CELL_WORLD_SIZE } from '../src/config.ts';
import { drawnBandCapY } from '../src/terrain/capEmission.ts';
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

/** riverRig.ts springs: rings sweep 0.18 → 0.45 cells per 4.5 s; domes swell ±15% per 6 s. */
const RINGS_PER_SITE = 3;
const RING_MIN_RADIUS_CELLS = 0.18;
const RING_MAX_RADIUS_CELLS = 0.45;
const RING_MAX_WIDTH_CELLS = 0.1;
const PLOT_FILL_FRACTION = 0.6;
/** A band step on the first neighbour ring bounds the plot half a cell out. */
const ONE_CELL_PLOT_RADIUS_CELLS = 0.5;
const DOME_HEIGHT_CELLS = 0.12;
const DOME_MID_PROFILE = Math.SQRT1_2;
const DOME_SWELL_FRACTION = 0.15;
const QUARTER_SWELL_SECONDS = 6 / 4;
/** River lift (1/64) plus the spring's own lift (2/64) above the band cap. */
const SPRING_LIFT_ABOVE_CAP = 3 / 64;
const CONE_FOOT_CELLS = SUMMIT / DROP_PER_CELL;
/** Open flat ground at full scale; beside the cone's foot, a band step one cell away. */
const SPRING_SITES = [
  { x: WORLD / 8, y: WORLD / 8, band: 2, plotScale: 1 },
  {
    x: WORLD / 2 + CONE_FOOT_CELLS,
    y: WORLD / 2,
    band: 5,
    plotScale: (ONE_CELL_PLOT_RADIUS_CELLS * PLOT_FILL_FRACTION) / RING_MAX_RADIUS_CELLS,
  },
];
/** No ring is at zero width or a wrap boundary at this time. */
const RING_SAMPLE_SECONDS = 1;
/** Progress at 1 s: 1/4.5 cycle, plus r/3 per ring and 1/2 for site 1, which wraps rings 1–2. */
const RING_PROGRESS = [
  [2 / 9, 5 / 9, 8 / 9],
  [13 / 18, 1 / 18, 7 / 18],
];
/** Site 1 swells half a cycle behind site 0, so they sit at opposite extremes. */
const QUARTER_SWELL_BY_SITE = [1 + DOME_SWELL_FRACTION, 1 - DOME_SWELL_FRACTION];
const RADIUS_CELL_DIGITS = 4;
const WORLD_Y_DIGITS = 5;

function ringRadiiCells(progress: number, plotScale: number) {
  const centre = RING_MIN_RADIUS_CELLS + (RING_MAX_RADIUS_CELLS - RING_MIN_RADIUS_CELLS) * progress;
  const halfWidth = (RING_MAX_WIDTH_CELLS * Math.sin(Math.PI * progress)) / 2;
  return { inner: (centre - halfWidth) * plotScale, outer: (centre + halfWidth) * plotScale };
}

describe('the spring animation', () => {
  it('poses every ring edge and dome vertex at its own surface, scale and phase', () => {
    const mirror = coneMirror();
    const wet = {
      cells: Int32Array.from(SPRING_SITES, (s) => cellIndex(mirror.map, s.x, s.y)),
      bands: Int16Array.from(SPRING_SITES, (s) => s.band),
    };
    let surface: RiverSurface = { ...wet, sources: wet.cells };
    const parent = new Group();
    let frame: ((dt: number) => void) | null = null;
    const rig = createRiverRig(parent, (h) => ((frame = h), () => {}), {
      networkSource: { compute: () => surface, dispose: () => {} },
      now: frozenClock,
    });
    const store = createDrawnGroundStore(WORLD);
    publishPlannedWorld(store, mirror);
    const ground = createDrawnGround(mirror, store);
    // The frozen clock drains every tile in one frame; the next one builds the springs.
    const drain = () => {
      frame!(0);
      frame!(0);
    };
    const springMeshes = () =>
      parent.children
        .filter((c): c is Mesh => c instanceof Mesh && c.geometry.getIndex() !== null)
        .map((m) => m.geometry.getAttribute('position') as BufferAttribute);
    rig.forceRefresh(mirror, ground);
    drain();
    // Rings (inner edge, then outer, per ring), then domes (rim, mid ring, apex).
    const [rings, domes] = springMeshes();
    const ringStride = rings!.count / SPRING_SITES.length;
    const ringSegments = ringStride / RINGS_PER_SITE / 2;
    const quarterTurn = ringSegments / 4;
    const domeStride = domes!.count / SPRING_SITES.length;
    const domeSegments = (domeStride - 1) / 2;
    const surfaceY = SPRING_SITES.map((s) => drawnBandCapY(s.band) + SPRING_LIFT_ABOVE_CAP);
    expect(surfaceY[0]).toBeGreaterThan(0);
    expect(surfaceY[1]).toBeGreaterThan(surfaceY[0]!);

    frame!(RING_SAMPLE_SECONDS);
    for (const [w, site] of SPRING_SITES.entries()) {
      const centreX = site.x * CELL_WORLD_SIZE;
      const centreZ = site.y * CELL_WORLD_SIZE;
      for (let r = 0; r < RINGS_PER_SITE; r++) {
        const expected = ringRadiiCells(RING_PROGRESS[w]![r]!, site.plotScale);
        const inner = w * ringStride + r * ringSegments * 2;
        const outer = inner + ringSegments;
        for (const [v, radius] of [[inner, expected.inner], [outer, expected.outer]] as const) {
          const alongX = (rings!.getX(v) - centreX) / CELL_WORLD_SIZE;
          const alongZ = (rings!.getZ(v + quarterTurn) - centreZ) / CELL_WORLD_SIZE;
          expect(alongX).toBeCloseTo(radius, RADIUS_CELL_DIGITS);
          expect(alongZ).toBeCloseTo(radius, RADIUS_CELL_DIGITS);
        }
      }
      for (let v = w * ringStride; v < (w + 1) * ringStride; v++) {
        expect(rings!.getY(v)).toBeCloseTo(surfaceY[w]!, WORLD_Y_DIGITS);
      }
    }

    frame!(QUARTER_SWELL_SECONDS - RING_SAMPLE_SECONDS);
    const domeLift = DOME_HEIGHT_CELLS * CELL_WORLD_SIZE;
    for (const [w, swell] of QUARTER_SWELL_BY_SITE.entries()) {
      const base = w * domeStride;
      for (let s = 0; s < domeSegments; s++) {
        expect(domes!.getY(base + s)).toBeCloseTo(surfaceY[w]!, WORLD_Y_DIGITS);
        expect(domes!.getY(base + domeSegments + s) - surfaceY[w]!).toBeCloseTo(
          domeLift * DOME_MID_PROFILE * swell,
          WORLD_Y_DIGITS,
        );
      }
      const apexLift = domes!.getY(base + domeStride - 1) - surfaceY[w]!;
      expect(apexLift).toBeCloseTo(domeLift * swell, WORLD_Y_DIGITS);
    }

    surface = EMPTY_RIVER_SURFACE;
    rig.forceRefresh(mirror, ground);
    drain();
    expect(springMeshes()).toHaveLength(0);
    rig.dispose();
  });
});
