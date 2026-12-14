import { afterEach, describe, expect, it } from 'vitest';
import { normalizeAngle, withClearance } from '@terrace/shared';
import { BoatInterpolator } from '../client/interpolation.ts';
import { BOAT_REBUILD_SECONDS, BOAT_SPEED_CELLS_PER_SECOND } from '../protocol.ts';
import { BROADCAST_TICK_INTERVAL } from '../server/index.ts';
import { Passage, SeaChart } from '../server/sea-chart.ts';
import {
  BOAT_BEAM_CLEARANCE_CELLS,
  BOAT_DRAFT_HEIGHT_UNITS,
  BOAT_TURN_CLEARANCE_CELLS,
  BOAT_TURN_RADIANS_PER_SECOND,
  advanceFleet,
  advanceShipyards,
  boatStates,
  fleetWaypointDebug,
  isHullPose,
  livingBoats,
  rememberVillage,
  resetFleet,
  restoreFleet,
  resurveyAllShipyards,
  resurveyShipyardsNear,
  villageMoorings,
  type BoatWorld,
} from '../server/fleet.ts';
import { SQUADRON_LEG_LENGTH_CELLS, SQUADRON_MUSTER_RADIUS_CELLS } from '../server/squadrons.ts';

const TICK_SECONDS = 0.1;
const WORLD_SIZE = 512;
const PAIR_SPACING = 5;
const HOMES = [[39, 38], [39, 39]] as const;
const KRAKEN = { x: 130, y: 250 };

const FIXTURES = [
  {
    name: 'a headland beyond the former direct-routing range',
    isLand: (x: number, y: number) => x === 470 && y >= 180 && y <= 320,
    wallX: 470, launchX: 490, launchSpreadY: 8, timeoutSeconds: 300,
  },
  {
    name: 'a narrow channel after whole-hull route search exhausts its allowance',
    isLand: (x: number, y: number) => x === 250 && (y < 248 || y > 252),
    wallX: 250, launchX: 300, launchSpreadY: 0, timeoutSeconds: 200,
  },
  {
    name: 'a detour around a channel too narrow for the gunwales',
    isLand: (x: number, y: number) =>
      x >= 244 && x <= 255 && y >= 215 && y <= 280 && Math.abs(y - 250) > 1,
    wallX: 244, launchX: 300, launchSpreadY: 0, timeoutSeconds: 200,
  },
  {
    name: 'a detour beyond the cell search margin during distant edits',
    isLand: (x: number, y: number) => x === 320 && y >= 95 && y <= 405,
    wallX: 320, launchX: 450, launchSpreadY: 8, timeoutSeconds: 300,
    distantEdits: true,
  },
];

afterEach(resetFleet);

function dispatchPair(launchX: number, launchY: number, spreadY = 0): void {
  restoreFleet({
    villages: HOMES.map(([x, y]) => ({ x, y, rebuildSeconds: 0 })),
    boats: HOMES.map(([homeX, homeY], rank) => ({
      id: rank + 1, homeX, homeY,
      x: launchX + rank * PAIR_SPACING, y: launchY + rank * spreadY,
      heading: Math.PI, fighting: false,
    })),
    nextBoatId: HOMES.length + 1,
  });
}

describe('long-range combat dispatch', () => {
  it('gets underway while the kraken drifts during a long search', () => {
    const wall = 480;
    const launchX = 800;
    const y = 180;
    const world: BoatWorld = {
      worldSize: 1024,
      heightAt: (x, row) => x === wall && row <= 550 ? 500 : -100,
      isCellUnlocked: () => true,
    };
    dispatchPair(launchX, y);
    const driftCellsPerSecond = 2.4;
    const seconds = 30;
    for (let tick = 0; tick < seconds / TICK_SECONDS; tick++) {
      advanceFleet(world, { x: KRAKEN.x + tick * TICK_SECONDS * driftCellsPerSecond, y }, TICK_SECONDS);
    }
    const underway = livingBoats().filter(boat => boat.x < launchX - SQUADRON_LEG_LENGTH_CELLS / 2);
    expect(underway.map(boat => boat.id)).toEqual([1, 2]);
  });

  it.each(FIXTURES)('gets both original boats into combat through $name', (fixture) => {
    const world: BoatWorld = {
      worldSize: WORLD_SIZE,
      heightAt: (x, y) =>
        fixture.isLand(x, y) ||
        HOMES.some(([hx, hy]) => x === hx && y === hy) ? 500 : -100,
      isCellUnlocked: () => true,
    };
    dispatchPair(fixture.launchX, KRAKEN.y, fixture.launchSpreadY);
    const crossed = new Set<number>();
    const engaged = new Set<number>();
    for (let tick = 0; tick < fixture.timeoutSeconds / TICK_SECONDS; tick++) {
      if (fixture.distantEdits && tick % BROADCAST_TICK_INTERVAL === 0) {
        resurveyShipyardsNear([{ x: 0, y: 0 }]);
      }
      advanceFleet(world, KRAKEN, TICK_SECONDS);
      for (const boat of livingBoats()) {
        if (boat.id > HOMES.length) continue;
        if (boat.x < fixture.wallX) crossed.add(boat.id);
        if (boat.fighting) engaged.add(boat.id);
      }
      if (engaged.size === HOMES.length) break;
    }
    expect([...crossed].sort()).toEqual([1, 2]);
    expect([...engaged].sort()).toEqual([1, 2]);
  });
});

const SEA = -100;
const LAND = 500;
const START_X = 160;
const WALL_X = START_X + SQUADRON_LEG_LENGTH_CELLS / 2;
const PATROL_ROWS = [80, 400];
const HEADLAND_HALF_LENGTH = 20;
const BROADCAST_SECONDS = BROADCAST_TICK_INTERVAL * TICK_SECONDS;

it('connects a bank-side berth to the wider sailing channel', () => {
  const world: BoatWorld = {
    worldSize: WORLD_SIZE,
    heightAt: x => x === WALL_X ? LAND : SEA,
    isCellUnlocked: () => true,
  };
  const chart = new SeaChart(world, BOAT_DRAFT_HEIGHT_UNITS, BOAT_BEAM_CLEARANCE_CELLS, BOAT_TURN_CLEARANCE_CELLS);
  const berth = { x: WALL_X - BOAT_BEAM_CLEARANCE_CELLS - 1, y: START_X };
  const goal = { x: START_X, y: START_X };
  const passage = new Passage(chart, berth, goal);
  passage.advance({ remaining: WORLD_SIZE });
  expect(passage.cells?.[0]).toEqual(berth);
  expect(passage.cells?.at(-1)).toEqual(goal);
});

it('remembers a disconnected destination until the blocked passage reopens', () => {
  let closed = true;
  let reads = 0;
  const size = SQUADRON_LEG_LENGTH_CELLS;
  const wall = size / 2;
  const world: BoatWorld = {
    worldSize: size,
    heightAt: x => { reads++; return closed && x === wall ? LAND : SEA; },
    isCellUnlocked: () => true,
  };
  const chart = new SeaChart(world, BOAT_DRAFT_HEIGHT_UNITS, BOAT_BEAM_CLEARANCE_CELLS, BOAT_TURN_CLEARANCE_CELLS);
  const from = { x: wall / 2, y: wall };
  const to = { x: wall + wall / 2, y: wall };
  const route = new Passage(chart, from, to);
  route.advance({ remaining: 1 });
  expect(route.cells).toBeUndefined();
  route.advance({ remaining: size });
  expect(route.cells).toBeNull();
  const before = reads;
  route.advance({ remaining: size });
  expect(reads).toBe(before);
  closed = false;
  chart.invalidate(wall, 0, wall, size - 1);
  expect(route.stale).toBe(true);
  const reopened = new Passage(chart, from, to);
  reopened.advance({ remaining: size });
  expect(reopened.cells?.at(-1)).toEqual(to);
});

function patrols(rows: readonly number[]): void {
  // Home (0, 0) draws an eastbound first leg. Both pairs muster on tick one.
  const boats = rows.flatMap((y, i) => [0, PAIR_SPACING].map((offset, rank) => ({
    id: i * 2 + rank + 1, homeX: 0, homeY: 0,
    x: START_X, y: y + offset, heading: 0, fighting: false,
  })));
  restoreFleet({ boats, villages: [], nextBoatId: boats.length + 1 });
}

describe('fleet patrols', () => {
  it('produces identical passages with different search slices and a warm chart', () => {
    const y = PATROL_ROWS[0];
    const world: BoatWorld = {
      worldSize: WORLD_SIZE,
      heightAt: (x, row) => x === WALL_X && Math.abs(row - y) <= HEADLAND_HALF_LENGTH ? LAND : SEA,
      isCellUnlocked: () => true,
    };
    const chart = new SeaChart(world, BOAT_DRAFT_HEIGHT_UNITS, BOAT_BEAM_CLEARANCE_CELLS, BOAT_TURN_CLEARANCE_CELLS);
    const from = { x: START_X, y };
    const to = { x: START_X + SQUADRON_LEG_LENGTH_CELLS, y };
    const sliced = new Passage(chart, from, to);
    for (let n = 0; n < WORLD_SIZE && sliced.cells === undefined; n++) {
      sliced.advance({ remaining: 1 });
      chart.invalidate(0, 0, 0, 0);
      expect(sliced.stale).toBe(false);
    }
    expect(sliced.cells?.at(-1)).toEqual(to);
    const warm = new Passage(chart, from, to);
    warm.advance({ remaining: WORLD_SIZE });
    expect(warm.cells).toEqual(sliced.cells);
  });

  it.each(['land', 'locked'])('routes simultaneous fleets around a %s headland', (kind) => {
    const blocked = (x: number, y: number) =>
      x === WALL_X && PATROL_ROWS.some(row => Math.abs(y - row) <= HEADLAND_HALF_LENGTH);
    const world: BoatWorld = {
      worldSize: WORLD_SIZE,
      heightAt: (x, y) => kind === 'land' && blocked(x, y) ? LAND : SEA,
      isCellUnlocked: (x, y) => kind !== 'locked' || !blocked(x, y),
    };
    patrols(PATROL_ROWS);
    const beam = withClearance(world, BOAT_BEAM_CLEARANCE_CELLS);
    const crossed = new Set<number>();
    const arrived = new Set<number>();
    const headings = livingBoats().map(boat => boat.heading);
    let maxTurn = 0;
    let grounded = 0;
    const timeoutSeconds = 3 * SQUADRON_LEG_LENGTH_CELLS / BOAT_SPEED_CELLS_PER_SECOND;
    for (let tick = 0; tick < timeoutSeconds / TICK_SECONDS; tick++) {
      advanceFleet(world, null, TICK_SECONDS);
      for (const boat of livingBoats()) {
        const i = boat.id - 1;
        maxTurn = Math.max(maxTurn, Math.abs(normalizeAngle(boat.heading - headings[i])));
        headings[i] = boat.heading;
        if (!isHullPose(world, beam, boat.x, boat.y, boat.heading)) grounded++;
        if (boat.x > WALL_X) crossed.add(boat.id);
        if (i % 2 !== 0) continue;
        const distance = Math.hypot(boat.x - START_X - SQUADRON_LEG_LENGTH_CELLS, boat.y - PATROL_ROWS[i / 2]);
        if (distance <= SQUADRON_MUSTER_RADIUS_CELLS) arrived.add(boat.id);
      }
      if (arrived.size === PATROL_ROWS.length && crossed.size === livingBoats().length) break;
    }
    expect(grounded).toBe(0);
    expect(maxTurn).toBeLessThanOrEqual(BOAT_TURN_RADIANS_PER_SECOND * TICK_SECONDS + 1e-10);
    expect([...arrived].sort()).toEqual([1, 3]);
    expect([...crossed].sort()).toEqual([1, 2, 3, 4]);
  });

  it('drops an invalidated crossing and sails a different leg on its own side', () => {
    const y = PATROL_ROWS[0];
    let closed = false;
    const world: BoatWorld = {
      worldSize: WORLD_SIZE,
      heightAt: x => closed && x === WALL_X ? LAND : SEA,
      isCellUnlocked: () => true,
    };
    patrols([y]);
    advanceFleet(world, null, TICK_SECONDS);
    expect(fleetWaypointDebug().chains[0].hops.at(-1)!.x).toBeGreaterThan(WALL_X);
    closed = true;
    resurveyShipyardsNear(Array.from({ length: WORLD_SIZE }, (_, row) => ({ x: WALL_X, y: row })));
    const timeoutSeconds = 2 * SQUADRON_LEG_LENGTH_CELLS / BOAT_SPEED_CELLS_PER_SECOND;
    let farthest = 0;
    let maxX = START_X;
    for (let tick = 0; tick < timeoutSeconds / TICK_SECONDS; tick++) {
      advanceFleet(world, null, TICK_SECONDS);
      const flag = livingBoats()[0];
      maxX = Math.max(maxX, flag.x);
      farthest = Math.max(farthest, Math.hypot(flag.x - START_X, flag.y - y));
    }
    expect(maxX).toBeLessThan(WALL_X);
    expect(farthest).toBeGreaterThan(SQUADRON_LEG_LENGTH_CELLS - SQUADRON_MUSTER_RADIUS_CELLS);
  });

  it('keeps the rendered flagship moving between broadcasts and across hop boundaries', () => {
    const world: BoatWorld = { worldSize: WORLD_SIZE, heightAt: () => SEA, isCellUnlocked: () => true };
    patrols([PATROL_ROWS[0]]);
    const view = new BoatInterpolator();
    const framesPerBroadcast = 30;
    const frameDt = BROADCAST_SECONDS / framesPerBroadcast;
    const legSeconds = SQUADRON_LEG_LENGTH_CELLS / BOAT_SPEED_CELLS_PER_SECOND;
    let last = START_X;
    let minStride = Infinity;
    let maxStride = 0;
    for (let tick = 1; tick < legSeconds / TICK_SECONDS; tick++) {
      advanceFleet(world, null, TICK_SECONDS);
      if (tick % BROADCAST_TICK_INTERVAL !== 0) continue;
      view.receive(boatStates(WORLD_SIZE));
      for (let frame = 0; frame < framesPerBroadcast; frame++) {
        view.advance(frameDt);
        const { x } = view.sample().get(1)!;
        if (tick > BROADCAST_TICK_INTERVAL) {
          minStride = Math.min(minStride, x - last);
          maxStride = Math.max(maxStride, x - last);
        }
        last = x;
      }
    }
    expect(minStride).toBeGreaterThan(0);
    expect(maxStride).toBeLessThanOrEqual(BOAT_SPEED_CELLS_PER_SECOND * frameDt + 0.001);
  });
});

it('reuses coastal surveys until a nearby edit or unlock changes the water', () => {
  const [x, y] = HOMES[0];
  let reads = 0;
  let locked = true;
  let dry = false;
  const world: BoatWorld = {
    worldSize: WORLD_SIZE,
    heightAt: () => dry ? LAND : SEA,
    isCellUnlocked: () => { reads++; return !locked; },
  };
  rememberVillage(x, y);
  advanceShipyards(world, TICK_SECONDS);
  expect(villageMoorings(x, y)).toHaveLength(0);
  reads = 0;
  resurveyShipyardsNear([{ x: WORLD_SIZE - 1, y }]);
  advanceShipyards(world, BOAT_REBUILD_SECONDS);
  expect(reads).toBe(0);
  locked = false;
  resurveyAllShipyards();
  advanceShipyards(world, BOAT_REBUILD_SECONDS);
  expect(livingBoats()).toHaveLength(1);
  expect(villageMoorings(x, y).length).toBeGreaterThan(0);
  dry = true;
  resurveyShipyardsNear([{ x, y }]);
  advanceShipyards(world, TICK_SECONDS);
  expect(villageMoorings(x, y)).toHaveLength(0);
});
