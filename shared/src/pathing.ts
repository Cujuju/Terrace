import {
  admitsEveryRise,
  isWalkableCell,
  stepKindAt,
  type ClimbRule,
  type TerrainSampler,
  type TraversalProfile,
} from './traversal.ts';
import { WALK_SPEED_FOR_COSTING_WORLD_UNITS_PER_SECOND, climbSeconds } from './climb.ts';
import {
  CELL_WORLD_SIZE,
  NEIGHBOURHOOD_CELLS,
  WORLD_UNIT_CELLS,
  cellsOverArea,
} from './constants.ts';

export const ORTHOGONAL_STEP_COST = 10;

export const DIAGONAL_STEP_COST = 14;

export const SLOPE_COST_PER_HEIGHT_UNIT = WORLD_UNIT_CELLS;

const FLAT_CELL_SECONDS = CELL_WORLD_SIZE / WALK_SPEED_FOR_COSTING_WORLD_UNITS_PER_SECOND;

const CLIMB_COST_PER_SECOND = ORTHOGONAL_STEP_COST / FLAT_CELL_SECONDS;

export const ROUTE_SEARCH_MARGIN_CELLS = NEIGHBOURHOOD_CELLS * 2;

const CERTAIN_DEATH_COST = ORTHOGONAL_STEP_COST * ROUTE_SEARCH_MARGIN_CELLS;

const ROUTE_NODE_BUDGET_PER_WORLD_UNIT_SQUARED = 4096;
export const ROUTE_NODE_BUDGET =
  cellsOverArea(ROUTE_NODE_BUDGET_PER_WORLD_UNIT_SQUARED);

export interface RouteBudget {
  remaining: number;
}

export function createRouteBudget(expansions: number = ROUTE_NODE_BUDGET): RouteBudget {
  return { remaining: Math.max(0, Math.floor(expansions)) };
}

export interface RouteCell {
  readonly x: number;
  readonly y: number;
}

export interface RoutePlan {
  readonly cells: ReadonlyArray<RouteCell>;
  readonly cost: number;
}

const NEIGHBOR_OFFSETS: ReadonlyArray<readonly [dx: number, dy: number, baseCost: number]> = [
  [0, -1, ORTHOGONAL_STEP_COST],
  [1, -1, DIAGONAL_STEP_COST],
  [1, 0, ORTHOGONAL_STEP_COST],
  [1, 1, DIAGONAL_STEP_COST],
  [0, 1, ORTHOGONAL_STEP_COST],
  [-1, 1, DIAGONAL_STEP_COST],
  [-1, 0, ORTHOGONAL_STEP_COST],
  [-1, -1, DIAGONAL_STEP_COST],
];

export function octileHeuristic(dx: number, dy: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const diagonalSteps = Math.min(ax, ay);
  const straightSteps = Math.max(ax, ay) - diagonalSteps;
  return diagonalSteps * DIAGONAL_STEP_COST + straightSteps * ORTHOGONAL_STEP_COST;
}

interface OpenEntry {
  readonly key: number;
  readonly x: number;
  readonly y: number;
  readonly g: number;
  readonly f: number;
  readonly h: number;
}

function hasHigherPriority(a: OpenEntry, b: OpenEntry): boolean {
  if (a.f !== b.f) return a.f < b.f;
  if (a.h !== b.h) return a.h < b.h;
  return a.key < b.key;
}

class RouteOpenSet {
  private readonly items: OpenEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  push(entry: OpenEntry): void {
    this.items.push(entry);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!hasHigherPriority(this.items[i], this.items[parent])) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  pop(): OpenEntry | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (top === undefined) return undefined;
    if (this.items.length > 0 && last !== undefined) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      for (;;) {
        const left = i * 2 + 1;
        const right = i * 2 + 2;
        let smallest = i;
        if (left < n && hasHigherPriority(this.items[left], this.items[smallest])) smallest = left;
        if (right < n && hasHigherPriority(this.items[right], this.items[smallest])) smallest = right;
        if (smallest === i) break;
        [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
        i = smallest;
      }
    }
    return top;
  }

  clear(): void {
    this.items.length = 0;
  }
}

/** Single source of truth for directed step cost when both cells are known walkable. */
export function stepEdgeCostAtHeights(
  world: TerrainSampler,
  profile: TraversalProfile,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  fromHeight: number,
  toHeight: number,
  baseCost: number,
): number | null {
  if (!Number.isFinite(profile.maxGradientPerCell)) return baseCost;
  const kind = stepKindAt(world, profile, fromX, fromY, toX, toY, fromHeight, toHeight);
  if (kind === 'blocked') return null;
  const rule = profile.climb;
  if (kind === 'climb' && rule !== undefined && rule !== null) {
    return baseCost + climbEdgeCost(rule, fromHeight, toHeight);
  }
  return baseCost + Math.abs(toHeight - fromHeight) * SLOPE_COST_PER_HEIGHT_UNIT;
}

function edgeCost(
  world: TerrainSampler,
  profile: TraversalProfile,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  baseCost: number,
): number | null {
  if (!isWalkableCell(world, profile, toX, toY)) return null;
  if (!Number.isFinite(profile.maxGradientPerCell)) return baseCost;

  const fromHeight = world.heightAt(fromX, fromY);
  const toHeight = world.heightAt(toX, toY);
  return stepEdgeCostAtHeights(world, profile, fromX, fromY, toX, toY, fromHeight, toHeight, baseCost);
}

function climbEdgeCost(rule: ClimbRule, fromHeight: number, toHeight: number): number {
  const risk = rule.fallChance * CERTAIN_DEATH_COST;
  return climbSeconds(rule, fromHeight, toHeight) * CLIMB_COST_PER_SECOND + risk;
}

function reconstructPath(
  cameFrom: ReadonlyMap<number, number>,
  startKey: number,
  goalKey: number,
  worldSize: number,
): RouteCell[] {
  const cells: RouteCell[] = [];
  let key: number | undefined = goalKey;
  while (key !== undefined) {
    cells.push({ x: key % worldSize, y: Math.floor(key / worldSize) });
    if (key === startKey) break;
    key = cameFrom.get(key);
  }
  cells.reverse();
  return cells;
}

export type RouteSearchStatus = 'found' | 'exhausted' | 'unreachable';

export interface RouteSearchOutcome {
  readonly status: RouteSearchStatus;
  readonly plan: RoutePlan | null;
}

/** `pending`: the caller's pool ran dry before this search's own cap; resume it. */
export type RouteSearchProgress =
  | RouteSearchOutcome
  | { readonly status: 'pending'; readonly plan: null };

const PENDING: RouteSearchProgress = { status: 'pending', plan: null };

/** {@link findRouteWithStatus}, pausable between pool slices with the same
 * outcome. `cap` bounds the whole search. Discard it when the sampler changes. */
export class ResumableRouteSearch {
  private readonly world: TerrainSampler;
  private readonly profile: TraversalProfile;
  private readonly cap: number;
  private readonly startX: number;
  private readonly startY: number;
  private readonly goalX: number;
  private readonly goalY: number;
  private readonly minX: number;
  private readonly maxX: number;
  private readonly minY: number;
  private readonly maxY: number;
  private readonly gScore = new Map<number, number>();
  private readonly cameFrom = new Map<number, number>();
  private readonly open = new RouteOpenSet();
  private readonly cardinal: (number | null)[] = [];
  private spent = 0;
  private outcome: RouteSearchOutcome | null = null;

  constructor(
    world: TerrainSampler,
    profile: TraversalProfile,
    start: RouteCell,
    goal: RouteCell,
    cap: number = ROUTE_NODE_BUDGET,
    margin: number = ROUTE_SEARCH_MARGIN_CELLS,
  ) {
    this.world = world;
    this.profile = profile;
    this.cap = cap;
    this.startX = Math.floor(start.x);
    this.startY = Math.floor(start.y);
    this.goalX = Math.floor(goal.x);
    this.goalY = Math.floor(goal.y);
    this.minX = Math.min(this.startX, this.goalX) - margin;
    this.maxX = Math.max(this.startX, this.goalX) + margin;
    this.minY = Math.min(this.startY, this.goalY) - margin;
    this.maxY = Math.max(this.startY, this.goalY) + margin;

    if (
      !isWalkableCell(world, profile, this.startX, this.startY) ||
      !isWalkableCell(world, profile, this.goalX, this.goalY)
    ) {
      this.outcome = { status: 'unreachable', plan: null };
      return;
    }
    if (this.startX === this.goalX && this.startY === this.goalY) {
      this.outcome = { status: 'found', plan: { cells: [{ x: this.startX, y: this.startY }], cost: 0 } };
      return;
    }

    const startKey = this.cellKey(this.startX, this.startY);
    const startH = octileHeuristic(this.goalX - this.startX, this.goalY - this.startY);
    this.gScore.set(startKey, 0);
    this.open.push({ key: startKey, x: this.startX, y: this.startY, g: 0, f: startH, h: startH });
  }

  /** Expands until settled or `pool` is dry; repays the pool what it used. */
  advance(pool: RouteBudget): RouteSearchProgress {
    if (this.outcome !== null) return this.outcome;
    const spentBefore = this.spent;
    try {
      return this.expand(spentBefore + pool.remaining);
    } finally {
      pool.remaining -= this.spent - spentBefore;
    }
  }

  private expand(sliceEnd: number): RouteSearchProgress {
    const { world, profile, goalX, goalY, minX, maxX, minY, maxY, gScore, cameFrom, open } = this;
    const goalKey = this.cellKey(goalX, goalY);

    while (open.size > 0) {
      if (this.spent >= this.cap) return this.settle({ status: 'exhausted', plan: null });
      if (this.spent >= sliceEnd) return PENDING;
      const current = open.pop();
      if (current === undefined) break;
      this.spent++;

      const bestKnown = gScore.get(current.key);
      if (bestKnown === undefined || current.g > bestKnown) continue;

      if (current.key === goalKey) {
        const startKey = this.cellKey(this.startX, this.startY);
        return this.settle({
          status: 'found',
          plan: { cells: reconstructPath(cameFrom, startKey, goalKey, world.worldSize), cost: current.g },
        });
      }

      // Each cardinal edge also flanks two diagonals. Price it once, preserving expansion order.
      for (let i = 0; i < NEIGHBOR_OFFSETS.length; i += 2) {
        const [dx, dy] = NEIGHBOR_OFFSETS[i];
        const x = current.x + dx, y = current.y + dy;
        this.cardinal[i] = x < minX || x > maxX || y < minY || y > maxY
          ? null : edgeCost(world, profile, current.x, current.y, x, y, ORTHOGONAL_STEP_COST);
      }
      for (let i = 0; i < NEIGHBOR_OFFSETS.length; i++) {
        const [dx, dy, baseCost] = NEIGHBOR_OFFSETS[i];
        const nx = current.x + dx, ny = current.y + dy;
        let cost = this.cardinal[i];
        if (dx !== 0 && dy !== 0) {
          if (this.cardinal[i - 1] === null || this.cardinal[(i + 1) % NEIGHBOR_OFFSETS.length] === null) continue;
          cost = edgeCost(world, profile, current.x, current.y, nx, ny, baseCost);
        }
        if (cost === null) continue;

        const tentativeG = current.g + cost;
        const neighborKey = this.cellKey(nx, ny);
        const known = gScore.get(neighborKey);
        if (known !== undefined && tentativeG >= known) continue;

        gScore.set(neighborKey, tentativeG);
        cameFrom.set(neighborKey, current.key);
        const h = octileHeuristic(goalX - nx, goalY - ny);
        open.push({ key: neighborKey, x: nx, y: ny, g: tentativeG, f: tentativeG + h, h });
      }
    }

    return this.settle({ status: 'unreachable', plan: null });
  }

  private cellKey(x: number, y: number): number {
    return y * this.world.worldSize + x;
  }

  /** Records the final answer and frees the frontier. */
  private settle(outcome: RouteSearchOutcome): RouteSearchOutcome {
    this.outcome = outcome;
    this.gScore.clear();
    this.cameFrom.clear();
    this.open.clear();
    return outcome;
  }
}

/** Same search as {@link findRoute}, but the miss is labelled: `exhausted`
 * may succeed later; `unreachable` answers identically until terrain changes.
 * Starved calls report `exhausted`. */
export function findRouteWithStatus(
  world: TerrainSampler,
  profile: TraversalProfile,
  start: RouteCell,
  goal: RouteCell,
  budget: number | RouteBudget = ROUTE_NODE_BUDGET,
): RouteSearchOutcome {
  const pool: RouteBudget =
    typeof budget === 'number' ? { remaining: Number.POSITIVE_INFINITY } : budget;
  const cap = typeof budget === 'number' ? budget : budget.remaining;
  const progress = new ResumableRouteSearch(world, profile, start, goal, cap).advance(pool);
  // The cap never exceeds the pool, so a one-shot search cannot pause.
  return progress.status === 'pending' ? { status: 'exhausted', plan: null } : progress;
}

export function findRoute(
  world: TerrainSampler,
  profile: TraversalProfile,
  start: RouteCell,
  goal: RouteCell,
  budget: number | RouteBudget = ROUTE_NODE_BUDGET,
): RoutePlan | null {
  return findRouteWithStatus(world, profile, start, goal, budget).plan;
}

export interface RouteBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface ReachableRegion {
  has(x: number, y: number): boolean;
}

const FLOOD_ORTHOGONAL_OFFSETS: ReadonlyArray<readonly [dx: number, dy: number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

const FLOOD_DIAGONAL_OFFSETS: ReadonlyArray<
  readonly [dx: number, dy: number, flankA: number, flankB: number]
> = [
  [1, -1, 0, 1],
  [1, 1, 1, 2],
  [-1, 1, 2, 3],
  [-1, -1, 3, 0],
];

const EMPTY_REACHABLE_REGION: ReachableRegion = { has: () => false };

export function floodReachableRegion(
  world: TerrainSampler,
  profile: TraversalProfile,
  start: RouteCell,
  bounds: RouteBounds,
): ReachableRegion {
  const startX = Math.floor(start.x);
  const startY = Math.floor(start.y);
  const worldSize = world.worldSize;

  const minX = Math.max(0, bounds.minX);
  const minY = Math.max(0, bounds.minY);
  const maxX = Math.min(worldSize - 1, bounds.maxX);
  const maxY = Math.min(worldSize - 1, bounds.maxY);
  if (maxX < minX || maxY < minY) return EMPTY_REACHABLE_REGION;
  if (startX < minX || startX > maxX || startY < minY || startY > maxY) {
    return EMPTY_REACHABLE_REGION;
  }
  if (!isWalkableCell(world, profile, startX, startY)) return EMPTY_REACHABLE_REGION;

  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const cells = width * height;
  const reached = new Uint8Array(cells);
  const queue = new Int32Array(cells);
  let tail = 0;

  const UNCLASSIFIED = 0;
  const BLOCKED = 1;
  const OCCUPIABLE = 2;
  const ground = new Uint8Array(cells);
  const heights = new Float64Array(cells);
  const checksGradient = !admitsEveryRise(profile);

  const classify = (index: number, cx: number, cy: number): number => {
    const known = ground[index];
    if (known !== UNCLASSIFIED) return known;
    if (!isWalkableCell(world, profile, cx, cy)) {
      ground[index] = BLOCKED;
      return BLOCKED;
    }
    if (checksGradient) heights[index] = world.heightAt(cx, cy);
    ground[index] = OCCUPIABLE;
    return OCCUPIABLE;
  };

  const startIndex = (startY - minY) * width + (startX - minX);
  classify(startIndex, startX, startY);
  reached[startIndex] = 1;
  queue[tail++] = startIndex;

  const orthogonalLegal = [false, false, false, false];

  for (let head = 0; head < tail; head++) {
    const index = queue[head];
    const row = (index / width) | 0;
    const x = minX + (index - row * width);
    const y = minY + row;
    const fromHeight = heights[index];

    for (let i = 0; i < FLOOD_ORTHOGONAL_OFFSETS.length; i++) {
      const offset = FLOOD_ORTHOGONAL_OFFSETS[i];
      const dx = offset[0];
      const dy = offset[1];
      const nx = x + dx;
      const ny = y + dy;
      if (nx < minX || nx > maxX || ny < minY || ny > maxY) {
        orthogonalLegal[i] = false;
        continue;
      }
      const neighborIndex = (ny - minY) * width + (nx - minX);
      const legal =
        classify(neighborIndex, nx, ny) === OCCUPIABLE &&
        (!checksGradient || stepKindAt(world, profile, x, y, nx, ny, fromHeight, heights[neighborIndex]) !== 'blocked');
      orthogonalLegal[i] = legal;
      if (!legal || reached[neighborIndex] === 1) continue;
      reached[neighborIndex] = 1;
      queue[tail++] = neighborIndex;
    }

    for (let i = 0; i < FLOOD_DIAGONAL_OFFSETS.length; i++) {
      const offset = FLOOD_DIAGONAL_OFFSETS[i];
      if (!orthogonalLegal[offset[2]] || !orthogonalLegal[offset[3]]) continue;
      const nx = x + offset[0];
      const ny = y + offset[1];
      if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
      const neighborIndex = (ny - minY) * width + (nx - minX);
      if (reached[neighborIndex] === 1) continue;
      if (classify(neighborIndex, nx, ny) !== OCCUPIABLE) continue;
      if (checksGradient && stepKindAt(world, profile, x, y, nx, ny, fromHeight, heights[neighborIndex]) === 'blocked') continue;
      reached[neighborIndex] = 1;
      queue[tail++] = neighborIndex;
    }
  }

  return {
    has(x: number, y: number): boolean {
      const cx = Math.floor(x) - minX;
      const cy = Math.floor(y) - minY;
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
      return reached[cy * width + cx] === 1;
    },
  };
}

export interface SeaRegions {
  readonly labels: Int32Array;
  readonly regionCount: number;
}

export function regionAt(
  regions: SeaRegions,
  worldSize: number,
  x: number,
  y: number,
): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= worldSize || cy >= worldSize) return 0;
  return regions.labels[cy * worldSize + cx];
}

/** Labels every walkable cell with its connected-region id. Same movement
 * rules as {@link floodReachableRegion}, so a region mismatch with both
 * non-zero prunes A*. Fixed order keeps labels deterministic. */
export function labelSeaRegions(
  world: TerrainSampler,
  profile: TraversalProfile,
): SeaRegions {
  const worldSize = world.worldSize;
  const labels = new Int32Array(worldSize * worldSize);
  let regionCount = 0;

  const UNCLASSIFIED = 0;
  const BLOCKED = 1;
  const OCCUPIABLE = 2;
  const ground = new Uint8Array(worldSize * worldSize);
  const heights = new Float64Array(worldSize * worldSize);
  const checksGradient = !admitsEveryRise(profile);
  const queue = new Int32Array(worldSize * worldSize);
  const orthogonalLegal = [false, false, false, false];

  const classify = (index: number, cx: number, cy: number): number => {
    const known = ground[index];
    if (known !== UNCLASSIFIED) return known;
    if (!isWalkableCell(world, profile, cx, cy)) {
      ground[index] = BLOCKED;
      return BLOCKED;
    }
    if (checksGradient) heights[index] = world.heightAt(cx, cy);
    ground[index] = OCCUPIABLE;
    return OCCUPIABLE;
  };

  for (let y = 0; y < worldSize; y++) {
    for (let x = 0; x < worldSize; x++) {
      const startIndex = y * worldSize + x;
      if (labels[startIndex] !== 0) continue;
      if (classify(startIndex, x, y) !== OCCUPIABLE) continue;
      regionCount++;
      labels[startIndex] = regionCount;
      queue[0] = startIndex;
      let head = 0;
      let tail = 1;
      while (head < tail) {
        const index = queue[head++];
        const row = (index / worldSize) | 0;
        const cx = index - row * worldSize;
        const cy = row;
        const fromHeight = heights[index];
        for (let i = 0; i < FLOOD_ORTHOGONAL_OFFSETS.length; i++) {
          const offset = FLOOD_ORTHOGONAL_OFFSETS[i];
          const nx = cx + offset[0];
          const ny = cy + offset[1];
          if (nx < 0 || nx >= worldSize || ny < 0 || ny >= worldSize) {
            orthogonalLegal[i] = false;
            continue;
          }
          const neighborIndex = ny * worldSize + nx;
          const legal =
            labels[neighborIndex] === 0 &&
            classify(neighborIndex, nx, ny) === OCCUPIABLE &&
            (!checksGradient || stepKindAt(world, profile, cx, cy, nx, ny, fromHeight, heights[neighborIndex]) !== 'blocked');
          orthogonalLegal[i] = legal;
          if (!legal) continue;
          labels[neighborIndex] = regionCount;
          queue[tail++] = neighborIndex;
        }
        for (let i = 0; i < FLOOD_DIAGONAL_OFFSETS.length; i++) {
          const offset = FLOOD_DIAGONAL_OFFSETS[i];
          if (!orthogonalLegal[offset[2]] || !orthogonalLegal[offset[3]]) continue;
          const nx = cx + offset[0];
          const ny = cy + offset[1];
          if (nx < 0 || nx >= worldSize || ny < 0 || ny >= worldSize) continue;
          const neighborIndex = ny * worldSize + nx;
          if (labels[neighborIndex] !== 0) continue;
          if (classify(neighborIndex, nx, ny) !== OCCUPIABLE) continue;
          if (checksGradient && stepKindAt(world, profile, cx, cy, nx, ny, fromHeight, heights[neighborIndex]) === 'blocked') continue;
          labels[neighborIndex] = regionCount;
          queue[tail++] = neighborIndex;
        }
      }
    }
  }
  return { labels, regionCount };
}
