import { describe, expect, it } from 'vitest';
import {
  BAND_HEIGHT,
  LAND_WALKER_PROFILE,
  ResumableRouteSearch,
  SEA_LEVEL,
  createRouteBudget,
  findRouteWithStatus,
  type RouteCell,
  type RouteSearchProgress,
  type TerrainSampler,
} from '../src/index.ts';

const LAND_HEIGHT = SEA_LEVEL + BAND_HEIGHT;
const SEA_HEIGHT = SEA_LEVEL - BAND_HEIGHT;
const WORLD_SIZE = 64;

/** Small and odd, so slices end mid-frontier rather than on neat boundaries. */
const SLICE_EXPANSIONS = 7;
/** Guards a broken pause from looping forever. */
const MAX_SLICES = 100_000;

const WALL_X = 20;
const WALL_GAP_Y = 30;
/** A wall with a far gap: the route detours, so the search spans many slices. */
const walledWorld: TerrainSampler = {
  worldSize: WORLD_SIZE,
  heightAt: (x, y) => (x === WALL_X && y < WALL_GAP_Y ? SEA_HEIGHT : LAND_HEIGHT),
};
const START: RouteCell = { x: 10, y: 10 };
const GOAL: RouteCell = { x: 30, y: 10 };

const MOAT_CENTRE = 10;
const MOAT_RADIUS = 3;
/** A sea ring around the start: the frontier empties, proving unreachability. */
const moatedWorld: TerrainSampler = {
  worldSize: WORLD_SIZE,
  heightAt: (x, y) =>
    Math.max(Math.abs(x - MOAT_CENTRE), Math.abs(y - MOAT_CENTRE)) === MOAT_RADIUS
      ? SEA_HEIGHT
      : LAND_HEIGHT,
};
const FAR_GOAL: RouteCell = { x: 40, y: 40 };

interface SlicedRun {
  readonly progress: RouteSearchProgress;
  readonly slices: number;
  readonly spent: number;
}

function runInSlices(search: ResumableRouteSearch, sliceExpansions: number): SlicedRun {
  let slices = 0;
  let spent = 0;
  while (slices < MAX_SLICES) {
    const pool = createRouteBudget(sliceExpansions);
    const progress = search.advance(pool);
    slices++;
    expect(pool.remaining).toBeGreaterThanOrEqual(0);
    spent += sliceExpansions - pool.remaining;
    if (progress.status !== 'pending') return { progress, slices, spent };
  }
  throw new Error('search never settled');
}

describe('ResumableRouteSearch — sliced progress', () => {
  it('finds the same route in slices as in one call', () => {
    const oneShot = findRouteWithStatus(walledWorld, LAND_WALKER_PROFILE, START, GOAL);
    const sliced = runInSlices(
      new ResumableRouteSearch(walledWorld, LAND_WALKER_PROFILE, START, GOAL),
      SLICE_EXPANSIONS,
    );
    expect(oneShot.status).toBe('found');
    expect(sliced.slices).toBeGreaterThan(1);
    expect(sliced.progress).toEqual(oneShot);
  });

  it('labels a sealed start unreachable however it is sliced', () => {
    const oneShot = findRouteWithStatus(moatedWorld, LAND_WALKER_PROFILE, START, FAR_GOAL);
    const sliced = runInSlices(
      new ResumableRouteSearch(moatedWorld, LAND_WALKER_PROFILE, START, FAR_GOAL),
      SLICE_EXPANSIONS,
    );
    expect(oneShot.status).toBe('unreachable');
    expect(sliced.slices).toBeGreaterThan(1);
    expect(sliced.progress).toEqual(oneShot);
  });

  it('answers a settled search again without charging the pool', () => {
    const search = new ResumableRouteSearch(walledWorld, LAND_WALKER_PROFILE, START, GOAL);
    const settled = runInSlices(search, SLICE_EXPANSIONS).progress;
    const pool = createRouteBudget(SLICE_EXPANSIONS);
    expect(search.advance(pool)).toEqual(settled);
    expect(pool.remaining).toBe(SLICE_EXPANSIONS);
  });
});

describe('ResumableRouteSearch — exhaustion', () => {
  /** Below the walled route's need, so the whole-search cap runs out first. */
  const CAP_EXPANSIONS = 50;

  it('pauses while only the pool is dry and exhausts once its own cap is spent', () => {
    const search = new ResumableRouteSearch(
      walledWorld,
      LAND_WALKER_PROFILE,
      START,
      GOAL,
      CAP_EXPANSIONS,
    );
    const first = search.advance(createRouteBudget(SLICE_EXPANSIONS));
    expect(first.status).toBe('pending');

    const rest = runInSlices(search, SLICE_EXPANSIONS);
    expect(rest.progress.status).toBe('exhausted');
    expect(SLICE_EXPANSIONS + rest.spent).toBe(CAP_EXPANSIONS);
  });

  it('still reports a starved one-shot call as exhausted and debits its pool', () => {
    const starved = createRouteBudget(SLICE_EXPANSIONS);
    expect(findRouteWithStatus(walledWorld, LAND_WALKER_PROFILE, START, GOAL, starved).status)
      .toBe('exhausted');
    expect(starved.remaining).toBe(0);

    const empty = createRouteBudget(0);
    expect(findRouteWithStatus(walledWorld, LAND_WALKER_PROFILE, START, GOAL, empty).status)
      .toBe('exhausted');
    expect(empty.remaining).toBe(0);
  });
});
