import { describe, expect, it } from 'vitest';
import {
  BAND_HEIGHT,
  CHUNK_SIZE,
  NO_FRESHWATER,
  SEA_LEVEL,
  type FreshwaterMap,
} from '@terrace/shared';
import {
  PILGRIMAGE_ONSET_SECONDS,
  PILGRIM_DISPATCH_EXPANSION_POOL,
  Pilgrimage,
  type PilgrimWorld,
} from '../server/pilgrimage.ts';

const TICK = 0.1;
const WORLD_SIZE = 768;
const COAST_CELLS = 2;
const LAND_HEIGHT = SEA_LEVEL + 2 * BAND_HEIGHT;
const SEA_HEIGHT = SEA_LEVEL - BAND_HEIGHT;

// Even a complete sweep of all four borders in every chunk must finish within this bound.
const MAX_TICKS = 2 + Math.ceil(4 * CHUNK_SIZE * (WORLD_SIZE / CHUNK_SIZE) ** 2 / PILGRIM_DISPATCH_EXPANSION_POOL);
const IDLE_TICKS = 10;

/** A full-height sea strip: west of it never reaches the eastern viewpoint. */
const MOAT_MIN_X = 394;
const MOAT_MAX_X = 396;

type Home = { readonly x: number; readonly y: number };

const MONSTER = { id: 1, x: 400, y: 384 };
/** West of the moat, where the search box holds more land than one search's cap. */
const HARD_HOME: Home = { x: 155, y: 384 };
/** Farther from the monster than HARD_HOME, so it queues behind it. */
const EASY_HOME: Home = { x: 600, y: 534 };
const HOMES = [HARD_HOME, EASY_HOME];
const HARD_ONLY = [HARD_HOME];

type Monster = { readonly id: number; readonly x: number; readonly y: number };

/** East of the moat; its catchment and MONSTER's share no home. */
const EAST_MONSTER: Monster = { id: 2, x: 620, y: 640 };
/** In EAST_MONSTER's catchment only, one short search from its viewpoint. */
const EAST_HOME: Home = { x: 660, y: 700 };
/** EAST_MONSTER first, so its home precedes MONSTER's in dispatch order. */
const BOTH_MONSTERS = [EAST_MONSTER, MONSTER];

interface CountingWorld extends PilgrimWorld {
  reads: number;
  freshwaterReads: number;
  map: FreshwaterMap;
}

function moatWorld(): CountingWorld {
  const world: CountingWorld = {
    worldSize: WORLD_SIZE,
    reads: 0,
    freshwaterReads: 0,
    map: NO_FRESHWATER,
    get freshwater(): FreshwaterMap {
      world.freshwaterReads++;
      return world.map;
    },
    heightAt(x, y) {
      world.reads++;
      const coast =
        x < COAST_CELLS || y < COAST_CELLS || x >= WORLD_SIZE - COAST_CELLS || y >= WORLD_SIZE - COAST_CELLS;
      return coast || (x >= MOAT_MIN_X && x <= MOAT_MAX_X) ? SEA_HEIGHT : LAND_HEIGHT;
    },
  };
  return world;
}

/** Count actual work, including newly discovered chunks. */
function readsDuringTick(
  sim: Pilgrimage,
  world: CountingWorld,
  homes: readonly Home[] = HOMES,
  dt: number = TICK,
  monsters: readonly Monster[] = [MONSTER],
): number {
  world.reads = 0;
  world.freshwaterReads = 0;
  sim.advance(world, monsters, homes, dt);
  // A normal expansion reads at most three heights on each of eight edges. Include the viewpoint and homes.
  const READS_PER_EXPANSION = 3 * 8;
  expect(world.reads).toBeLessThan(PILGRIM_DISPATCH_EXPANSION_POOL * READS_PER_EXPANSION + WORLD_SIZE);
  return world.reads;
}

function searched(reads: number): boolean {
  // Once drained, a single monster reads only its viewpoint ring and home.
  return reads > CHUNK_SIZE * CHUNK_SIZE;
}

/** Search ticks before the first idle one. */
function searchTicksUntilIdle(sim: Pilgrimage, world: CountingWorld, homes: readonly Home[]): number {
  for (let ticks = 0; ticks < MAX_TICKS; ticks++) {
    if (!searched(readsDuringTick(sim, world, homes))) return ticks;
  }
  throw new Error('dispatch never went idle');
}

function dispatchedHomes(sim: Pilgrimage): Home[] {
  return sim.routes().map((route) => ({ x: route.homeX, y: route.homeY }));
}

/** Whole seconds, so settled time sums to the onset exactly. */
const DISPATCH_TICK_SECONDS = 1;

/** Settles the monsters and runs their first dispatch tick. */
function settled(homes: readonly Home[] = HOMES, monsters: readonly Monster[] = [MONSTER]) {
  const world = moatWorld();
  const sim = new Pilgrimage();
  sim.advance(world, monsters, homes, TICK);
  sim.advance(world, monsters, homes, PILGRIMAGE_ONSET_SECONDS - DISPATCH_TICK_SECONDS);
  const onsetFreshwaterReads = world.freshwaterReads;
  const firstReads = readsDuringTick(sim, world, homes, DISPATCH_TICK_SECONDS, monsters);
  return { sim, world, firstReads, onsetFreshwaterReads };
}

function freshSearchTicks(): number {
  const { sim, world } = settled(HARD_ONLY);
  return 1 + searchTicksUntilIdle(sim, world, HARD_ONLY);
}

describe('pilgrim dispatch — per-tick bound', () => {
  it('resumes a disconnected search across bounded ticks and finishes', () => {
    const { sim, world, firstReads } = settled(HARD_ONLY);
    expect(searched(firstReads)).toBe(true);
    expect(searchTicksUntilIdle(sim, world, HARD_ONLY)).toBeGreaterThan(0);
  });

  it('does not repeat a drained search for identical input', () => {
    const { sim, world } = settled(HARD_ONLY);
    searchTicksUntilIdle(sim, world, HARD_ONLY);
    for (let tick = 0; tick < IDLE_TICKS; tick++) {
      expect(searched(readsDuringTick(sim, world, HARD_ONLY))).toBe(false);
    }
  });
});

describe('pilgrim dispatch — starvation', () => {
  it('serves a later home after the disconnected search drains', () => {
    const { sim, world } = settled();
    const slices = freshSearchTicks();
    for (let tick = 1; tick < slices - 1; tick++) readsDuringTick(sim, world);
    expect(dispatchedHomes(sim)).toEqual([]);

    readsDuringTick(sim, world);
    readsDuringTick(sim, world);
    expect(dispatchedHomes(sim)).toEqual([EASY_HOME]);
  });
});

describe('pilgrim dispatch — invalidation', () => {
  it('restarts a paused search whose home disappeared', () => {
    const { sim, world } = settled(HARD_ONLY);
    readsDuringTick(sim, world, []);
    // Its first local trial runs again even though regional data can be reused.
    expect(readsDuringTick(sim, world, HARD_ONLY)).toBeGreaterThan(PILGRIM_DISPATCH_EXPANSION_POOL);
    expect(searchTicksUntilIdle(sim, world, HARD_ONLY)).toBeGreaterThan(0);
  });

  it('restarts a paused search when the freshwater identity changes', () => {
    const { sim, world } = settled(HARD_ONLY);
    world.map = { at: () => 'none' };
    expect(searchTicksUntilIdle(sim, world, HARD_ONLY)).toBe(freshSearchTicks());
  });

  it('restarts a paused search after a terrain change', () => {
    const { sim, world } = settled(HARD_ONLY);
    sim.forgetRouteFailures();
    expect(searchTicksUntilIdle(sim, world, HARD_ONLY)).toBe(freshSearchTicks());
  });

  it('searches a settled miss again when the freshwater identity changes', () => {
    const { sim, world } = settled(HARD_ONLY);
    searchTicksUntilIdle(sim, world, HARD_ONLY);
    world.map = { at: () => 'none' };
    expect(searchTicksUntilIdle(sim, world, HARD_ONLY)).toBe(freshSearchTicks());
  });
});

describe('pilgrim dispatch — progress', () => {
  it('serves a later home when every tick invalidates the search', () => {
    const { sim, world } = settled();
    for (let tick = 0; tick < IDLE_TICKS; tick++) {
      sim.forgetRouteFailures();
      readsDuringTick(sim, world);
      expect(dispatchedHomes(sim)).toEqual([EASY_HOME]);
    }
  });

  it('resumes a paused search before an earlier monster starts one', () => {
    const { sim, world } = settled(HARD_ONLY, BOTH_MONSTERS);
    const homes = [HARD_HOME, EAST_HOME];
    const slices = freshSearchTicks();
    for (let tick = 1; tick < slices - 1; tick++) readsDuringTick(sim, world, homes, TICK, BOTH_MONSTERS);
    expect(dispatchedHomes(sim)).toEqual([]);

    readsDuringTick(sim, world, homes, TICK, BOTH_MONSTERS);
    readsDuringTick(sim, world, homes, TICK, BOTH_MONSTERS);
    expect(dispatchedHomes(sim)).toEqual([EAST_HOME]);
  });
});

describe('pilgrim dispatch — freshwater snapshot', () => {
  it('leaves freshwater unread while no monster is settled', () => {
    expect(settled().onsetFreshwaterReads).toBe(0);
  });

  it('reads freshwater once for target, eligibility and search', () => {
    const { sim, world } = settled();
    expect(dispatchedHomes(sim)).toEqual([]);
    expect(world.freshwaterReads).toBe(1);
  });
});
