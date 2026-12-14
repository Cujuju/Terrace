// Run with Node 24 from a workspace with frozen dependencies installed.
// The same eastbound pairs sail open water, round headlands or meet a continuous barrier.
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { normalizeAngle, withClearance } from '../shared/src/index.ts';
import {
  advanceFleet, BOAT_BEAM_CLEARANCE_CELLS, BOAT_TURN_RADIANS_PER_SECOND,
  isHullPose, livingBoats, restoreFleet,
} from '../plugins/boats/server/fleet.ts';
import { VILLAGE_PATROL_RANGE_CELLS } from '../plugins/boats/protocol.ts';
import { SQUADRON_LEG_LENGTH_CELLS } from '../plugins/boats/server/squadrons.ts';

const DT = 0.1;
const TICKS = 1200;
const FLEETS_PER_AXIS = 4;
const SPACING = VILLAGE_PATROL_RANGE_CELLS + SQUADRON_LEG_LENGTH_CELLS;
const CENTRE = SPACING / 2;
const WALL = CENTRE + SQUADRON_LEG_LENGTH_CELLS / 2;
const HEADLAND_HALF_LENGTH = 20;
const PAIR_SPACING = 5;
const DEEP_SEA = -100;
const LAND = 500;
const TURN_TOLERANCE = 1e-10;
const P99 = 0.99;

function simulate(scenario) {
  const boats = [];
  for (let row = 0; row < FLEETS_PER_AXIS; row++) {
    for (let col = 0; col < FLEETS_PER_AXIS; col++) {
      for (const offset of [0, PAIR_SPACING]) {
        // Home (0, 0) gives each flagship the same first spoke, due east.
        boats.push({
          id: boats.length + 1, homeX: 0, homeY: 0,
          x: col * SPACING + CENTRE, y: row * SPACING + CENTRE + offset,
          heading: 0, fighting: false,
        });
      }
    }
  }
  restoreFleet({ boats, villages: [], nextBoatId: boats.length + 1 });
  let reads = 0;
  const world = {
    worldSize: SPACING * FLEETS_PER_AXIS,
    isCellUnlocked: () => true,
    heightAt(x, y) {
      reads++;
      if (scenario === 'open' || x % SPACING !== WALL) return DEEP_SEA;
      return scenario === 'barrier' || Math.abs(y % SPACING - CENTRE) <= HEADLAND_HALF_LENGTH
        ? LAND : DEEP_SEA;
    },
  };
  const beam = withClearance(world, BOAT_BEAM_CLEARANCE_CELLS);
  const previous = structuredClone(boats);
  const crossed = new Set();
  const maxRanges = boats.map(() => 0);
  const idle = boats.map(() => 0);
  const departed = boats.map(() => false);
  const cost = [];
  const digest = createHash('sha256');
  let invalid = 0, overTurnLimit = 0, moving = 0, terrainReads = 0;
  let longestHold = 0, longestUnderwayHold = 0, reversals = 0;
  for (let tick = 0; tick < TICKS; tick++) {
    reads = 0;
    const start = performance.now();
    advanceFleet(world, null, DT);
    cost.push(performance.now() - start);
    terrainReads += reads;
    for (const boat of livingBoats()) {
      const i = boat.id - 1;
      const prev = previous[i];
      const origin = boats[i];
      if (!isHullPose(world, beam, boat.x, boat.y, boat.heading)) invalid++;
      const turn = Math.abs(normalizeAngle(boat.heading - prev.heading));
      if (turn > BOAT_TURN_RADIANS_PER_SECOND * DT + TURN_TOLERANCE) overTurnLimit++;
      const dx = boat.x - prev.x, dy = boat.y - prev.y;
      if (dx !== 0 || dy !== 0) {
        moving++;
        departed[i] = true;
        idle[i] = 0;
        if (dx * Math.cos(boat.heading) + dy * Math.sin(boat.heading) < 0) reversals++;
      } else {
        longestHold = Math.max(longestHold, ++idle[i]);
        if (departed[i]) longestUnderwayHold = Math.max(longestUnderwayHold, idle[i]);
      }
      if (boat.x > origin.x + WALL - CENTRE) crossed.add(boat.id);
      maxRanges[i] = Math.max(maxRanges[i], Math.hypot(boat.x - origin.x, boat.y - origin.y));
      Object.assign(prev, boat);
    }
    digest.update(JSON.stringify(livingBoats()));
  }
  cost.sort((a, b) => a - b);
  console.log(JSON.stringify({
    scenario, ticks: TICKS, boats: boats.length, terrainReads,
    meanMs: cost.reduce((a, b) => a + b) / TICKS,
    p99Ms: cost[Math.ceil(P99 * TICKS) - 1], maxMs: cost.at(-1),
    movingFraction: moving / (TICKS * boats.length), crossed: crossed.size,
    minRange: Math.min(...maxRanges), invalid, overTurnLimit, longestHold, longestUnderwayHold, reversals,
    digest: digest.digest('hex'),
  }));
}

for (const scenario of ['open', 'headland', 'barrier']) simulate(scenario);
