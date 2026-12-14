import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BAND_HEIGHT, canProceedAlong, SEA_LEVEL, type RouteBudget } from '@terrace/shared';
import {
  ARRIVAL_RADIUS_CELLS, PILGRIM_WALKER_PROFILE, PILGRIM_ROUTE_TRIAL_EXPANSIONS, PILGRIM_WALK_SPEED_CELLS_PER_SECOND, type PilgrimWorld,
} from '../server/pilgrimage.ts';
import {
  WANDERER_MIN_AGE_GENERATIONS,
  WANDER_DISPATCH_POOL,
  WANDER_DISPATCH_TRIALS_PER_TICK,
  WANDER_EPOCH_SECONDS,
  Wandering,
} from '../server/wandering.ts';

interface Trial {
  readonly fromX: number;
  readonly fromY: number;
  readonly reach: number;
  spent: number;
}

const trials = vi.hoisted(() => [] as Trial[]);

// Records dispatch trials: only dispatch passes a budget; walker replans do not.
vi.mock('../server/pilgrimage.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/pilgrimage.ts')>();
  return {
    ...actual,
    planRoute: (
      world: PilgrimWorld,
      fromX: number,
      fromY: number,
      toX: number,
      toY: number,
      budget?: RouteBudget,
    ) => {
      if (budget === undefined) return actual.planRoute(world, fromX, fromY, toX, toY);
      const trial: Trial = { fromX: Math.floor(fromX), fromY: Math.floor(fromY), reach: budget.remaining, spent: 0 };
      const route = actual.planRoute(world, fromX, fromY, toX, toY, budget);
      trial.spent = trial.reach - budget.remaining;
      trials.push(trial);
      return route;
    },
  };
});

const TICK = 0.1;
const ROLL_EVERY_EPOCH = 1;
const WORLD_SIZE = 768;
const COAST_CELLS = 2;
const LAND_HEIGHT = SEA_LEVEL + 2 * BAND_HEIGHT;
const SEA_HEIGHT = SEA_LEVEL - BAND_HEIGHT;
const MOAT_MIN_X = 394;
const MOAT_MAX_X = 396;
const ROW_Y = 384;
const SENDER_COUNT = 10;
/** Within the minimum wander distance of each other, so the island is their only destination. */
const SENDER_SPACING = 3;
const FIRST_SENDER_X = 330;
/** Past the moat: the sole destination, too young to send. */
const ISLAND = { x: 420, y: ROW_Y, age: 0 };
/** Ticks the queue may take before a test calls it stuck. */
const MAX_TICKS = SENDER_COUNT * 4;
/** Ticks run after the queue drains, to show it stays drained. */
const IDLE_TICKS = 50;

type Town = { x: number; y: number; age?: number };

const SENDERS: Town[] = Array.from({ length: SENDER_COUNT }, (_, i) => ({
  x: FIRST_SENDER_X + i * SENDER_SPACING,
  y: ROW_Y,
  age: WANDERER_MIN_AGE_GENERATIONS,
}));

function moatWorld() {
  const state = { moatOpen: false };
  const world: PilgrimWorld = {
    worldSize: WORLD_SIZE,
    heightAt(x, y) {
      const coast =
        x < COAST_CELLS || y < COAST_CELLS || x >= WORLD_SIZE - COAST_CELLS || y >= WORLD_SIZE - COAST_CELLS;
      const moat = !state.moatOpen && x >= MOAT_MIN_X && x <= MOAT_MAX_X;
      return coast || moat ? SEA_HEIGHT : LAND_HEIGHT;
    },
  };
  return { world, state };
}

/** Trials made by one tick. */
function tick(sim: Wandering, world: PilgrimWorld, towns: readonly Town[], dt: number = TICK): Trial[] {
  const before = trials.length;
  sim.advance(world, towns, dt);
  return trials.slice(before);
}

/** Ticks until one makes no trial; returns each trying tick's trials. */
function drain(sim: Wandering, world: PilgrimWorld, towns: readonly Town[]): Trial[][] {
  const ticks: Trial[][] = [];
  for (let i = 0; i < MAX_TICKS; i++) {
    const made = tick(sim, world, towns);
    if (made.length === 0) return ticks;
    ticks.push(made);
  }
  throw new Error('dispatch queue never drained');
}

const homesOf = (made: readonly Trial[]) => made.map((t) => t.fromX);
const senderXs = (towns: readonly Town[]) => towns.map((t) => t.x);

beforeEach(() => {
  trials.length = 0;
});

describe('wanderer dispatch — per-tick pool', () => {
  it('bounds each tick and gives every trial its full reach', () => {
    const { world } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const first = tick(sim, world, [...SENDERS, ISLAND]);
    const rest = drain(sim, world, [...SENDERS, ISLAND]);

    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThanOrEqual(WANDER_DISPATCH_TRIALS_PER_TICK);
    for (const made of [first, ...rest]) {
      expect(made.reduce((sum, t) => sum + t.spent, 0)).toBeLessThanOrEqual(WANDER_DISPATCH_POOL);
      for (const t of made) {
        expect(t.reach).toBe(PILGRIM_ROUTE_TRIAL_EXPANSIONS);
        expect(t.spent).toBe(PILGRIM_ROUTE_TRIAL_EXPANSIONS);
      }
    }
    expect(sim.populationCount()).toBe(0);
  });

  it('tries each queued home once, in home order, across ticks', () => {
    const { world } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const towns = [...SENDERS].reverse().concat(SENDERS[0], ISLAND);
    const ticks = [tick(sim, world, towns), ...drain(sim, world, towns)];

    expect(ticks.length).toBeGreaterThan(1);
    expect(homesOf(ticks.flat())).toEqual(senderXs(SENDERS));
    for (let i = 0; i < IDLE_TICKS; i++) expect(tick(sim, world, towns)).toEqual([]);
  });

  it('spends unused pool on short routes: open land serves every home on the first tick', () => {
    const { world, state } = moatWorld();
    state.moatOpen = true;
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const first = tick(sim, world, [...SENDERS, ISLAND]);
    expect(homesOf(first)).toEqual(senderXs(SENDERS));
    expect(sim.populationCount()).toBe(SENDER_COUNT);
  });
});

describe('wanderer dispatch — stale queue entries', () => {
  it('skips homes removed or no longer established, and never revisits tried homes', () => {
    const { world } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const tried = homesOf(tick(sim, world, [...SENDERS, ISLAND]));
    const removed = SENDERS[SENDER_COUNT - 1];
    const youngAgain = SENDERS[SENDER_COUNT - 2];
    expect(tried).not.toContain(removed.x);
    expect(tried).not.toContain(youngAgain.x);

    const later = SENDERS.filter((s) => s !== removed).map((s) => (s === youngAgain ? { ...s, age: 0 } : s));
    const rest = homesOf(drain(sim, world, [...later, ISLAND]).flat());
    const expected = senderXs(SENDERS).filter((x) => !tried.includes(x) && x !== removed.x && x !== youngAgain.x);
    expect(rest).toEqual(expected);
  });

  it('never queues a home too young at the roll, even once it ages in mid-queue', () => {
    const { world } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const late = SENDERS[SENDER_COUNT - 1];
    const atRoll = SENDERS.map((s) => (s === late ? { ...s, age: 0 } : s));
    const tried = homesOf(tick(sim, world, [...atRoll, ISLAND]));
    expect(tried).not.toContain(late.x);

    const rest = homesOf(drain(sim, world, [...SENDERS, ISLAND]).flat());
    expect([...tried, ...rest]).toEqual(senderXs(SENDERS).filter((x) => x !== late.x));
  });

  it('serves untried homes and pending detours when terrain opens mid-queue', () => {
    const { world, state } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const tried = homesOf(tick(sim, world, [...SENDERS, ISLAND]));
    expect(sim.populationCount()).toBe(0);

    state.moatOpen = true;
    sim.forgetRouteFailures();
    const rest = drain(sim, world, [...SENDERS, ISLAND]);
    expect(homesOf(rest.flat())).toEqual(senderXs(SENDERS).filter((x) => !tried.includes(x)));
    const served = sim.routes().map((r) => r.homeX).sort((a, b) => a - b);
    expect(served).toEqual(senderXs(SENDERS));
  });
});

it('visits and returns through a distant gap after a direct route floods', () => {
  const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
  const home = SENDERS[0];
  const gapDistance = 160;
  let flooded = false;
  const world: PilgrimWorld = {
    worldSize: WORLD_SIZE,
    heightAt: (x, y) => flooded && x === MOAT_MIN_X && Math.abs(y - ROW_Y) <= gapDistance
      ? SEA_HEIGHT : LAND_HEIGHT,
  };
  tick(sim, world, [home, ISLAND]);
  flooded = true;
  sim.forgetRouteFailures([{ x: MOAT_MIN_X, y: ROW_Y }]);
  let visited = false;
  let crossings = 0;
  let last = sim.states()[0];
  const journeySeconds = 500;
  for (let i = 0; i < journeySeconds / TICK && sim.populationCount(); i++) {
    sim.advance(world, [], TICK);
    const next = sim.states()[0];
    if (!next) break;
    if (Math.floor(next.x) === MOAT_MIN_X || Math.floor(last.x) === MOAT_MIN_X) {
      expect(canProceedAlong(world, PILGRIM_WALKER_PROFILE, last.x, last.y, next.x, next.y)).toBe(true);
      if (Math.floor(last.x) !== MOAT_MIN_X) {
        expect(Math.abs(Math.floor(next.y) - ROW_Y)).toBeGreaterThan(gapDistance);
        crossings++;
      }
    }
    if (next.x >= ISLAND.x - ARRIVAL_RADIUS_CELLS) visited = true;
    last = next;
  }
  expect(visited).toBe(true);
  expect(crossings).toBe(2);
  expect(sim.populationCount()).toBe(0);
  expect(Math.hypot(last.x - home.x - 0.5, last.y - home.y - 0.5)).toBeLessThanOrEqual(
    ARRIVAL_RADIUS_CELLS + PILGRIM_WALK_SPEED_CELLS_PER_SECOND * TICK,
  );
});

describe('wanderer dispatch — reset', () => {
  it('clear() discards the unfinished queue', () => {
    const { world } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    tick(sim, world, [...SENDERS, ISLAND]);
    sim.clear();
    for (let i = 0; i < IDLE_TICKS; i++) expect(tick(sim, world, [])).toEqual([]);
  });

  it('a later epoch replaces the unfinished queue, starting from its first home', () => {
    const { world } = moatWorld();
    const sim = new Wandering(undefined, ROLL_EVERY_EPOCH);
    const first = tick(sim, world, [...SENDERS, ISLAND]);
    expect(first.length).toBeLessThan(SENDER_COUNT);

    const next = tick(sim, world, [...SENDERS, ISLAND], WANDER_EPOCH_SECONDS);
    expect(homesOf(next)).toEqual(senderXs(SENDERS).slice(0, next.length));
  });
});
