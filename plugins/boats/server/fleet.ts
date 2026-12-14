import {
  CELL_CENTRE_OFFSET,
  CHUNK_SIZE,
  canProceedAlong,
  MAX_DEBUG_SAILED_CELLS_PER_CHAIN,
  MAX_HEIGHT,
  MAX_RELIEF_WORLD_UNITS,
  OPEN_WATER_PROFILE,
  WORLD_UNIT_CELLS,
  cellCentre,
  cellsAcross,
  followRoute,
  isWalkableCell as sharedIsWalkableCell,
  navigableWaterProfile,
  nearestWithinReach,
  normalizeAngle,
  snapWaypointToWalkable,
  waypointForMember,
  withCachedClearance,
  type Occupant,
  type RouteCell,
  type TerrainSampler,
  type Waypoint,
  type WaypointChainSnapshot,
  type WaypointDebugFrame,
} from '@terrace/shared';
import {
  severityAt,
  tangentialWindAt,
  type ParsedStormDamage,
} from '../../../server/src/plugins/kit/rotatingStormDamage.ts';
import {
  isPerfLoggingEnabled,
  perfLogLine,
} from '../../../server/src/plugins/kit/perf-logging.ts';
import {
  BOAT_WIND_PUSH_CELLS_PER_SEVERITY_SECOND,
  BOAT_WIND_PUSH_STEP_CELLS,
} from './cyclone-event.ts';
import { Passage, SeaChart, type SearchPool } from './sea-chart.ts';
import {
  HOME_GUARD_BOATS_PER_VILLAGE,
  SQUADRON_LEG_LENGTH_CELLS,
  SQUADRON_LEG_MIN_LENGTH_CELLS,
  SQUADRON_MUSTER_RADIUS_CELLS,
  SQUADRON_WAYPOINT_ATTEMPTS,
  advanceSquadrons,
  hashCell,
  replanSquadronLeg,
  squadronPhase,
  resetSquadrons,
  squadronCount,
  squadronIds,
  squadronMembers,
  squadronOf,
  type SquadronBoat,
  type SquadronNavigator,
  type SquadronWaypoint,
} from './squadrons.ts';
import {
  BOAT_AUTHORED_HULL_LENGTH_WORLD_UNITS,
  BOAT_DRAW_SCALE,
  BOATS_PER_VILLAGE,
  BOAT_ENGAGEMENT_RANGE_CELLS,
  BOAT_REBUILD_SECONDS,
  BOAT_SPEED_CELLS_PER_SECOND,
  BOAT_WOUNDS_PER_SECOND,
  COASTAL_MIN_WATER_CELLS,
  COASTAL_SEARCH_RADIUS_CELLS,
  HARBOUR_INSHORE_BAND_WORLD_UNITS,
  KRAKEN_ROUT_WOUNDS,
  KRAKEN_SINKS_BOAT_EVERY_SECONDS,
  KRAKEN_WOUND_HEAL_PER_SECOND,
  VILLAGE_PATROL_RANGE_CELLS,
  roundBroadcastCell,
  roundBroadcastPosition,
  type BoatState,
} from '../protocol.ts';

export interface BoatWorld {
  readonly worldSize: number;
  heightAt(x: number, y: number): number;
  isCellUnlocked(x: number, y: number): boolean;
}

function isUnlockedCellInWorld(world: BoatWorld, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= world.worldSize || y >= world.worldSize) return false;
  return world.isCellUnlocked(x, y);
}

export interface Village {
  readonly x: number;
  readonly y: number;
  rebuildSeconds: number;
}

export interface Boat {
  readonly id: number;
  readonly homeX: number;
  readonly homeY: number;
  x: number;
  y: number;
  heading: number;
  fighting: boolean;
}

export interface KrakenTarget {
  readonly x: number;
  readonly y: number;
}

export const BOAT_PERSONAL_SPACE_CELLS = cellsAcross(0.5);

/** Formation stations follow the flagship every 16 route cells. */
const FLEET_HOP_LENGTH_CELLS = 16;

// Reserve enough work to expand and refine an unobstructed patrol span for individual approaches.
const APPROACH_STEPS_PER_TICK = 2 * Math.ceil(SQUADRON_LEG_LENGTH_CELLS / CHUNK_SIZE);
// A patrol can detour on either side of the direct path.
const LEG_STEPS_PER_TICK = 2 * APPROACH_STEPS_PER_TICK;
const CHART_STEPS_PER_TICK = LEG_STEPS_PER_TICK + APPROACH_STEPS_PER_TICK;
// Patrol legs may detour up to twice their direct length before trying another spoke.
const PATROL_DETOUR_MARGIN_CELLS = SQUADRON_LEG_LENGTH_CELLS / 2;

/** Lattice spacing between station slots around a fleet hop. Rank 0 is the
 * flagship on the hop; the rest fan out instead of stacking. */
const FLEET_FORMATION_SPACING_CELLS = 3 * BOAT_PERSONAL_SPACE_CELLS;

/** Snap radius for chain points and slots: hops land on the nearest sailable
 * cell nearby, so peninsula legs still aim at water. */
const FLEET_SNAP_RADIUS_CELLS = 12;

/** Cohesion margin: members ahead slow down, the flagship waits for
 * stragglers. Never zero — a full hold is a freeze no timeout clears. */
const FLEET_COHESION_MARGIN_CELLS = 24;

/** Floor under the cohesion slowdown: a fleet slows together, never to zero. */
const FLEET_COHESION_MIN_FACTOR = 0.25;

function cohesionSlowdown(offsetCells: number): number {
  if (offsetCells <= FLEET_COHESION_MARGIN_CELLS) return 1;
  if (offsetCells >= FLEET_COHESION_MARGIN_CELLS * 2) return 0;
  return 1 - (offsetCells - FLEET_COHESION_MARGIN_CELLS) / FLEET_COHESION_MARGIN_CELLS;
}

/** Speed factor keeping a fleet together: leaders ease off for stragglers
 * and vice versa. Slows stuck boats' fleets, never freezes them. */
function fleetCohesion(boat: Boat, squadronId: number, goalX: number, goalY: number): number {
  const members = squadronMembers(squadronId);
  if (members.length < 2) return 1;
  const flagship = boatPosition(members[0]);
  if (flagship === null) return 1;
  let dx = goalX - flagship.x;
  let dy = goalY - flagship.y;
  let length = Math.hypot(dx, dy);
  if (length <= 0) {
    dx = boat.x - flagship.x;
    dy = boat.y - flagship.y;
    length = Math.hypot(dx, dy);
    if (length <= 0) return 1;
  }
  dx /= length;
  dy /= length;
  if (boat.id === members[0]) {
    let worstBehind = 0;
    for (const id of members) {
      if (id === boat.id) continue;
      const pos = boatPosition(id);
      if (pos === null) continue;
      const behind = -((pos.x - flagship.x) * dx + (pos.y - flagship.y) * dy);
      if (behind > worstBehind) worstBehind = behind;
    }
    return cohesionSlowdown(worstBehind);
  }
  const ahead = (boat.x - flagship.x) * dx + (boat.y - flagship.y) * dy;
  return cohesionSlowdown(ahead);
}

interface FleetChain {
  flagshipId: number;
  legX: number;
  legY: number;
  passage: Passage;
  points: Waypoint[];
  index: number;
  memberHops: Map<number, number>;
  stalled: boolean;
}

const fleetChains = new Map<number, FleetChain>();
let legCursor = 0;
let sailCursor = 0;
let chart: SeaChart | null = null;

const BOAT_LOOKAHEAD_SECONDS = 1;

const BOAT_HULL_LENGTH_CELLS = cellsAcross(BOAT_AUTHORED_HULL_LENGTH_WORLD_UNITS * BOAT_DRAW_SCALE);

const BOAT_TURN_RADIUS_HULL_LENGTHS = 2;

const BOAT_TIGHTEST_TURN_RADIUS_CELLS = BOAT_HULL_LENGTH_CELLS / 2;

export const BOAT_TURN_RADIANS_PER_SECOND =
  BOAT_SPEED_CELLS_PER_SECOND / (BOAT_TURN_RADIUS_HULL_LENGTHS * BOAT_HULL_LENGTH_CELLS);

const STRIDE_FULL_WAY_CONE_RADIANS = Math.PI / 4;
const STRIDE_MIN_WAY_CONE_RADIANS = (3 * Math.PI) / 4;
const STRIDE_FULL_FRACTION = 1;
const STRIDE_MIN_FRACTION = 0.25;

function strideFactorFor(misalignmentRadians: number): number {
  if (misalignmentRadians <= STRIDE_FULL_WAY_CONE_RADIANS) return STRIDE_FULL_FRACTION;
  if (misalignmentRadians >= STRIDE_MIN_WAY_CONE_RADIANS) return STRIDE_MIN_FRACTION;
  const coneSpan = STRIDE_MIN_WAY_CONE_RADIANS - STRIDE_FULL_WAY_CONE_RADIANS;
  const dropSpan = STRIDE_FULL_FRACTION - STRIDE_MIN_FRACTION;
  return STRIDE_FULL_FRACTION - dropSpan * ((misalignmentRadians - STRIDE_FULL_WAY_CONE_RADIANS) / coneSpan);
}

const BOAT_HULL_DEPTH = 0.2 * BOAT_DRAW_SCALE;

const BOAT_WATERLINE_BITE = 0.55;

export const BOAT_DRAFT_HEIGHT_UNITS = Math.floor(
  ((BOAT_HULL_DEPTH * BOAT_WATERLINE_BITE) * MAX_HEIGHT) / MAX_RELIEF_WORLD_UNITS,
);

export const HULL_PROFILE = navigableWaterProfile(BOAT_DRAFT_HEIGHT_UNITS);

const BOAT_HULL_BEAM = 0.34 * BOAT_DRAW_SCALE;

export const BOAT_BEAM_CLEARANCE_CELLS = Math.ceil((BOAT_HULL_BEAM / 2) * WORLD_UNIT_CELLS);

export const BOAT_TURN_CLEARANCE_CELLS = Math.ceil(Math.hypot(
  BOAT_HULL_LENGTH_CELLS / 2,
  (BOAT_HULL_BEAM / 2) * WORLD_UNIT_CELLS,
));

export function isHullPose(
  world: BoatWorld,
  eroded: TerrainSampler,
  x: number,
  y: number,
  heading: number,
): boolean {
  const halfLength = BOAT_HULL_LENGTH_CELLS / 2;
  const halfBeam = (BOAT_HULL_BEAM / 2) * WORLD_UNIT_CELLS;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const clear = (px: number, py: number) =>
    isUnlockedCellInWorld(world, Math.floor(px), Math.floor(py)) &&
    sharedIsWalkableCell(eroded, HULL_PROFILE, px, py);
  return clear(x, y) &&
    clear(x + cos * halfLength, y + sin * halfLength) &&
    clear(x - cos * halfLength, y - sin * halfLength) &&
    clear(x - sin * halfBeam, y + cos * halfBeam) &&
    clear(x + sin * halfBeam, y - cos * halfBeam);
}

const HULL_SEA_ROOM_CELLS = BOAT_HULL_LENGTH_CELLS / 4;

function isManoeuvrablePose(
  world: BoatWorld,
  eroded: TerrainSampler,
  x: number,
  y: number,
  heading: number,
  roomCells: number = HULL_SEA_ROOM_CELLS,
): boolean {
  if (!isHullPose(world, eroded, x, y, heading)) return false;
  const dx = Math.cos(heading) * roomCells;
  const dy = Math.sin(heading) * roomCells;
  return (
    isHullPose(world, eroded, x + dx, y + dy, heading) ||
    isHullPose(world, eroded, x - dx, y - dy, heading)
  );
}

const STATION_MARGIN_TICKS = 1;

export function boatStationRadiusCells(dt: number): number {
  return BOAT_ENGAGEMENT_RANGE_CELLS - BOAT_SPEED_CELLS_PER_SECOND * dt * STATION_MARGIN_TICKS;
}

function slotSpacingRadians(stationRadiusCells: number): number {
  return (3 * BOAT_PERSONAL_SPACE_CELLS) / stationRadiusCells;
}

function slotCountFor(stationRadiusCells: number): number {
  return Math.max(1, Math.floor((2 * Math.PI) / slotSpacingRadians(stationRadiusCells)));
}

const HOME_BERTH_CLEARANCE_CELLS = 3 * BOAT_PERSONAL_SPACE_CELLS;

const MOORINGS_SURVEYED_PER_VILLAGE = 2 * BOATS_PER_VILLAGE;

const BERTH_STANDOFF_CELLS =
  cellsAcross(HARBOUR_INSHORE_BAND_WORLD_UNITS) +
  BOAT_HULL_LENGTH_CELLS / 2 +
  BOAT_PERSONAL_SPACE_CELLS;

const BERTH_SEARCH_RADIUS_CELLS = COASTAL_SEARCH_RADIUS_CELLS + Math.ceil(BERTH_STANDOFF_CELLS);

const REPLAN_GOAL_DRIFT_CELLS = 2 * BOAT_PERSONAL_SPACE_CELLS;

const BOAT_STUCK_SECONDS = 8;

export const BOAT_AIM_AHEAD_CELLS = Math.ceil(2 * BOAT_HULL_LENGTH_CELLS);

const KRAKEN_BODY_RADIUS_CELLS = cellsAcross(7) / 2;

interface Voyage {
  passage: Passage;
  routeIndex: number;
  slot: number | null;
  slotList: BerthList;
  noProgressSeconds: number;
  bestRange: number;
  bestAngle: number;
}

type BerthList = 'station' | 'home' | 'squadron';

const voyages = new Map<number, Voyage>();

function stickySlotIn(boatId: number, list: BerthList): number | null {
  const voyage = voyages.get(boatId);
  if (voyage === undefined || voyage.slotList !== list) return null;
  return voyage.slot;
}

function dropVoyage(id: number): void {
  voyages.delete(id);
}

const villages = new Map<string, Village>();
let boats: Boat[] = [];
let nextBoatId = 1;

// Include the berth, manoeuvring probe, end of the hull and its clearance disc.
const SURVEY_REACH = BERTH_SEARCH_RADIUS_CELLS +
  Math.ceil(HULL_SEA_ROOM_CELLS + BOAT_HULL_LENGTH_CELLS / 2) + BOAT_BEAM_CLEARANCE_CELLS;

interface Shipyard {
  launch: KrakenTarget | null;
  moorings: readonly KrakenTarget[];
  dirty: boolean;
  afloat: number;
}

const shipyards = new Map<string, Shipyard>();

function unsurveyedShipyard(): Shipyard {
  return { launch: null, moorings: [], dirty: true, afloat: 0 };
}

export function resurveyAllShipyards(): void {
  chart = null;
  fleetChains.clear();
  voyages.clear();
  for (const shipyard of shipyards.values()) shipyard.dirty = true;
}

export function resurveyShipyardsNear(diff: readonly RouteCell[]): void {
  if (diff.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const cell of diff) {
    if (cell.x < minX) minX = cell.x;
    if (cell.x > maxX) maxX = cell.x;
    if (cell.y < minY) minY = cell.y;
    if (cell.y > maxY) maxY = cell.y;
  }

  chart?.invalidate(minX, minY, maxX, maxY);
  for (const [key, village] of villages) {
    if (village.x + SURVEY_REACH < minX || village.x - SURVEY_REACH > maxX ||
        village.y + SURVEY_REACH < minY || village.y - SURVEY_REACH > maxY) continue;
    const shipyard = shipyards.get(key);
    if (shipyard) shipyard.dirty = true;
  }
}

let krakenWounds = 0;
let sinceLastSinking = 0;

const pendingWinds: ParsedStormDamage[] = [];

const villageKey = (x: number, y: number): string => `${x},${y}`;

export function resetFleet(): void {
  resetSquadrons();
  villages.clear();
  shipyards.clear();
  voyages.clear();
  fleetChains.clear();
  boats = [];
  nextBoatId = 1;
  chart = null;
  legCursor = 0;
  sailCursor = 0;
  krakenWounds = 0;
  sinceLastSinking = 0;
  pendingWinds.length = 0;
}

export function livingBoats(): readonly Boat[] {
  return boats;
}
export function villageCount(): number {
  return villages.size;
}
export function currentKrakenWounds(): number {
  return krakenWounds;
}
export function nextBoatIdValue(): number {
  return nextBoatId;
}

export function rememberVillage(x: number, y: number): void {
  const key = villageKey(x, y);
  if (villages.has(key)) return;
  villages.set(key, { x, y, rebuildSeconds: 0 });
  shipyards.set(key, unsurveyedShipyard());
}

export function forgetVillage(x: number, y: number): void {
  if (!villages.delete(villageKey(x, y))) return;
  shipyards.delete(villageKey(x, y));
  const scuttled = boats.filter((boat) => boat.homeX !== x || boat.homeY !== y);
  for (const boat of boats) {
    if (boat.homeX === x && boat.homeY === y) dropVoyage(boat.id);
  }
  boats = scuttled;
}

export function reconcileVillages(standing: readonly KrakenTarget[]): void {
  const present = new Set(standing.map((cell) => villageKey(cell.x, cell.y)));
  for (const village of villages.values()) {
    if (!present.has(villageKey(village.x, village.y))) forgetVillage(village.x, village.y);
  }
  for (const cell of standing) rememberVillage(cell.x, cell.y);
}

export function isSailable(world: BoatWorld, cellX: number, cellY: number): boolean {
  const x = Math.floor(cellX);
  const y = Math.floor(cellY);
  if (!isUnlockedCellInWorld(world, x, y)) return false;
  return sharedIsWalkableCell(world, OPEN_WATER_PROFILE, x, y);
}

const COASTAL_DISC: ReadonlyArray<readonly [number, number]> = (() => {
  const threshold = COASTAL_SEARCH_RADIUS_CELLS * (COASTAL_SEARCH_RADIUS_CELLS - 1);
  const offsets: Array<readonly [number, number]> = [];
  for (let dy = -COASTAL_SEARCH_RADIUS_CELLS; dy <= COASTAL_SEARCH_RADIUS_CELLS; dy++) {
    for (let dx = -COASTAL_SEARCH_RADIUS_CELLS; dx <= COASTAL_SEARCH_RADIUS_CELLS; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (dx * dx + dy * dy < threshold) offsets.push([dx, dy]);
    }
  }
  offsets.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  return offsets;
})();

const BERTH_DISC: ReadonlyArray<readonly [number, number]> = (() => {
  const threshold = BERTH_SEARCH_RADIUS_CELLS * (BERTH_SEARCH_RADIUS_CELLS - 1);
  const offsets: Array<readonly [number, number]> = [];
  for (let dy = -BERTH_SEARCH_RADIUS_CELLS; dy <= BERTH_SEARCH_RADIUS_CELLS; dy++) {
    for (let dx = -BERTH_SEARCH_RADIUS_CELLS; dx <= BERTH_SEARCH_RADIUS_CELLS; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (dx * dx + dy * dy < threshold) offsets.push([dx, dy]);
    }
  }
  offsets.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  return offsets;
})();

export function launchCell(world: BoatWorld, village: Village): KrakenTarget | null {
  let nearest: KrakenTarget | null = null;
  let found = 0;
  for (const [dx, dy] of COASTAL_DISC) {
    const x = village.x + dx;
    const y = village.y + dy;
    if (!isSailable(world, x, y)) continue;
    found++;
    if (nearest === null) nearest = { x, y };
    if (found >= COASTAL_MIN_WATER_CELLS) return nearest;
  }
  return null;
}

function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function launchBerth(
  village: Village,
  occupied: readonly Occupant[],
): KrakenTarget | null {
  const moorings = shipyards.get(villageKey(village.x, village.y))?.moorings ?? [];
  for (const mooring of moorings) {
    if (!isClearOfFleet(mooring.x, mooring.y, occupied)) continue;
    return { x: mooring.x, y: mooring.y };
  }
  return null;
}

function isClearOfFleet(x: number, y: number, occupied: readonly Occupant[]): boolean {
  for (const berth of occupied) {
    const clearance = BOAT_PERSONAL_SPACE_CELLS + berth.radiusCells;
    const dx = x - berth.x;
    const dy = y - berth.y;
    if (dx * dx + dy * dy < clearance * clearance) return false;
  }
  return true;
}

function fleetBerths(): Occupant[] {
  return boats.map((boat) => ({
    x: boat.x,
    y: boat.y,
    radiusCells: BOAT_PERSONAL_SPACE_CELLS,
  }));
}

function tallyFleetHomes(): void {
  for (const shipyard of shipyards.values()) shipyard.afloat = 0;
  for (const boat of boats) {
    const shipyard = shipyards.get(villageKey(boat.homeX, boat.homeY));
    if (shipyard !== undefined) shipyard.afloat++;
  }
}

function surveyedLaunch(
  world: BoatWorld,
  village: Village,
  shipyard: Shipyard,
  eroded: TerrainSampler,
): void {
  shipyard.dirty = false;
  shipyard.launch = launchCell(world, village);
  const launch = shipyard.launch;
  if (!launch) {
    shipyard.moorings = [];
    return;
  }
  const dx = launch.x - village.x;
  const dy = launch.y - village.y;
  const shoreCells = Math.sqrt(dx * dx + dy * dy);
  const moorings: KrakenTarget[] = [];
  const inshore: KrakenTarget[] = [];
  const berthFloorCells = shoreCells + BERTH_STANDOFF_CELLS;
  for (const [dx, dy] of BERTH_DISC) {
    const x = village.x + dx;
    const y = village.y + dy;
    if (!isSailable(world, x, y)) continue;
    const beyondStandoff = Math.sqrt(dx * dx + dy * dy) >= berthFloorCells;
    const zone = beyondStandoff ? moorings : inshore;
    if (zone.length >= MOORINGS_SURVEYED_PER_VILLAGE) continue;
    const faceHome = Math.atan2(village.y - y, village.x - x);
    const clearOfTaken = zone.every((berth) => {
      const dxb = x - berth.x;
      const dyb = y - berth.y;
      return dxb * dxb + dyb * dyb >= HOME_BERTH_CLEARANCE_CELLS * HOME_BERTH_CLEARANCE_CELLS;
    });
    if (clearOfTaken && isManoeuvrablePose(world, eroded, x, y, faceHome)) {
      zone.push({ x, y });
    }
    if (moorings.length >= MOORINGS_SURVEYED_PER_VILLAGE) break;
  }

  shipyard.moorings = moorings.length > 0 ? moorings : inshore;
}

/** Deterministic 1-or-0 launch quota per village (average 0.5): the hash is
 * stable across ticks and reboots, so the same villages always host boats. */
function villageBoatQuota(homeX: number, homeY: number): number {
  return hashCell(homeX, homeY) % 2 === 0 ? 1 : 0;
}

function scuttleSurplus(homeX: number, homeY: number, surplus: number): void {
  const doomed = boats
    .filter((boat) => boat.homeX === homeX && boat.homeY === homeY)
    .sort((a, b) => b.id - a.id)
    .slice(0, surplus);
  const gone = new Set(doomed.map((boat) => boat.id));
  for (const id of gone) dropVoyage(id);
  boats = boats.filter((boat) => !gone.has(boat.id));
}

export function advanceShipyards(world: BoatWorld, dt: number): void {
  tallyFleetHomes();
  let eroded: TerrainSampler | undefined;

  for (const [key, village] of villages) {
    const shipyard = shipyards.get(key);
    if (shipyard === undefined) continue;

    const quota = villageBoatQuota(village.x, village.y);
    if (shipyard.afloat > quota) {
      scuttleSurplus(village.x, village.y, shipyard.afloat - quota);
      shipyard.afloat = quota;
      village.rebuildSeconds = 0;
      continue;
    }

    if (quota === 0) {
      village.rebuildSeconds = 0;
      continue;
    }
    if (shipyard.dirty) {
      eroded ??= withCachedClearance(world, BOAT_BEAM_CLEARANCE_CELLS);
      surveyedLaunch(world, village, shipyard, eroded);
    }
    if (shipyard.afloat >= quota || shipyard.launch === null) {
      village.rebuildSeconds = 0;
      continue;
    }
    village.rebuildSeconds += dt;
    if (village.rebuildSeconds < BOAT_REBUILD_SECONDS) continue;

    const berth = launchBerth(village, fleetBerths());
    if (berth === null) continue;

    village.rebuildSeconds -= BOAT_REBUILD_SECONDS;
    shipyard.afloat++;
    boats.push({
      id: nextBoatId++,
      homeX: village.x,
      homeY: village.y,
      x: berth.x,
      y: berth.y,
      heading: Math.atan2(berth.y - village.y, berth.x - village.x),
      fighting: false,
    });
  }
}

/** A kraken within patrol range of a village is answered by the nearest
 * fleet. Boats it sits on fight back regardless. */
function krakenNearVillage(kraken: KrakenTarget): boolean {
  for (const village of villages.values()) {
    if (distance(village.x, village.y, kraken.x, kraken.y) <= VILLAGE_PATROL_RANGE_CELLS) {
      return true;
    }
  }
  return false;
}

/** Nearest live squadron to a point, by flagship position (ties: lower id). */
function nearestSquadronTo(x: number, y: number): number | null {
  let best: number | null = null;
  let bestSquared = Infinity;
  for (const squadronId of squadronIds()) {
    const members = squadronMembers(squadronId);
    if (members.length === 0) continue;
    const flagship = boats.find((boat) => boat.id === members[0]);
    if (flagship === undefined) continue;
    const dx = flagship.x - x;
    const dy = flagship.y - y;
    const squared = dx * dx + dy * dy;
    if (squared < bestSquared) {
      bestSquared = squared;
      best = squadronId;
    }
  }
  return best;
}

export interface FleetOutcome {
  readonly routed: boolean;
  readonly sunk: readonly number[];
}

const NOTHING_HAPPENED: FleetOutcome = { routed: false, sunk: [] };

interface StationGoal {
  readonly x: number;
  readonly y: number;
  readonly standoff: number;
  readonly slot: number | null;
}

function assignStationGoals(
  world: BoatWorld,
  eroded: TerrainSampler,
  kraken: KrakenTarget | null,
  stationRadius: number,
): Map<number, StationGoal> {
  const goals = new Map<number, StationGoal>();
  if (kraken === null) return goals;
  // Boats answering the kraken: those it sits on, plus the whole nearest
  // fleet when a village is threatened. Fleets answer as fleets.
  const answering = new Set<number>();
  for (let index = 0; index < boats.length; index++) {
    if (
      distance(boats[index].x, boats[index].y, kraken.x, kraken.y) <=
      BOAT_ENGAGEMENT_RANGE_CELLS
    ) {
      answering.add(index);
    }
  }
  if (krakenNearVillage(kraken)) {
    const responder = nearestSquadronTo(kraken.x, kraken.y);
    if (responder !== null) {
      const wanted = new Set(squadronMembers(responder));
      for (let index = 0; index < boats.length; index++) {
        if (wanted.has(boats[index].id)) answering.add(index);
      }
    }
  }
  if (answering.size === 0) return goals;
  const slots = slotCountFor(stationRadius);
  const taken = new Set<number>();
  const pointOf = (slot: number): { x: number; y: number } => {
    const angle = (slot / slots) * 2 * Math.PI;
    return {
      x: kraken.x + Math.cos(angle) * stationRadius,
      y: kraken.y + Math.sin(angle) * stationRadius,
    };
  };
  const poseOf = (slot: number): { x: number; y: number } | null => {
    const { x, y } = pointOf(slot);
    const faceKraken = Math.atan2(kraken.y - y, kraken.x - x);
    return isManoeuvrablePose(world, eroded, x, y, faceKraken) ? { x, y } : null;
  };
  for (let index = 0; index < boats.length; index++) {
    const boat = boats[index];
    if (!answering.has(index)) continue;
    const prev = stickySlotIn(boat.id, 'station');
    if (prev !== null && prev < slots && !taken.has(prev)) {
      const pose = poseOf(prev);
      taken.add(prev);
      if (pose !== null) {
        goals.set(index, { x: pose.x, y: pose.y, standoff: 0, slot: prev });
        continue;
      }
    }
    const bearing = Math.atan2(boat.y - kraken.y, boat.x - kraken.x);
    const base = ((Math.round((bearing / (2 * Math.PI)) * slots) % slots) + slots) % slots;
    let seated = false;
    for (let k = 0; k < slots; k++) {
      const off = k === 0 ? 0 : k % 2 === 1 ? (k + 1) / 2 : -(k / 2);
      const slot = (((base + off) % slots) + slots) % slots;
      if (taken.has(slot)) continue;
      taken.add(slot);
      const pose = poseOf(slot);
      if (pose === null) continue;
      goals.set(index, { x: pose.x, y: pose.y, standoff: 0, slot });
      seated = true;
      break;
    }
    if (!seated) {
      goals.set(index, { x: kraken.x, y: kraken.y, standoff: stationRadius, slot: null });
    }
  }
  return goals;
}

function homeBerthFor(
  index: number,
  atSea: ReadonlyMap<number, StationGoal>,
  taken: KrakenTarget[],
): StationGoal | null {
  const boat = boats[index];
  if (atSea.has(index)) return null;
  const key = villageKey(boat.homeX, boat.homeY);
  const moorings = shipyards.get(key)?.moorings ?? [];
  if (moorings.length === 0) {
    return { x: boat.homeX, y: boat.homeY, standoff: 0, slot: null };
  }
  const isFree = (berth: KrakenTarget): boolean =>
    taken.every((held) => {
      const dx = berth.x - held.x;
      const dy = berth.y - held.y;
      return dx * dx + dy * dy >= HOME_BERTH_CLEARANCE_CELLS * HOME_BERTH_CLEARANCE_CELLS;
    });
  const prev = stickySlotIn(boat.id, 'home');
  if (prev !== null && prev >= 0 && prev < moorings.length && isFree(moorings[prev])) {
    taken.push(moorings[prev]);
    const berth = moorings[prev];
    return { x: berth.x, y: berth.y, standoff: 0, slot: prev };
  }
  let k = 0;
  for (let j = 0; j < index; j++) {
    if (boats[j].homeX === boat.homeX && boats[j].homeY === boat.homeY) k++;
  }
  if (k >= moorings.length) {
    const berth = moorings[moorings.length - 1];
    return { x: berth.x, y: berth.y, standoff: HOME_BERTH_CLEARANCE_CELLS, slot: null };
  }
  for (let n = 0; n < moorings.length; n++) {
    const off = n === 0 ? 0 : n % 2 === 1 ? (n + 1) / 2 : -(n / 2);
    const slot = k + off;
    if (slot < 0 || slot >= moorings.length || !isFree(moorings[slot])) continue;
    taken.push(moorings[slot]);
    const berth = moorings[slot];
    return { x: berth.x, y: berth.y, standoff: 0, slot };
  }
  const berth = moorings[moorings.length - 1];
  return { x: berth.x, y: berth.y, standoff: HOME_BERTH_CLEARANCE_CELLS, slot: null };
}

function assignHomeBerths(
  station: ReadonlyMap<number, StationGoal>,
  cruising: ReadonlyMap<number, StationGoal>,
): Map<number, StationGoal> {
  const goals = new Map<number, StationGoal>();
  const taken: KrakenTarget[] = [];
  const atSea = new Map<number, StationGoal>([...station, ...cruising]);
  for (let index = 0; index < boats.length; index++) {
    const goal = homeBerthFor(index, atSea, taken);
    if (goal !== null) goals.set(index, goal);
  }
  return goals;
}

const SQUADRON_LEG_SHORTEN_STEP_CELLS = BOAT_HULL_LENGTH_CELLS;

const FULL_TURN_RADIANS = 2 * Math.PI;

let routeLogCooldownMs = 0;
const ROUTE_LOG_INTERVAL_MS = 10_000;

function squadronNavigator(
  world: BoatWorld,
  eroded: TerrainSampler,
): SquadronNavigator {
  return {
    legFrom(
      fromX: number,
      fromY: number,
      seed: number,
      attempt: number,
    ): SquadronWaypoint | null {
      const spoke = (seed + attempt) % SQUADRON_WAYPOINT_ATTEMPTS;
      const bearing = (spoke * FULL_TURN_RADIANS) / SQUADRON_WAYPOINT_ATTEMPTS;
      const dx = Math.cos(bearing);
      const dy = Math.sin(bearing);
      for (
        let reach = SQUADRON_LEG_LENGTH_CELLS;
        reach >= SQUADRON_LEG_MIN_LENGTH_CELLS;
        reach -= SQUADRON_LEG_SHORTEN_STEP_CELLS
      ) {
        const x = fromX + dx * reach;
        const y = fromY + dy * reach;
        if (!isManoeuvrablePose(world, eroded, x, y, bearing)) continue;
        return { x, y };
      }
      return null;
    },
  };
}

function villageRanks(): number[] {
  const seen = new Map<string, number>();
  const ranks: number[] = [];
  for (const boat of boats) {
    const key = villageKey(boat.homeX, boat.homeY);
    const rank = seen.get(key) ?? 0;
    ranks.push(rank);
    seen.set(key, rank + 1);
  }
  return ranks;
}

function patrolChain(chart: SeaChart, flagship: SquadronBoat, leg: Waypoint): FleetChain {
  return {
    flagshipId: flagship.id,
    legX: leg.x,
    legY: leg.y,
    passage: new Passage(chart, flagship, leg, PATROL_DETOUR_MARGIN_CELLS),
    points: [],
    index: 0,
    memberHops: new Map(),
    stalled: false,
  };
}

function assignFleetGoals(
  world: BoatWorld,
  dt: number,
  chart: SeaChart,
  pool: SearchPool,
  kraken: KrakenTarget | null,
  stationRadius: number,
): { squadronGoals: Map<number, StationGoal>; goals: Map<number, StationGoal> } {
  const ranks = villageRanks();
  const candidates: SquadronBoat[] = [];
  const indexOfBoat = new Map<number, number>();
  for (let index = 0; index < boats.length; index++) {
    const boat = boats[index];
    if (ranks[index] < HOME_GUARD_BOATS_PER_VILLAGE) continue;
    candidates.push({
      id: boat.id,
      x: boat.x,
      y: boat.y,
      homeX: boat.homeX,
      homeY: boat.homeY,
    });
    indexOfBoat.set(boat.id, index);
  }
  const nav = squadronNavigator(world, chart.beam);
  const waypoints = advanceSquadrons(candidates, nav, dt);
  // Dispatch uses the newly formed crews and takes precedence over planning a patrol.
  const goals = assignStationGoals(world, chart.beam, kraken, stationRadius);
  const positionOf = new Map<number, SquadronBoat>();
  for (const boat of candidates) positionOf.set(boat.id, boat);
  const liveSquadrons = new Set<number>();
  for (const boatId of waypoints.keys()) {
    const squadronId = squadronOf(boatId);
    if (squadronId !== null) liveSquadrons.add(squadronId);
  }
  for (const squadronId of [...fleetChains.keys()]) {
    if (!liveSquadrons.has(squadronId)) fleetChains.delete(squadronId);
  }
  const hops = new Map<number, SquadronWaypoint>();
  const ids = [...liveSquadrons].sort((a, b) => a - b);
  let planned = false;
  const first = legCursor;
  for (let i = 0; i < ids.length; i++) {
    const index = (first + i) % ids.length;
    const squadronId = ids[index];
    const flagship = positionOf.get(squadronMembers(squadronId)[0]);
    if (!flagship) continue;
    const leg = waypoints.get(flagship.id);
    if (!leg) continue;
    if (goals.has(indexOfBoat.get(flagship.id)!)) {
      fleetChains.delete(squadronId);
      hops.set(squadronId, flagship);
      continue;
    }
    if (squadronPhase(squadronId) === 'mustering') {
      hops.set(squadronId, leg);
      continue;
    }
    let chain = fleetChains.get(squadronId);
    if (!chain || chain.flagshipId !== flagship.id || chain.legX !== leg.x ||
        chain.legY !== leg.y || chain.passage.stale) {
      chain = patrolChain(chart, flagship, leg);
      fleetChains.set(squadronId, chain);
    }
    if ((chain.stalled || !chain.passage.cells) && !planned) {
      planned = true;
      const slice = { remaining: LEG_STEPS_PER_TICK };
      for (let attempt = 0; attempt < SQUADRON_WAYPOINT_ATTEMPTS && slice.remaining > 0; attempt++) {
        if (chain.stalled || chain.passage.cells === null) {
          const fresh = replanSquadronLeg(squadronId, flagship, flagship, nav);
          if (!fresh) break;
          chain = patrolChain(chart, flagship, fresh);
          fleetChains.set(squadronId, chain);
        }
        chain.passage.advance(slice);
        if (chain.passage.cells !== null) break;
      }
      pool.remaining -= LEG_STEPS_PER_TICK - slice.remaining;
      const cells = chain.passage.cells;
      if (cells) {
        for (let j = FLEET_HOP_LENGTH_CELLS; j < cells.length - 1; j += FLEET_HOP_LENGTH_CELLS) {
          chain.points.push(cellCentre(cells[j]));
        }
        chain.points.push(cellCentre(cells[cells.length - 1]));
      }
      // Keep the slot until an in-progress search finishes so one fleet departs instead of stalling all.
      legCursor = chain.passage.cells === undefined ? index : index + 1;
    }
    if (!chain.points.length) {
      // Preserve squadron membership while a search is pending, without publishing an unverified hop.
      hops.set(squadronId, flagship);
      continue;
    }
    while (chain.index < chain.points.length - 1) {
      const hop = chain.points[chain.index];
      const voyage = voyages.get(flagship.id);
      const passed = chain.passage.direct
        ? (flagship.x - hop.x) * (chain.legX - hop.x) + (flagship.y - hop.y) * (chain.legY - hop.y) >= 0
        : voyage?.passage === chain.passage && voyage.routeIndex >= (chain.index + 1) * FLEET_HOP_LENGTH_CELLS;
      if (!passed && distance(flagship.x, flagship.y, hop.x, hop.y) > SQUADRON_MUSTER_RADIUS_CELLS) break;
      chain.index++;
    }
    hops.set(squadronId, chain.points[chain.index]);
  }
  const squadronGoals = new Map<number, StationGoal>();
  for (const boatId of waypoints.keys()) {
    const squadronId = squadronOf(boatId);
    const hop = squadronId === null ? undefined : hops.get(squadronId);
    if (hop === undefined) continue;
    const index = indexOfBoat.get(boatId);
    if (index === undefined) continue;
    squadronGoals.set(index, { x: hop.x, y: hop.y, standoff: 0, slot: null });
  }
  return { squadronGoals, goals };
}

export { squadronCount, squadronMembers, squadronOf };

export function villageMoorings(homeX: number, homeY: number): readonly KrakenTarget[] {
  return shipyards.get(villageKey(homeX, homeY))?.moorings ?? [];
}

export function noteStormWind(damage: ParsedStormDamage): void {
  pendingWinds.push(damage);
}

function applyStormWind(world: BoatWorld, eroded: TerrainSampler): void {
  if (pendingWinds.length === 0) return;
  const winds = pendingWinds.splice(0, pendingWinds.length);

  for (const wind of winds) {
    for (const boat of boats) {
      const severity = severityAt(wind, boat.x, boat.y);
      if (severity <= 0) continue;
      const direction = tangentialWindAt(wind, boat.x, boat.y);
      if (direction === null) continue;

      const distance = severity * wind.durationSeconds * BOAT_WIND_PUSH_CELLS_PER_SEVERITY_SECOND;
      let travelled = 0;
      while (travelled < distance) {
        const hop = Math.min(BOAT_WIND_PUSH_STEP_CELLS, distance - travelled);
        const nextX = boat.x + direction.x * hop;
        const nextY = boat.y + direction.y * hop;
        if (!isHullPose(world, eroded, nextX, nextY, boat.heading)) break;
        boat.x = nextX;
        boat.y = nextY;
        travelled += hop;
      }
    }
  }
}

interface SailTick {
  world: BoatWorld;
  eroded: TerrainSampler;
  kraken: KrakenTarget | null;
  dt: number;
  step: number;
  lookahead: number;
  maxTurnRadians: number;
  stationRadius: number;
  chart: SeaChart;
  pool: SearchPool;
  krakenOccupant: Occupant | null;
  goals: Map<number, StationGoal>;
  squadronGoals: Map<number, StationGoal>;
  homeGoals: Map<number, StationGoal>;
}

function refloat(world: BoatWorld, eroded: TerrainSampler, boat: Boat, step: number): void {
  const originX = Math.floor(boat.x);
  const originY = Math.floor(boat.y);
  for (const [dx, dy] of COASTAL_DISC) {
    const { x: targetX, y: targetY } = cellCentre({ x: originX + dx, y: originY + dy });
    if (!isManoeuvrablePose(world, eroded, targetX, targetY, boat.heading)) continue;
    const range = distance(boat.x, boat.y, targetX, targetY);
    if (range <= step) {
      boat.x = targetX;
      boat.y = targetY;
    } else {
      boat.x += ((targetX - boat.x) / range) * step;
      boat.y += ((targetY - boat.y) / range) * step;
    }
    return;
  }
}

function sailBoat(tick: SailTick, index: number): void {
  const {
    world,
    eroded,
    kraken,
    dt,
    step,
    lookahead,
    maxTurnRadians,
    stationRadius,
    chart,
    pool,
    krakenOccupant,
    goals,
    squadronGoals,
    homeGoals,
  } = tick;
  const boat = boats[index];
  if (!isHullPose(world, eroded, boat.x, boat.y, boat.heading)) {
    boat.fighting = false;
    refloat(world, eroded, boat, step);
    voyages.delete(boat.id);
    return;
  }
  const station = goals.get(index);
  const target = station !== undefined && kraken !== null ? kraken : null;
  let goalX: number;
  let goalY: number;
  let standoff: number;
  let slotIndex: number | null;
  const squadron = target === null ? squadronGoals.get(index) : undefined;
  const slotList: BerthList =
    target !== null ? 'station' : squadron !== undefined ? 'squadron' : 'home';
  const squadronId = squadron !== undefined ? squadronOf(boat.id) : null;
  let squadronRank = 0;
  if (squadron !== undefined && squadronId !== null) {
    const rank = squadronMembers(squadronId).indexOf(boat.id);
    squadronRank = rank < 0 ? 0 : rank;
  }
  const chain = squadronId === null ? undefined : fleetChains.get(squadronId);
  if (chain && (chain.stalled || !chain.passage.cells)) {
    boat.fighting = false;
    return;
  }
  if (squadron !== undefined) {
    // The flagship follows the entire leg. Members steer to slots along the shared hops.
    const slotGoalFor = (anchor: Waypoint): Waypoint => {
      const slot = waypointForMember(anchor, squadronRank, FLEET_FORMATION_SPACING_CELLS);
      const berth =
        slot.x === anchor.x && slot.y === anchor.y
          ? slot
          : snapWaypointToWalkable(
              chart.turning,
              HULL_PROFILE,
              slot.x,
              slot.y,
              FLEET_SNAP_RADIUS_CELLS,
            );
      const clampedX = Math.min(Math.max(berth.x, CELL_CENTRE_OFFSET), world.worldSize - CELL_CENTRE_OFFSET);
      const clampedY = Math.min(Math.max(berth.y, CELL_CENTRE_OFFSET), world.worldSize - CELL_CENTRE_OFFSET);
      if (!canProceedAlong(eroded, HULL_PROFILE, anchor.x, anchor.y, clampedX, clampedY)) {
        return { x: anchor.x, y: anchor.y };
      }
      return { x: clampedX, y: clampedY };
    };
    if (chain && squadronRank === 0) {
      goalX = chain.legX;
      goalY = chain.legY;
    } else if (chain && squadronRank > 0 && chain.points.length > 0) {
      const maxHop = Math.min(chain.index + 1, chain.points.length - 1);
      let memberIndex = Math.max(chain.index, chain.memberHops.get(boat.id) ?? chain.index);
      if (memberIndex > maxHop) memberIndex = maxHop;
      let memberGoal = slotGoalFor(chain.points[memberIndex]);
      if (
        memberIndex < maxHop &&
        distance(boat.x, boat.y, memberGoal.x, memberGoal.y) <= step
      ) {
        memberIndex++;
        memberGoal = slotGoalFor(chain.points[memberIndex]);
      }
      chain.memberHops.set(boat.id, memberIndex);
      goalX = memberGoal.x;
      goalY = memberGoal.y;
    } else {
      const memberGoal = slotGoalFor(squadron);
      goalX = memberGoal.x;
      goalY = memberGoal.y;
    }
    standoff = squadron.standoff;
    slotIndex = squadron.slot;
  } else if (target === null) {
    const home = homeGoals.get(index);
    goalX = home?.x ?? boat.homeX;
    goalY = home?.y ?? boat.homeY;
    standoff = home?.standoff ?? 0;
    slotIndex = home?.slot ?? null;
  } else {
    const slot = goals.get(index);
    goalX = slot?.x ?? target.x;
    goalY = slot?.y ?? target.y;
    standoff = slot?.standoff ?? stationRadius;
    slotIndex = slot?.slot ?? null;
  }
  const range = distance(boat.x, boat.y, goalX, goalY);
  const krakenRange =
    target === null ? Infinity : distance(boat.x, boat.y, target.x, target.y);

  boat.fighting = target !== null && krakenRange <= BOAT_ENGAGEMENT_RANGE_CELLS;

  const holdSlack = standoff === 0 ? step : target === null ? HOME_BERTH_CLEARANCE_CELLS : step;
  if (boat.fighting || range <= standoff + holdSlack) return;

  const patrol = squadronRank === 0 ? chain?.passage : undefined;
  let voyage = voyages.get(boat.id);
  // Keep a distant detour while the kraken moves. Refresh the station on final approach.
  const refresh = voyage && (target === null || voyage.passage.direct || voyage.passage.cells === null ||
    (voyage.passage.cells && voyage.routeIndex + BOAT_AIM_AHEAD_CELLS >= voyage.passage.cells.length));
  if (!voyage || voyage.slotList !== slotList || voyage.passage.stale ||
      (patrol && patrol !== voyage.passage) ||
      (refresh && distance(goalX, goalY, voyage.passage.goal.x, voyage.passage.goal.y) > REPLAN_GOAL_DRIFT_CELLS)) {
    voyage = {
      passage: patrol ?? new Passage(chart, boat, { x: goalX, y: goalY }),
      routeIndex: 0, slot: slotIndex, slotList, noProgressSeconds: 0, bestRange: range, bestAngle: Infinity,
    };
    voyages.set(boat.id, voyage);
  }
  voyage.slot = slotIndex;
  const passage = voyage.passage;
  if (!patrol) passage.advance(pool);
  const route = passage.cells;
  if (!route) return;
  const aim = passage.direct ? { x: goalX, y: goalY } :
    cellCentre(route[Math.min(voyage.routeIndex + BOAT_AIM_AHEAD_CELLS, route.length - 1)]);
  const aimBearing = Math.atan2(aim.y - boat.y, aim.x - boat.x);
  const misalignment = Math.abs(normalizeAngle(aimBearing - boat.heading));
  if (range < voyage.bestRange - step) {
    voyage.bestRange = range;
    voyage.noProgressSeconds = 0;
    voyage.bestAngle = misalignment;
  } else if (misalignment < voyage.bestAngle - maxTurnRadians) {
    voyage.bestAngle = misalignment;
    voyage.noProgressSeconds = 0;
  } else {
    voyage.noProgressSeconds += dt;
  }
  if (voyage.noProgressSeconds >= BOAT_STUCK_SECONDS) {
    voyages.delete(boat.id);
    if (patrol && chain) chain.stalled = true;
    return;
  }

  const advance = strideFactorFor(misalignment);
  let cohesion = 1;
  if (squadron !== undefined && squadronId !== null) {
    // Muster gathers at full speed: cohesion would only slow members down on
    // their way to the rendezvous. Cruising holds formation but never to
    // zero stride.
    if (squadronPhase(squadronId) === 'cruising') {
      cohesion = Math.max(
        fleetCohesion(boat, squadronId, goalX, goalY),
        FLEET_COHESION_MIN_FACTOR,
      );
    }
  }
  const stride = Math.min(step, range - standoff) * advance * cohesion;
  const turnThisTick = Math.min(maxTurnRadians, stride / BOAT_TIGHTEST_TURN_RADIUS_CELLS);
  const helm = {
    x: boat.x,
    y: boat.y,
    heading: boat.heading,
    route: passage.direct ? null : route,
    routeIndex: voyage.routeIndex,
  };
  const result = followRoute(eroded, HULL_PROFILE, helm, {
    stepCells: stride,
    lookaheadCells: lookahead,
    goalX,
    goalY,
    occupants: krakenOccupant === null ? undefined : [krakenOccupant],
    selfRadiusCells: BOAT_PERSONAL_SPACE_CELLS,
    permits: (x, y, heading) => isHullPose(world, eroded, x, y, heading),
    maxTurnRadians: turnThisTick,
    aimAheadCells: BOAT_AIM_AHEAD_CELLS,
    replanNodeBudget: 0,
    rejoinRadiusCells: BOAT_TURN_CLEARANCE_CELLS,
    aimTerrain: chart.turning,
  });
  boat.heading = helm.heading;
  boat.x = helm.x;
  boat.y = helm.y;
  voyage.routeIndex = helm.routeIndex;
  if (!passage.direct && result.progressed) voyage.noProgressSeconds = 0;
  if (result.replanned) {
    voyages.delete(boat.id);
    if (patrol && squadronId !== null) fleetChains.delete(squadronId);
  }
}

function resolveOverlaps(
  world: BoatWorld,
  eroded: TerrainSampler,
  kraken: KrakenTarget | null,
  step: number,
): void {
  const pushLeft = boats.map(() => step);
  const keepsEngagement = (boat: Boat, x: number, y: number): boolean => {
    if (kraken === null || !boat.fighting) return true;
    return distance(x, y, kraken.x, kraken.y) <= BOAT_ENGAGEMENT_RANGE_CELLS;
  };
  for (let i = 0; i < boats.length; i++) {
    for (let j = i + 1; j < boats.length; j++) {
      const lower = boats[i];
      const upper = boats[j];
      const dx = upper.x - lower.x;
      const dy = upper.y - lower.y;
      const clearance = 2 * BOAT_PERSONAL_SPACE_CELLS;
      if (dx * dx + dy * dy >= clearance * clearance) continue;
      const gap = Math.hypot(dx, dy);
      const bearing = gap > 0 ? Math.atan2(dy, dx) : 0;
      const overlap = clearance - gap;
      const crew = squadronOf(lower.id);
      const leader = crew !== null && crew === squadronOf(upper.id) && kraken === null
        ? squadronMembers(crew)[0] : null;
      const lowerShare = leader === lower.id ? 0 : leader === upper.id ? overlap : overlap / 2;
      const giveLower = Math.min(lowerShare, pushLeft[i]);
      if (giveLower > 0) {
        const x = lower.x - Math.cos(bearing) * giveLower;
        const y = lower.y - Math.sin(bearing) * giveLower;
        if (
          isHullPose(world, eroded, x, y, lower.heading) &&
          keepsEngagement(lower, x, y)
        ) {
          lower.x = x;
          lower.y = y;
          pushLeft[i] -= giveLower;
        }
      }
      const giveUpper = Math.min(overlap - lowerShare, pushLeft[j]);
      if (giveUpper > 0) {
        const x = upper.x + Math.cos(bearing) * giveUpper;
        const y = upper.y + Math.sin(bearing) * giveUpper;
        if (
          isHullPose(world, eroded, x, y, upper.heading) &&
          keepsEngagement(upper, x, y)
        ) {
          upper.x = x;
          upper.y = y;
          pushLeft[j] -= giveUpper;
        }
      }
    }
  }
}

export function advanceFleet(
  world: BoatWorld,
  kraken: KrakenTarget | null,
  dt: number,
): FleetOutcome {
  if (chart && chart.world !== world) resurveyAllShipyards();
  advanceShipyards(world, dt);

  if (!chart || chart.world !== world) {
    chart = new SeaChart(world, BOAT_DRAFT_HEIGHT_UNITS, BOAT_BEAM_CLEARANCE_CELLS, BOAT_TURN_CLEARANCE_CELLS);
  }
  const eroded = chart.beam;
  applyStormWind(world, eroded);
  const pool = { remaining: CHART_STEPS_PER_TICK };
  const step = BOAT_SPEED_CELLS_PER_SECOND * dt;
  const lookahead = BOAT_SPEED_CELLS_PER_SECOND * BOAT_LOOKAHEAD_SECONDS;
  const maxTurnRadians = BOAT_TURN_RADIANS_PER_SECOND * dt;
  const stationRadius = boatStationRadiusCells(dt);
  const krakenOccupant: Occupant | null =
    kraken === null
      ? null
      : { x: kraken.x, y: kraken.y, radiusCells: KRAKEN_BODY_RADIUS_CELLS };
  const { squadronGoals, goals } = assignFleetGoals(world, dt, chart, pool, kraken, stationRadius);
  const homeGoals = assignHomeBerths(goals, squadronGoals);

  const tick: SailTick = {
    world,
    eroded,
    kraken,
    dt,
    step,
    lookahead,
    maxTurnRadians,
    stationRadius,
    chart,
    pool,
    krakenOccupant,
    goals,
    squadronGoals,
    homeGoals,
  };

  let engaged = 0;
  const fleetSize = boats.length;
  for (let n = 0; n < fleetSize; n++) {
    const index = fleetSize === 0 ? 0 : (sailCursor + n) % fleetSize;
    sailBoat(tick, index);
    if (boats[index].fighting) engaged++;
  }
  if (fleetSize > 0) sailCursor = (sailCursor + 1) % fleetSize;

  resolveOverlaps(world, eroded, kraken, step);

  routeLogCooldownMs -= dt * 1000;
  if (isPerfLoggingEnabled() && routeLogCooldownMs <= 0) {
    routeLogCooldownMs += ROUTE_LOG_INTERVAL_MS;
    perfLogLine(
      `[tick] boats routes steps=${CHART_STEPS_PER_TICK - pool.remaining}/${CHART_STEPS_PER_TICK} ` +
        `boats=${boats.length} villages=${villages.size} squadrons=${squadronCount()} ` +
        `tiles=${chart.tileCount} pending=${[...voyages.values()].filter(v => v.passage.cells === undefined).length}`,
    );
  }

  if (kraken === null || engaged === 0) {
    krakenWounds = Math.max(0, krakenWounds - KRAKEN_WOUND_HEAL_PER_SECOND * dt);
    sinceLastSinking = 0;
    return NOTHING_HAPPENED;
  }

  krakenWounds += engaged * BOAT_WOUNDS_PER_SECOND * dt;

  const sunk: number[] = [];
  sinceLastSinking += dt;
  while (sinceLastSinking >= KRAKEN_SINKS_BOAT_EVERY_SECONDS) {
    sinceLastSinking -= KRAKEN_SINKS_BOAT_EVERY_SECONDS;
    let victim: Boat | null = null;
    let victimRange = Infinity;
    for (const boat of boats) {
      if (!boat.fighting) continue;
      const range = distance(boat.x, boat.y, kraken.x, kraken.y);
      if (range < victimRange) {
        victimRange = range;
        victim = boat;
      }
    }
    if (victim === null) break;
    sunk.push(victim.id);
    dropVoyage(victim.id);
    boats = boats.filter((boat) => boat !== victim);
  }

  if (krakenWounds >= KRAKEN_ROUT_WOUNDS) {
    krakenWounds = 0;
    sinceLastSinking = 0;
    return { routed: true, sunk };
  }
  return { routed: false, sunk };
}

const FIRE_REACH_CELLS = BOAT_PERSONAL_SPACE_CELLS;

export function burnableBoatAt(
  x: number,
  y: number,
  accepts?: (id: number) => boolean,
): { id: number; distanceCells: number } | null {
  const candidates = accepts === undefined ? boats : boats.filter((boat) => accepts(boat.id));
  const nearest = nearestWithinReach(candidates, x, y, FIRE_REACH_CELLS, (boat) => boat);
  return nearest === null
    ? null
    : { id: nearest.item.id, distanceCells: nearest.distanceCells };
}

export function* flammableBoats(): Generator<{
  id: number;
  x: number;
  y: number;
  radiusCells: number;
}> {
  for (const boat of boats) {
    yield { id: boat.id, x: boat.x, y: boat.y, radiusCells: FIRE_REACH_CELLS };
  }
}

export function boatPosition(id: number): { x: number; y: number } | null {
  const boat = boats.find((candidate) => candidate.id === id);
  return boat === undefined ? null : { x: boat.x, y: boat.y };
}

export function burnBoats(ids: readonly number[]): number {
  const doomed = new Set(ids);
  const before = boats.length;
  for (const id of doomed) dropVoyage(id);
  boats = boats.filter((boat) => !doomed.has(boat.id));
  return before - boats.length;
}

export function boatStates(worldSize: number): BoatState[] {
  return boats.map((boat) => ({
    id: boat.id,
    x: roundBroadcastCell(boat.x, worldSize),
    y: roundBroadcastCell(boat.y, worldSize),
    heading: roundBroadcastPosition(boat.heading),
    fighting: boat.fighting,
  }));
}

/** Debug snapshot of live fleet chains for the overlay. Read-only; anchor
 * is the flagship's position, cursor its hop. */
export function fleetWaypointDebug(): WaypointDebugFrame {
  const chains: WaypointChainSnapshot[] = [];
  for (const [squadronId, chain] of fleetChains) {
    const members = squadronMembers(squadronId);
    const flagship = members.length > 0 ? boatPosition(members[0]) : null;
    const firstHop = chain.points[0];
    const anchor = flagship ?? firstHop ?? { x: chain.legX, y: chain.legY };
    const sailed = chain.passage.cells;
    if (!sailed) continue;
    chains.push({
      id: squadronId,
      label: `squadron ${squadronId}`,
      anchor: { x: anchor.x, y: anchor.y },
      hops: chain.points.map((hop) => ({ x: hop.x, y: hop.y })),
      cursor: Math.max(0, Math.min(chain.index, chain.points.length)),
      members: members.length,
      spacing: FLEET_FORMATION_SPACING_CELLS,
      crew: [...members],
      sailed: sailed.slice(0, MAX_DEBUG_SAILED_CELLS_PER_CHAIN).map(cellCentre),
    });
  }
  return { chains };
}

export function fleetSnapshot(): {
  villages: Village[];
  boats: Boat[];
  nextBoatId: number;
} {
  return { villages: [...villages.values()], boats: [...boats], nextBoatId };
}

export function restoreFleet(saved: {
  villages: readonly Village[];
  boats: readonly Boat[];
  nextBoatId: number;
}): void {
  resetFleet();
  for (const village of saved.villages) {
    const key = villageKey(village.x, village.y);
    villages.set(key, { ...village });
    shipyards.set(key, unsurveyedShipyard());
  }
  boats = saved.boats.map((boat) => ({ ...boat }));
  nextBoatId = saved.nextBoatId;
}
