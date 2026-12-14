import {
  RouteCorridors,
  createRouteBudget,
  climbWireOf,
  advanceStillness,
  newStillness,
  stanceWireOf,
} from '@terrace/shared';
import type { ClimbState, Occupant, RouteBudget, RouteCell } from '@terrace/shared';
import { SETTLERS_CAP, hashCell, settlementRace, type PilgrimEntityState } from '../protocol.ts';
import type { SettlerRace } from '../protocol.ts';
import {
  PILGRIM_STUCK_SECONDS,
  PILGRIM_WALKER_PROFILE,
  WalkerIdAllocator,
  advanceWalker,
  isWalkableCell,
  panicStep,
  walkerOccupants,
  walkerHasArrived,
  type MovingWalker,
  type PanickingWalker,
  type PilgrimWorld,
} from './pilgrimage.ts';
import { WalkerRoutes } from './routes.ts';
import {
  HOMESTEAD_EDGE_CELLS,
  HOMESTEAD_MIN_CELLS,
  SETTLE_DISTANCE_STEPS,
  SETTLE_MAX_DISTANCE_CELLS,
  SETTLE_MIN_DISTANCE_CELLS,
  SETTLE_RING_SAMPLES,
  SETTLE_SCAN_TICK_BUDGET,
  SettlerSiteScan,
  type SettleOrigin,
  type SettleSite,
} from './site-scan.ts';
import { foundStructureAt } from './structures-bridge.ts';
import type { BridgedTemple } from './temples-bridge.ts';

export {
  SETTLE_DISTANCE_STEPS,
  SETTLE_MAX_DISTANCE_CELLS,
  SETTLE_MIN_DISTANCE_CELLS,
  SETTLE_RING_SAMPLES,
  SETTLE_SCAN_TICK_BUDGET,
};

export const SETTLER_DISPATCH_SECONDS = 25;

export const SETTLER_SITE_ATTEMPTS = 3;

const TEMPLE_KEY_STRIDE = 65536;

export type SettlerSiteCheckStatus = 'reachable' | 'pending' | 'unreachable';

function doorOf(temple: BridgedTemple): { x: number; y: number } {
  return { x: temple.doorX ?? temple.x + 0.5, y: temple.doorY ?? temple.y + 0.5 };
}

export function canDispatchSettler(world: PilgrimWorld, temple: BridgedTemple): boolean {
  const door = doorOf(temple);
  if (!isWalkableCell(world, Math.floor(door.x), Math.floor(door.y))) return false;
  const atlas = new RouteCorridors(world, PILGRIM_WALKER_PROFILE);
  const scan = new SettlerSiteScan(atlas, temple, door, 0, 'reachability');
  return scan.advance(world, createRouteBudget(Number.POSITIVE_INFINITY)).status === 'found';
}

interface PendingRetarget {
  readonly roll: number;
  readonly startCellX: number;
  readonly startCellY: number;
  scan: SettlerSiteScan;
}

interface PendingTempleDispatch {
  readonly templeKey: number;
  readonly origin: SettleOrigin;
  readonly door: { readonly x: number; readonly y: number };
  readonly roll: number;
  scan: SettlerSiteScan;
}

interface PendingHouseEmission {
  readonly origin: SettleOrigin;
  readonly start: { readonly x: number; readonly y: number };
  readonly roll: number;
  scan: SettlerSiteScan;
}

interface PendingTempleCheck {
  readonly x: number;
  readonly y: number;
  readonly doorX: number;
  readonly doorY: number;
  scan: SettlerSiteScan;
}

interface Settler {
  readonly id: number;
  readonly race: SettlerRace;
  x: number;
  y: number;
  heading: number;
  goalX: number;
  goalY: number;
  siteX: number;
  siteY: number;
  readonly origin: SettleOrigin;
  readonly boundToTemple: boolean;
  attempts: number;
  stuckSeconds: number;
  panicSecondsRemaining: number;
  panicFromX: number;
  panicFromY: number;
  route: RouteCell[] | null;
  routeIndex: number;
  climb: ClimbState | null;
  climbCount: number;
  stillSeconds: number;
  stillX: number;
  stillY: number;
  retarget: PendingRetarget | null;
}

function crowd(
  self: MovingWalker,
  population: readonly MovingWalker[],
  snapshot: readonly Occupant[],
  foreign: readonly Occupant[],
): Occupant[] {
  const rows: Occupant[] = [];
  for (let i = 0; i < population.length; i++) {
    if (population[i] !== self) rows.push(snapshot[i]);
  }
  for (const row of foreign) rows.push(row);
  return rows;
}

export class Settling {
  private readonly navigation = new WalkerRoutes();
  private readonly settlers = new Map<number, Settler>();
  private readonly ids: WalkerIdAllocator;
  private elapsedSeconds = 0;
  private rolledEpoch = -1;
  private templeKey: number | null = null;
  private emitSequence = 1;
  private pendingDispatch: PendingTempleDispatch | null = null;
  private readonly pendingEmissions: PendingHouseEmission[] = [];
  private templeCheck: PendingTempleCheck | null = null;
  private readonly emitBudget = createRouteBudget(SETTLE_SCAN_TICK_BUDGET);

  constructor(ids?: WalkerIdAllocator) {
    this.ids = ids ?? new WalkerIdAllocator();
  }

  /** Bounded per-tick temple placement reachability check, carried across ticks until settled. */
  checkTempleSite(world: PilgrimWorld, temple: BridgedTemple): SettlerSiteCheckStatus {
    const door = doorOf(temple);
    if (!isWalkableCell(world, Math.floor(door.x), Math.floor(door.y))) {
      this.templeCheck = null;
      return 'unreachable';
    }
    const atlas = this.navigation.map(world);
    let check = this.templeCheck;
    if (
      check === null ||
      check.x !== temple.x ||
      check.y !== temple.y ||
      check.doorX !== door.x ||
      check.doorY !== door.y ||
      check.scan.atlas !== atlas
    ) {
      check = {
        x: temple.x,
        y: temple.y,
        doorX: door.x,
        doorY: door.y,
        scan: new SettlerSiteScan(atlas, temple, door, 0, 'reachability'),
      };
      this.templeCheck = check;
    }
    const result = check.scan.advance(world, createRouteBudget(SETTLE_SCAN_TICK_BUDGET));
    if (result.status === 'pending') return 'pending';
    this.templeCheck = null;
    return result.status === 'found' ? 'reachable' : 'unreachable';
  }

  cancelTempleCheck(): void {
    this.templeCheck = null;
  }

  advance(
    world: PilgrimWorld,
    temple: BridgedTemple | null,
    dt: number,
    occupants: readonly Occupant[] = [],
  ): void {
    this.navigation.beginTick();
    this.emitBudget.remaining = SETTLE_SCAN_TICK_BUDGET;
    const scanBudget = createRouteBudget(SETTLE_SCAN_TICK_BUDGET);

    const key = temple === null ? null : temple.y * TEMPLE_KEY_STRIDE + temple.x;
    if (key !== this.templeKey) {
      this.templeKey = key;
      this.elapsedSeconds = 0;
      this.rolledEpoch = -1;
      this.pendingDispatch = null;
    }

    this.elapsedSeconds += dt;

    const epoch = Math.floor(this.elapsedSeconds / SETTLER_DISPATCH_SECONDS);
    if (epoch > this.rolledEpoch) {
      this.rolledEpoch = epoch;
      if (temple !== null && key !== null) this.armTempleDispatch(world, temple, key, epoch);
    }

    this.advanceTempleDispatch(world, temple, key, scanBudget);
    this.advancePendingEmissions(world, scanBudget);

    const own = [...this.settlers.values()];
    const ownCrowd = walkerOccupants(own);

    for (const settler of this.settlers.values()) {
      advanceStillness(settler, dt);

      if (panicStep(world, settler, dt, crowd(settler, own, ownCrowd, occupants), this.navigation)) continue;

      if (settler.retarget !== null) {
        this.advanceRetarget(world, settler, temple, scanBudget);
        continue;
      }

      const advance = advanceWalker(
        world,
        settler,
        dt,
        crowd(settler, own, ownCrowd, occupants),
        this.navigation,
      );
      if (advance === 'planning') continue;
      if (advance === 'fell') {
        this.settlers.delete(settler.id);
        continue;
      }
      if (advance === 'progressed') settler.stuckSeconds = 0;
      else settler.stuckSeconds += dt;

      if (walkerHasArrived(world, settler)) {
        this.arrive(world, settler, temple, epoch, scanBudget);
        continue;
      }

      if (settler.stuckSeconds >= PILGRIM_STUCK_SECONDS) {
        this.retryOrRetire(world, settler, temple, epoch, scanBudget);
      }
    }
  }

  private armTempleDispatch(world: PilgrimWorld, temple: BridgedTemple, templeKey: number, epoch: number): void {
    if (this.pendingDispatch !== null) return;
    if (this.settlers.size + this.pendingEmissions.length >= SETTLERS_CAP) return;
    const roll = hashCell(hashCell(temple.x, temple.y) ^ epoch, epoch);
    const door = doorOf(temple);
    const atlas = this.navigation.map(world);
    this.pendingDispatch = {
      templeKey,
      origin: { x: temple.x, y: temple.y },
      door,
      roll,
      scan: new SettlerSiteScan(atlas, temple, door, roll, 'route'),
    };
  }

  private advanceTempleDispatch(
    world: PilgrimWorld,
    temple: BridgedTemple | null,
    key: number | null,
    budget: RouteBudget,
  ): void {
    const job = this.pendingDispatch;
    if (job === null) return;
    if (temple === null || key !== job.templeKey || this.settlers.size >= SETTLERS_CAP) {
      this.pendingDispatch = null;
      return;
    }
    const door = doorOf(temple);
    if (!isWalkableCell(world, Math.floor(door.x), Math.floor(door.y))) {
      this.pendingDispatch = null;
      return;
    }
    const atlas = this.navigation.map(world);
    if (job.scan.atlas !== atlas || door.x !== job.door.x || door.y !== job.door.y) {
      job.scan = new SettlerSiteScan(atlas, job.origin, door, job.roll, 'route');
    }
    const result = job.scan.advance(world, budget);
    if (result.status === 'pending') return;
    this.pendingDispatch = null;
    if (result.status === 'found') {
      this.spawnSettler(job.origin, door.x, door.y, result.site, result.planned, true);
    }
  }

  private advancePendingEmissions(world: PilgrimWorld, budget: RouteBudget): void {
    while (this.pendingEmissions.length > 0 && budget.remaining > 0) {
      if (this.settlers.size >= SETTLERS_CAP) {
        this.pendingEmissions.length = 0;
        return;
      }
      const job = this.pendingEmissions[0];
      if (!isWalkableCell(world, job.origin.x, job.origin.y)) {
        this.pendingEmissions.shift();
        continue;
      }
      const atlas = this.navigation.map(world);
      if (job.scan.atlas !== atlas) {
        job.scan = new SettlerSiteScan(atlas, job.origin, job.start, job.roll, 'route');
      }
      const result = job.scan.advance(world, budget);
      if (result.status === 'pending') return;
      this.pendingEmissions.shift();
      if (result.status === 'found') {
        this.spawnSettler(job.origin, job.start.x, job.start.y, result.site, result.planned, false);
      }
    }
  }

  private arrive(
    world: PilgrimWorld,
    settler: Settler,
    temple: BridgedTemple | null,
    epoch: number,
    budget: RouteBudget,
  ): void {
    let raised = 0;
    for (let dy = 0; dy < HOMESTEAD_EDGE_CELLS; dy++) {
      for (let dx = 0; dx < HOMESTEAD_EDGE_CELLS; dx++) {
        if (foundStructureAt(world, settler.siteX + dx, settler.siteY + dy)) raised++;
      }
    }

    if (raised >= HOMESTEAD_MIN_CELLS) {
      this.settlers.delete(settler.id);
      return;
    }
    this.retryOrRetire(world, settler, temple, epoch, budget);
  }

  private retryOrRetire(
    world: PilgrimWorld,
    settler: Settler,
    temple: BridgedTemple | null,
    epoch: number,
    budget: RouteBudget,
  ): void {
    if (settler.attempts >= SETTLER_SITE_ATTEMPTS) {
      this.settlers.delete(settler.id);
      return;
    }
    if (settler.boundToTemple && temple === null) {
      this.settlers.delete(settler.id);
      return;
    }

    const roll = hashCell(epoch, settler.id + settler.attempts);
    const atlas = this.navigation.map(world);
    settler.retarget = {
      roll,
      startCellX: Math.floor(settler.x),
      startCellY: Math.floor(settler.y),
      scan: new SettlerSiteScan(atlas, settler.origin, settler, roll, 'route'),
    };
    this.advanceRetarget(world, settler, temple, budget);
  }

  private advanceRetarget(
    world: PilgrimWorld,
    settler: Settler,
    temple: BridgedTemple | null,
    budget: RouteBudget,
  ): void {
    const job = settler.retarget;
    if (job === null) return;
    if (settler.boundToTemple && temple === null) {
      this.settlers.delete(settler.id);
      return;
    }
    const cellX = Math.floor(settler.x);
    const cellY = Math.floor(settler.y);
    const atlas = this.navigation.map(world);
    let active = job;
    if (active.scan.atlas !== atlas || active.startCellX !== cellX || active.startCellY !== cellY) {
      active = {
        roll: active.roll,
        startCellX: cellX,
        startCellY: cellY,
        scan: new SettlerSiteScan(atlas, settler.origin, settler, active.roll, 'route'),
      };
      settler.retarget = active;
    }
    const result = active.scan.advance(world, budget);
    if (result.status === 'pending') return;
    settler.retarget = null;
    if (result.status === 'unreachable') {
      this.settlers.delete(settler.id);
      return;
    }
    settler.siteX = result.site.x;
    settler.siteY = result.site.y;
    settler.goalX = result.site.goalX;
    settler.goalY = result.site.goalY;
    settler.attempts++;
    settler.stuckSeconds = 0;
    settler.route = result.planned;
    settler.routeIndex = 0;
  }

  private spawnSettler(
    origin: SettleOrigin,
    startX: number,
    startY: number,
    site: SettleSite,
    route: RouteCell[],
    boundToTemple: boolean,
  ): void {
    const id = this.ids.allocate();
    this.settlers.set(id, {
      id,
      race: settlementRace(origin.x, origin.y),
      x: startX,
      y: startY,
      heading: Math.atan2(site.goalY - startY, site.goalX - startX),
      goalX: site.goalX,
      goalY: site.goalY,
      siteX: site.x,
      siteY: site.y,
      origin: { x: origin.x, y: origin.y },
      boundToTemple,
      attempts: 1,
      stuckSeconds: 0,
      ...newStillness(startX, startY),
      panicSecondsRemaining: 0,
      panicFromX: 0,
      panicFromY: 0,
      route,
      routeIndex: 0,
      climb: null,
      climbCount: 0,
      retarget: null,
    });
  }

  emitFrom(world: PilgrimWorld, x: number, y: number): boolean {
    if (this.settlers.size + this.pendingEmissions.length >= SETTLERS_CAP) return false;
    if (this.pendingEmissions.some((job) => job.origin.x === x && job.origin.y === y)) return false;

    const origin: SettleOrigin = { x, y };
    const start = { x: x + 0.5, y: y + 0.5 };
    const roll = hashCell(hashCell(x, y), this.emitSequence++);
    const atlas = this.navigation.map(world);
    const scan = new SettlerSiteScan(atlas, origin, start, roll, 'route');
    const result = scan.advance(world, this.emitBudget);
    if (result.status === 'unreachable') return false;
    if (result.status === 'pending') {
      this.pendingEmissions.push({ origin, start, roll, scan });
      return true;
    }
    this.spawnSettler(origin, start.x, start.y, result.site, result.planned, false);
    return true;
  }

  states(): PilgrimEntityState[] {
    const rows: PilgrimEntityState[] = [];
    for (const settler of this.settlers.values()) {
      rows.push({
        id: settler.id,
        kind: 'settler',
        race: settler.race,
        x: settler.x,
        y: settler.y,
        heading: settler.heading,
        ...climbWireOf(settler.climb),
        ...stanceWireOf(settler),
      });
    }
    return rows;
  }

  populationCount(): number {
    return this.settlers.size;
  }

  walkers(): readonly PanickingWalker[] {
    return [...this.settlers.values()];
  }

  remove(id: number): boolean {
    return this.settlers.delete(id);
  }

  forgetRouteFailures(cells?: readonly RouteCell[]): void {
    if (this.navigation.affected(cells)) this.navigation.clear();
  }

  clear(): void {
    this.forgetRouteFailures();
    this.settlers.clear();
    this.elapsedSeconds = 0;
    this.rolledEpoch = -1;
    this.templeKey = null;
    this.emitSequence = 1;
    this.pendingDispatch = null;
    this.pendingEmissions.length = 0;
    this.templeCheck = null;
    this.emitBudget.remaining = SETTLE_SCAN_TICK_BUDGET;
  }
}
