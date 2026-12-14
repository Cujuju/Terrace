import { describe, expect, it } from 'vitest';
import {
  BAND_HEIGHT,
  CHUNK_SIZE,
  CorridorReachabilitySearch,
  CorridorSearch,
  ResumableRouteSearch,
  RouteCorridors,
  ROUTE_SEARCH_MARGIN_CELLS,
  climbingWalkerProfile,
  createRouteBudget,
  LAND_WALKER_MAX_GRADIENT_PER_CELL,
  LAND_WALKER_PROFILE,
  ORTHOGONAL_STEP_COST,
  SLOPE_COST_PER_HEIGHT_UNIT,
  SEA_LEVEL,
  UNCONSTRAINED_GRADIENT_PER_CELL,
  findRoute,
  type RouteCell,
  type TerrainSampler,
  type TraversalProfile,
  waterBandProfile,
} from '../src/index.ts';

const LAND: TraversalProfile = LAND_WALKER_PROFILE;
const WATER: TraversalProfile = waterBandProfile('deep');

const BASE = SEA_LEVEL + BAND_HEIGHT;

function flatWorld(size: number, heightAt: (x: number, y: number) => number = () => BASE): TerrainSampler {
  return { worldSize: size, heightAt };
}

function has(cells: ReadonlyArray<RouteCell>, x: number, y: number): boolean {
  return cells.some((c) => c.x === x && c.y === y);
}

describe('findRoute — determinism', () => {
  it('returns a byte-identical route for the same inputs, twice', () => {
    const world = flatWorld(40, (x, y) => (x === 20 && y !== 10 ? SEA_LEVEL - BAND_HEIGHT : BASE));
    const start: RouteCell = { x: 5, y: 10 };
    const goal: RouteCell = { x: 35, y: 10 };
    const a = findRoute(world, LAND, start, goal);
    const b = findRoute(world, LAND, start, goal);
    expect(a).not.toBeNull();
    expect(a).toEqual(b);
  });

  it('breaks a genuine tie the same way every time', () => {
    const world = flatWorld(40, (x, y) => (x === 20 && y === 10 ? SEA_LEVEL - BAND_HEIGHT : BASE));
    const start: RouteCell = { x: 15, y: 10 };
    const goal: RouteCell = { x: 25, y: 10 };
    const results = Array.from({ length: 5 }, () => findRoute(world, LAND, start, goal));
    for (const r of results) expect(r).toEqual(results[0]);
    expect(results[0]).not.toBeNull();
    expect(has(results[0]!.cells, 20, 10)).toBe(false);
  });
});

describe('findRoute — goes around, not through', () => {
  it('routes around a wall rather than crossing it, when a gap exists', () => {
    const world = flatWorld(50, (x, y) => (x === 20 && y < 20 ? SEA_LEVEL - BAND_HEIGHT : BASE));
    const start: RouteCell = { x: 10, y: 10 };
    const goal: RouteCell = { x: 30, y: 10 };
    const plan = findRoute(world, LAND, start, goal);
    expect(plan).not.toBeNull();
    for (const cell of plan!.cells) {
      expect(cell.x === 20 && cell.y < 20).toBe(false);
    }
    expect(has(plan!.cells, start.x, start.y)).toBe(true);
    expect(has(plan!.cells, goal.x, goal.y)).toBe(true);
  });

  it('never cuts a diagonal through a blocked corner', () => {
    const world = flatWorld(20, (x, y) =>
      (x === 10 && y === 10) || (x === 11 && y === 9) ? SEA_LEVEL - BAND_HEIGHT : BASE,
    );
    const plan = findRoute(world, LAND, { x: 9, y: 9 }, { x: 12, y: 10 });
    expect(plan).not.toBeNull();
    expect(has(plan!.cells, 10, 10)).toBe(false);
    expect(has(plan!.cells, 11, 9)).toBe(false);
  });
});

describe('findRoute — impossible destinations', () => {
  it('returns null for a goal cell that is not the walker\'s ground at all', () => {
    const world = flatWorld(40);
    const plan = findRoute(world, LAND, { x: 5, y: 5 }, { x: 35, y: 35 });
    expect(plan).not.toBeNull();
    const waterGoal = findRoute(world, WATER, { x: 5, y: 5 }, { x: 35, y: 35 });
    expect(waterGoal).toBeNull();
  });

  it('returns null for a dry island fully enclosed by water', () => {
    const world = flatWorld(60, (x, y) => {
      const d = Math.max(Math.abs(x - 25), Math.abs(y - 25));
      return d <= 3 || d > 8 ? BASE : SEA_LEVEL - BAND_HEIGHT;
    });
    const plan = findRoute(world, LAND, { x: 5, y: 5 }, { x: 25, y: 25 });
    expect(plan).toBeNull();
  });
});

describe('connected detours', () => {
  const walker = climbingWalkerProfile(0.15);
  const gap = ROUTE_SEARCH_MARGIN_CELLS + CHUNK_SIZE;
  const wall = CHUNK_SIZE * 2;
  const from = { x: wall - 4, y: 2 };
  const to = { x: wall + 4, y: 2 };

  it('rounds a wall beyond the local search box with the same route in small slices', () => {
    const terrain = flatWorld(gap + CHUNK_SIZE, (x, y) => x === wall && y < gap ? SEA_LEVEL : BASE);
    const atlas = new RouteCorridors(terrain, walker);
    const whole = new CorridorSearch(atlas, from, to).advance(createRouteBudget());
    expect(whole.status).toBe('found');
    expect(whole.plan?.cells.some(c => c.x === wall && c.y >= gap)).toBe(true);
    expect(whole.plan?.cells.every(c => c.x !== wall || c.y >= gap)).toBe(true);
    const sliced = new CorridorSearch(atlas, from, to);
    const slice = CHUNK_SIZE;
    for (let work = 0; work < createRouteBudget().remaining; work += slice) {
      const pool = createRouteBudget(slice);
      const result = sliced.advance(pool);
      expect(pool.remaining).toBeGreaterThanOrEqual(0);
      if (result.status === 'pending') continue;
      expect(result).toEqual(whole);
      return;
    }
    throw new Error('small slices failed to finish');
  });

  it('shares a drained component and refuses a locked or flooded gap', () => {
    let reads = 0;
    const terrain = {
      ...flatWorld(gap + CHUNK_SIZE, () => { reads++; return BASE; }),
      isCellUnlocked: (x: number, y: number) => x !== wall || y >= gap,
      freshwater: { at: (x: number, y: number) => x === wall && y >= gap ? 'pool' as const : 'none' as const },
    };
    const atlas = new RouteCorridors(terrain, walker);
    expect(new CorridorSearch(atlas, from, to).advance(createRouteBudget()).status).toBe('unreachable');
    const atRest = reads;
    expect(atlas.knownDisconnected(from, to)).toBe(true);
    expect(atlas.knownDisconnected(to, from)).toBe(true);
    const neighbour = { x: from.x, y: from.y + 1 };
    expect(atlas.knownDisconnected(neighbour, from)).toBe(false);
    expect(new CorridorSearch(atlas, neighbour, to).advance(createRouteBudget()).status).toBe('unreachable');
    expect(reads).toBe(atRest);
    const opened = new RouteCorridors({ ...terrain, freshwater: undefined }, walker);
    expect(new CorridorSearch(opened, from, to).advance(createRouteBudget()).status).toBe('found');
  });

  it('picks a cheaper lowland crossing over a closer cliff pass and matches unrestricted cost', () => {
    const low = SEA_LEVEL + 2 * BAND_HEIGHT;
    const high = SEA_LEVEL + 40 * BAND_HEIGHT;
    const terrain = flatWorld(512, (x, y) => {
      if (x !== 256) return low;
      if (y >= 180 && y <= 359) return SEA_LEVEL - BAND_HEIGHT;
      return y < 180 ? high : low;
    });
    const start = { x: 240, y: 256 };
    const goal = { x: 272, y: 256 };
    const unrestricted = new ResumableRouteSearch(terrain, walker, start, goal, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const whole = new CorridorSearch(new RouteCorridors(terrain, walker), start, goal)
      .advance(createRouteBudget(Infinity));
    expect(whole.status).toBe('found');
    expect(whole.plan?.cost).toBe(unrestricted.plan?.cost);
    expect(whole.plan?.cells.some((c) => c.x === 256 && c.y >= 360)).toBe(true);

    const sliced = new CorridorSearch(new RouteCorridors(terrain, walker), start, goal);
    let result = sliced.advance(createRouteBudget(CHUNK_SIZE));
    for (let i = 0; i < 4000 && result.status === 'pending'; i++) {
      const pool = createRouteBudget(CHUNK_SIZE);
      result = sliced.advance(pool);
      expect(pool.remaining).toBeGreaterThanOrEqual(0);
    }
    expect(result).toEqual(whole);
  });

  it('avoids an interior-chunk cliff ridge and a steep smooth hill when a flat flank is cheaper', () => {
    const low = SEA_LEVEL + 2 * BAND_HEIGHT;
    const high = SEA_LEVEL + 40 * BAND_HEIGHT;
    const start = { x: 220, y: 256 };
    const goal = { x: 292, y: 256 };

    const interiorRidge = flatWorld(512, (x, y) => (x === 260 && y >= 180 && y <= 332 ? high : low));
    const ridgeExact = new ResumableRouteSearch(interiorRidge, walker, start, goal, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const ridgeCorridor = new CorridorSearch(new RouteCorridors(interiorRidge, walker), start, goal)
      .advance(createRouteBudget(Infinity));
    expect(ridgeCorridor.status).toBe('found');
    expect(ridgeCorridor.plan?.cost).toBe(ridgeExact.plan?.cost);
    expect(ridgeCorridor.plan?.cells.some((c) => c.x === 260 && c.y >= 180 && c.y <= 332)).toBe(false);

    const smoothHill = flatWorld(512, (x, y) => {
      if (y >= 190 && y <= 322 && x >= 248 && x <= 264) {
        return low + Math.max(0, 8 - Math.abs(x - 256)) * 2 * BAND_HEIGHT;
      }
      return low;
    });
    const hillExact = new ResumableRouteSearch(smoothHill, walker, start, goal, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const hillCorridor = new CorridorSearch(new RouteCorridors(smoothHill, walker), start, goal)
      .advance(createRouteBudget(Infinity));
    expect(hillCorridor.status).toBe('found');
    expect(hillCorridor.plan?.cost).toBe(hillExact.plan?.cost);
  });

  it('finds a narrow lowland gap next to a cliff border and supports sliced multi-target reachability', () => {
    const low = SEA_LEVEL + 2 * BAND_HEIGHT;
    const high = SEA_LEVEL + 40 * BAND_HEIGHT;
    const terrain = flatWorld(512, (x, y) => {
      if (x !== 256) return low;
      if (y === 340 || y === 341) return low;
      if (y >= 180 && y <= 339) return SEA_LEVEL - BAND_HEIGHT;
      return high;
    });
    const start = { x: 240, y: 256 };
    const goal = { x: 272, y: 256 };
    const exact = new ResumableRouteSearch(terrain, walker, start, goal, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const corridor = new CorridorSearch(new RouteCorridors(terrain, walker), start, goal)
      .advance(createRouteBudget(Infinity));
    expect(corridor.status).toBe('found');
    expect(corridor.plan?.cost).toBe(exact.plan?.cost);
    expect(corridor.plan?.cells.some((c) => c.x === 256 && (c.y === 340 || c.y === 341))).toBe(true);

    const atlas = new RouteCorridors(terrain, walker);
    const probe = new CorridorReachabilitySearch(atlas, start, [{ x: 256, y: 256 }, goal]);
    let progress = probe.advance(createRouteBudget(CHUNK_SIZE));
    for (let i = 0; i < 4000 && progress.status === 'pending'; i++) {
      progress = probe.advance(createRouteBudget(CHUNK_SIZE));
    }
    expect(progress).toEqual({ status: 'found', index: 1 });
  });

  it('rejects a non-octile flat strip around a diagonal ridge and retains interior crossings on widened lanes', () => {
    const low = SEA_LEVEL + 2 * BAND_HEIGHT;
    const high = SEA_LEVEL + 40 * BAND_HEIGHT;
    const sea = SEA_LEVEL - BAND_HEIGHT;

    const ridgeSquare = flatWorld(256, (x, y) => (x >= 103 && x <= 153 && y >= 103 && y <= 153 ? high : low));
    const exactSquare = new ResumableRouteSearch(ridgeSquare, walker, { x: 64, y: 64 }, { x: 192, y: 192 }, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const corrSquare = new CorridorSearch(new RouteCorridors(ridgeSquare, walker), { x: 64, y: 64 }, { x: 192, y: 192 })
      .advance(createRouteBudget(Infinity));
    expect(corrSquare.status).toBe('found');
    expect(corrSquare.plan?.cost).toBe(exactSquare.plan?.cost);

    const widenedLane = flatWorld(512, (x, y) => {
      if ((x === 64 || x === 192) && y >= 88 && y <= 376) return low;
      if ((y === 88 || y === 376) && x >= 64 && x <= 192) return low;
      if ((x === 127 || x === 128) && y >= 80 && y <= 95) return low;
      return sea;
    });
    const exactLane = new ResumableRouteSearch(widenedLane, walker, { x: 64, y: 230 }, { x: 192, y: 230 }, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const corrLane = new CorridorSearch(new RouteCorridors(widenedLane, walker), { x: 64, y: 230 }, { x: 192, y: 230 })
      .advance(createRouteBudget(Infinity));
    expect(corrLane.status).toBe('found');
    expect(corrLane.plan?.cost).toBe(exactLane.plan?.cost);
  });

  it('bounds octile flat-shortcut discovery per slice and finds diagonal inter-chunk crossings', () => {
    const low = SEA_LEVEL + 2 * BAND_HEIGHT;
    const high = SEA_LEVEL + 40 * BAND_HEIGHT;
    const sea = SEA_LEVEL - BAND_HEIGHT;

    let reads = 0;
    const largeFlat = flatWorld(2048, () => { reads++; return low; });
    const flatSearch = new CorridorSearch(new RouteCorridors(largeFlat, walker), { x: 2, y: 2 }, { x: 2045, y: 2045 });
    let maxSliceReads = 0;
    let progress = flatSearch.advance(createRouteBudget(64));
    for (let i = 0; i < 1000 && progress.status === 'pending'; i++) {
      const before = reads;
      progress = flatSearch.advance(createRouteBudget(64));
      maxSliceReads = Math.max(maxSliceReads, reads - before);
    }
    expect(progress.status).toBe('found');
    expect(maxSliceReads).toBeLessThan(CHUNK_SIZE * CHUNK_SIZE * 8);

    const diagonalCrossing = flatWorld(512, (x, y) => {
      if ((x === 64 || x === 192) && y >= 88 && y <= 376) return low;
      if (y === 376 && x >= 64 && x <= 192) return low;
      if (y === 88 && x >= 64 && x <= 127) return low;
      if (y === 89 && x >= 128 && x <= 192) return low;
      if ((x === 128 && y === 88) || (x === 127 && y === 89)) return high;
      return sea;
    });
    const exactDiag = new ResumableRouteSearch(diagonalCrossing, walker, { x: 64, y: 230 }, { x: 192, y: 230 }, Infinity, Infinity)
      .advance(createRouteBudget(Infinity));
    const corrDiag = new CorridorSearch(new RouteCorridors(diagonalCrossing, walker), { x: 64, y: 230 }, { x: 192, y: 230 })
      .advance(createRouteBudget(Infinity));
    expect(corrDiag.status).toBe('found');
    expect(corrDiag.plan?.cost).toBe(exactDiag.plan?.cost);

    const chunkGrid = [
      '122234342#',
      '3##23###4#',
      '4###2###31',
      '####20###1',
      '####440#02',
      '#####43222',
    ];
    const equalHeightDiag = flatWorld(256, (x, y) => {
      const cx = Math.floor(x / CHUNK_SIZE);
      const cy = Math.floor(y / CHUNK_SIZE);
      if (cy < 0 || cy >= chunkGrid.length || cx < 0 || cx >= chunkGrid[cy].length) return sea;
      const ch = chunkGrid[cy][cx];
      return ch === '#' ? sea : low + Number(ch) * BAND_HEIGHT;
    });
    for (const [a, b] of [[{ x: 1, y: 38 }, { x: 158, y: 57 }], [{ x: 158, y: 57 }, { x: 1, y: 38 }]] as const) {
      const exactEq = new ResumableRouteSearch(equalHeightDiag, walker, a, b, Infinity, Infinity)
        .advance(createRouteBudget(Infinity));
      const corrEq = new CorridorSearch(new RouteCorridors(equalHeightDiag, walker), a, b)
        .advance(createRouteBudget(Infinity));
      expect(corrEq.status).toBe('found');
      expect(corrEq.plan?.cost).toBe(exactEq.plan?.cost);
    }
  });
});

describe('findRoute — budget', () => {
  it('exhausts a small budget on a route that a larger budget completes', () => {
    const world = flatWorld(60, (x, y) => (x === 30 && y < 25 ? SEA_LEVEL - BAND_HEIGHT : BASE));
    const start: RouteCell = { x: 10, y: 10 };
    const goal: RouteCell = { x: 50, y: 10 };
    expect(findRoute(world, LAND, start, goal, 5)).toBeNull();
    expect(findRoute(world, LAND, start, goal)).not.toBeNull();
  });
});

describe('findRoute — slope cost', () => {
  it('prefers a flat detour to a steeper-but-legal shortcut', () => {
    const RISE = LAND_WALKER_MAX_GRADIENT_PER_CELL;
    const world = flatWorld(40, (x, y) => {
      if (y !== 5) return BASE;
      if (x === 9 || x === 13) return BASE + RISE;
      if (x >= 10 && x <= 12) return BASE + 2 * RISE;
      return BASE;
    });
    const plan = findRoute(world, LAND, { x: 0, y: 5 }, { x: 20, y: 5 });
    expect(plan).not.toBeNull();
    for (const cell of plan!.cells) {
      expect(cell.y === 5 && cell.x >= 9 && cell.x <= 13).toBe(false);
    }
    const straightThroughCost =
      20 * ORTHOGONAL_STEP_COST + 4 * RISE * SLOPE_COST_PER_HEIGHT_UNIT;
    expect(plan!.cost).toBeLessThan(straightThroughCost);
  });
});
