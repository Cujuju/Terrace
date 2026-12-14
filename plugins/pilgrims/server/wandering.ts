import {
  WORLD_UNIT_CELLS,
  cellsAcross,
  climbWireOf,
  advanceStillness,
  createRouteBudget,
  newStillness,
  stanceWireOf,
} from '@terrace/shared';
import type { ClimbState, Occupant, RouteCell } from '@terrace/shared';
import { WANDERERS_CAP, hashCell, settlementRace, type PilgrimEntityState } from '../protocol.ts';
import {
  PILGRIM_ROUTE_TRIAL_EXPANSIONS,
  PILGRIM_STUCK_SECONDS,
  WalkerIdAllocator,
  advanceWalker,
  isWalkableCell,
  panicStep,
  planRoute,
  walkerOccupants,
  walkerHasArrived,
  type MovingWalker,
  type PanickingWalker,
  type PilgrimWorld,
} from './pilgrimage.ts';
import { WalkerRoutes, WalkerSearch } from './routes.ts';
import type { SettlerRace } from '../protocol.ts';

export const WANDERER_MIN_AGE_GENERATIONS = 4;

function isEstablished(cell: SettlementCell): boolean {
  return (cell.age ?? Infinity) >= WANDERER_MIN_AGE_GENERATIONS;
}

export const WANDER_EPOCH_SECONDS = 60;

export const WANDER_DISPATCH_MODULUS = 4;

export const WANDER_MIN_DISTANCE_CELLS = cellsAcross(8);

export const WANDER_RANGE_CELLS = cellsAcross(48);

export const WANDERER_VISIT_SECONDS = 10;

/** Full route trials per tick. One measured ~3.6 ms on a 2048² world, so a tick's
 * dispatch stays near 15 ms and leaves the 100 ms tick to other plugins. */
export const WANDER_DISPATCH_TRIALS_PER_TICK = 4;

/** Dispatch work per tick, in expansions; destination scans draw on it too. */
export const WANDER_DISPATCH_POOL = WANDER_DISPATCH_TRIALS_PER_TICK * PILGRIM_ROUTE_TRIAL_EXPANSIONS;

/** A scanned row is one distance test and at most one walkability read; pricing it
 * as one expansion overstates it and bounds scans by the same pool. */
const SCAN_ROW_COST = 1;

type WandererLeg = 'outbound' | 'visiting' | 'homebound';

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

interface Wanderer {
  readonly id: number;
  readonly race: SettlerRace;
  readonly homeX: number;
  readonly homeY: number;
  x: number;
  y: number;
  heading: number;
  leg: WandererLeg;
  goalX: number;
  goalY: number;
  visitSeconds: number;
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
}

interface SettlementCell {
  readonly x: number;
  readonly y: number;
  readonly age?: number;
}

/** A home eligible at the roll whose roll passed; rechecked when its turn comes. */
interface QueuedSender {
  readonly x: number;
  readonly y: number;
  readonly roll: number;
}

/** The rolled epoch's senders in home order, tried whole across ticks. */
interface EpochDispatch {
  readonly senders: readonly QueuedSender[];
  next: number;
  readonly detours: { sender: QueuedSender; destination: SettlementCell; search?: WalkerSearch }[];
}

function homeOrder(settlements: ReadonlyArray<SettlementCell>): SettlementCell[] {
  return [...settlements].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** First index in `ordered` with y >= `y`. */
function firstRowAtOrAfter(ordered: readonly SettlementCell[], y: number): number {
  let lo = 0;
  let hi = ordered.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ordered[mid].y < y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The roll's destination among `ordered[lo, hi)`, the rows within range by y. */
function pickDestination(
  ordered: readonly SettlementCell[],
  lo: number,
  hi: number,
  sender: QueuedSender,
  isWalkable: (cell: SettlementCell) => boolean,
): SettlementCell | null {
  const candidates: Array<{ other: SettlementCell; distanceSq: number }> = [];
  for (let i = lo; i < hi; i++) {
    const other = ordered[i];
    const dx = other.x - sender.x;
    const dy = other.y - sender.y;
    const distanceSq = dx * dx + dy * dy;
    if (
      distanceSq >= WANDER_MIN_DISTANCE_CELLS * WANDER_MIN_DISTANCE_CELLS &&
      distanceSq <= WANDER_RANGE_CELLS * WANDER_RANGE_CELLS &&
      isWalkable(other)
    ) {
      candidates.push({ other, distanceSq });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) => a.distanceSq - b.distanceSq || a.other.y - b.other.y || a.other.x - b.other.x,
  );
  return candidates[(sender.roll >>> 8) % candidates.length].other;
}

export class Wandering {
  private readonly navigation = new WalkerRoutes();
  private readonly wanderers = new Map<number, Wanderer>();
  private readonly ids: WalkerIdAllocator;
  private readonly dispatchModulus: number;
  private elapsedSeconds = 0;
  private rolledEpoch = -1;
  private pending: EpochDispatch | null = null;

  constructor(ids?: WalkerIdAllocator, dispatchModulus: number = WANDER_DISPATCH_MODULUS) {
    this.ids = ids ?? new WalkerIdAllocator();
    this.dispatchModulus = dispatchModulus;
  }

  advance(
    world: PilgrimWorld,
    settlements: ReadonlyArray<SettlementCell>,
    dt: number,
    occupants: readonly Occupant[] = [],
  ): void {
    this.elapsedSeconds += dt;

    const epoch = Math.floor(this.elapsedSeconds / WANDER_EPOCH_SECONDS);
    let rolledOrder: SettlementCell[] | null = null;
    if (epoch > this.rolledEpoch) {
      this.rolledEpoch = epoch;
      rolledOrder = homeOrder(settlements);
      this.pending = this.queueSenders(world, rolledOrder, epoch);
    }
    this.navigation.beginTick(this.pending ? PILGRIM_ROUTE_TRIAL_EXPANSIONS : WANDER_DISPATCH_POOL);
    if (this.pending !== null) this.dispatch(world, rolledOrder ?? homeOrder(settlements), this.pending);

    const own = [...this.wanderers.values()];
    const ownCrowd = walkerOccupants(own);

    for (const wanderer of this.wanderers.values()) {
      advanceStillness(wanderer, dt);

      if (panicStep(world, wanderer, dt, crowd(wanderer, own, ownCrowd, occupants), this.navigation)) continue;

      if (wanderer.leg === 'visiting') {
        this.navigation.prepareReturn(world, wanderer);
        wanderer.visitSeconds += dt;
        if (wanderer.visitSeconds >= WANDERER_VISIT_SECONDS) {
          wanderer.leg = 'homebound';
          wanderer.goalX = wanderer.homeX + 0.5;
          wanderer.goalY = wanderer.homeY + 0.5;
          wanderer.stuckSeconds = 0;
          wanderer.route = null;
          wanderer.routeIndex = 0;
        }
        continue;
      }

      const advance = advanceWalker(world, wanderer, dt, crowd(wanderer, own, ownCrowd, occupants), this.navigation);
      if (advance === 'planning') continue;
      if (advance === 'fell') {
        this.wanderers.delete(wanderer.id);
        continue;
      }
      if (advance === 'progressed') wanderer.stuckSeconds = 0;
      else wanderer.stuckSeconds += dt;

      if (walkerHasArrived(world, wanderer)) {
        if (wanderer.leg === 'outbound') {
          wanderer.leg = 'visiting';
          wanderer.visitSeconds = 0;
        } else {
          this.wanderers.delete(wanderer.id);
        }
        continue;
      }

      if (wanderer.stuckSeconds >= PILGRIM_STUCK_SECONDS) {
        if (wanderer.leg === 'outbound') {
          wanderer.leg = 'homebound';
          wanderer.goalX = wanderer.homeX + 0.5;
          wanderer.goalY = wanderer.homeY + 0.5;
          wanderer.stuckSeconds = 0;
          wanderer.route = null;
          wanderer.routeIndex = 0;
        } else {
          this.wanderers.delete(wanderer.id);
        }
      }
    }
  }

  /** Queues each distinct home that is established, walkable and free at the roll,
   * and whose roll passes. A later epoch replaces any unfinished queue. */
  private queueSenders(
    world: PilgrimWorld,
    ordered: readonly SettlementCell[],
    epoch: number,
  ): EpochDispatch | null {
    const senders: QueuedSender[] = [];
    for (let i = 0; i < ordered.length; ) {
      const cell = ordered[i];
      let established = false;
      for (; i < ordered.length && ordered[i].x === cell.x && ordered[i].y === cell.y; i++) {
        established ||= isEstablished(ordered[i]);
      }
      const roll = hashCell(hashCell(cell.x, cell.y) ^ epoch, epoch);
      if (roll % this.dispatchModulus !== 0) continue;
      if (!established || this.hasWandererFrom(cell.x, cell.y)) continue;
      if (!isWalkableCell(world, cell.x, cell.y)) continue;
      senders.push({ x: cell.x, y: cell.y, roll });
    }
    return senders.length === 0 ? null : { senders, next: 0, detours: [] };
  }

  /** Tries queued senders against this tick's home-ordered settlements and terrain. A sender
   * starts only if the pool covers its scan plus a full trial, so no trial is cut. */
  private dispatch(world: PilgrimWorld, ordered: readonly SettlementCell[], queue: EpochDispatch): void {
    const keyOf = (cell: { readonly x: number; readonly y: number }) => cell.y * world.worldSize + cell.x;
    const established = new Set<number>();
    for (const cell of ordered) if (isEstablished(cell)) established.add(keyOf(cell));
    const walkable = new Map<number, boolean>();
    const isWalkable = (cell: { readonly x: number; readonly y: number }): boolean => {
      const key = keyOf(cell);
      let known = walkable.get(key);
      if (known === undefined) {
        known = isWalkableCell(world, cell.x, cell.y);
        walkable.set(key, known);
      }
      return known;
    };
    const pool = createRouteBudget(WANDER_DISPATCH_POOL);

    for (; queue.next < queue.senders.length; queue.next++) {
      if (this.wanderers.size >= WANDERERS_CAP) {
        queue.next = queue.senders.length;
        break;
      }
      const sender = queue.senders[queue.next];
      if (!established.has(keyOf(sender))) continue;
      if (!isWalkable(sender)) continue;
      if (this.hasWandererFrom(sender.x, sender.y)) continue;

      const lo = firstRowAtOrAfter(ordered, sender.y - WANDER_RANGE_CELLS);
      const hi = firstRowAtOrAfter(ordered, sender.y + WANDER_RANGE_CELLS + 1);
      const scanCost = (hi - lo) * SCAN_ROW_COST;
      // The tick's first sender always runs, so an oversized scan cannot stall the queue.
      const untouched = pool.remaining === WANDER_DISPATCH_POOL;
      if (!untouched && pool.remaining < scanCost + PILGRIM_ROUTE_TRIAL_EXPANSIONS) break;
      pool.remaining -= scanCost;

      const destination = pickDestination(ordered, lo, hi, sender, isWalkable);
      if (destination === null) continue;
      const homeX = sender.x + 0.5;
      const homeY = sender.y + 0.5;
      const goalX = destination.x + 0.5;
      const goalY = destination.y + 0.5;

      const trial = createRouteBudget(PILGRIM_ROUTE_TRIAL_EXPANSIONS);
      const route = planRoute(world, homeX, homeY, goalX, goalY, trial);
      pool.remaining -= PILGRIM_ROUTE_TRIAL_EXPANSIONS - trial.remaining;
      if (route === null) queue.detours.push({ sender, destination });
      else this.depart(sender, destination, route);
    }

    // Give every rolled home its ordinary trial before spending spare work on long journeys.
    while (queue.next >= queue.senders.length && queue.detours.length && this.wanderers.size < WANDERERS_CAP) {
      if (pool.remaining <= 0) return;
      const job = queue.detours[0];
      const { sender, destination } = job;
      if (established.has(keyOf(sender)) && !this.hasWandererFrom(sender.x, sender.y) &&
          ordered.some(c => keyOf(c) === keyOf(destination)) && isWalkable(sender) && isWalkable(destination)) {
        const atlas = this.navigation.map(world);
        if (job.search?.atlas !== atlas) job.search = new WalkerSearch(atlas, sender, destination, true);
        const result = job.search.advance(pool);
        if (result.status === 'pending') return;
        if (result.plan) this.depart(sender, destination, [...result.plan.cells]);
      }
      queue.detours.shift();
    }
    if (queue.next >= queue.senders.length) this.pending = null;
  }

  private depart(sender: QueuedSender, destination: SettlementCell, route: RouteCell[]): void {
    const homeX = sender.x + 0.5, homeY = sender.y + 0.5;
    const goalX = destination.x + 0.5, goalY = destination.y + 0.5;
    const id = this.ids.allocate();
    this.wanderers.set(id, {
      id,
      race: settlementRace(sender.x, sender.y),
      homeX: sender.x,
      homeY: sender.y,
      x: homeX,
      y: homeY,
      heading: Math.atan2(goalY - homeY, goalX - homeX),
      leg: 'outbound',
      goalX,
      goalY,
      visitSeconds: 0,
      stuckSeconds: 0,
      ...newStillness(homeX, homeY),
      panicSecondsRemaining: 0,
      panicFromX: 0,
      panicFromY: 0,
      route,
      routeIndex: 0,
      climb: null,
      climbCount: 0,
    });
  }

  private hasWandererFrom(homeX: number, homeY: number): boolean {
    for (const wanderer of this.wanderers.values()) {
      if (wanderer.homeX === homeX && wanderer.homeY === homeY) return true;
    }
    return false;
  }

  states(): PilgrimEntityState[] {
    const rows: PilgrimEntityState[] = [];
    for (const wanderer of this.wanderers.values()) {
      rows.push({
        id: wanderer.id,
        kind: 'wanderer',
        race: wanderer.race,
        x: wanderer.x,
        y: wanderer.y,
        heading: wanderer.heading,
        ...climbWireOf(wanderer.climb),
        ...stanceWireOf(wanderer),
      });
    }
    return rows;
  }

  populationCount(): number {
    return this.wanderers.size;
  }

  walkers(): readonly PanickingWalker[] {
    return [...this.wanderers.values()];
  }

  routes(): ReadonlyArray<{ readonly homeX: number; readonly homeY: number; readonly cells: RouteCell[] }> {
    const rows: Array<{ homeX: number; homeY: number; cells: RouteCell[] }> = [];
    for (const wanderer of this.wanderers.values()) {
      if (wanderer.route !== null) {
        rows.push({ homeX: wanderer.homeX, homeY: wanderer.homeY, cells: wanderer.route });
      }
    }
    return rows;
  }

  remove(id: number): boolean {
    return this.wanderers.delete(id);
  }

  forgetRouteFailures(cells?: readonly RouteCell[]): void {
    if (this.navigation.affected(cells)) this.navigation.clear();
  }

  clear(): void {
    this.forgetRouteFailures();
    this.wanderers.clear();
    this.elapsedSeconds = 0;
    this.rolledEpoch = -1;
    this.pending = null;
  }
}
