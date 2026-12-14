import {
  CHUNK_SIZE, cellCentre, CorridorSearch, ResumableRouteSearch, RouteCorridors, climbingWalkerProfile,
  createRouteBudget, type FreshwaterMap, type RouteBudget, type RouteCell, type TerrainSampler,
} from '@terrace/shared';
import type { RoutedWalker } from './pilgrimage.ts';

export const PILGRIM_CLIMB_FALL_CHANCE = 0.15;
export const PILGRIM_WALKER_PROFILE = climbingWalkerProfile(PILGRIM_CLIMB_FALL_CHANCE);
export const PILGRIM_ROUTE_TRIAL_EXPANSIONS = 1024;

// One local trial per activity per tick for interrupted legs. Longer journeys share the same pool.
export class WalkerRoutes {
  private atlas?: RouteCorridors;
  private freshwater?: FreshwaterMap;
  private readonly touched = new Set<number>();
  private jobs = new WeakMap<RoutedWalker, WalkerSearch>();
  private readonly pool = createRouteBudget(PILGRIM_ROUTE_TRIAL_EXPANSIONS);

  beginTick(allowance = PILGRIM_ROUTE_TRIAL_EXPANSIONS): void {
    this.pool.remaining = allowance;
  }

  clear(): void {
    this.touched.clear();
    this.atlas = undefined;
    this.jobs = new WeakMap();
  }

  private chunkKey(size: number, x: number, y: number): number {
    return Math.floor(y / CHUNK_SIZE) * size + Math.floor(x / CHUNK_SIZE);
  }

  affected(cells?: readonly RouteCell[]): boolean {
    const atlas = this.atlas;
    return !cells || !atlas || cells.some(c => this.touched.has(this.chunkKey(atlas.world.worldSize, c.x, c.y)));
  }

  map(world: TerrainSampler): RouteCorridors {
    const freshwater = world.freshwater;
    if (this.atlas === undefined || freshwater !== this.freshwater) {
      this.clear();
      this.freshwater = freshwater;
      let lastChunk: number | undefined;
      this.atlas = new RouteCorridors({
        worldSize: world.worldSize,
        heightAt: (x, y) => {
          const chunk = this.chunkKey(world.worldSize, x, y);
          if (chunk !== lastChunk) {
            this.touched.add(chunk);
            lastChunk = chunk;
          }
          return world.heightAt(x, y);
        },
        isCellUnlocked: world.isCellUnlocked?.bind(world), freshwater,
      }, PILGRIM_WALKER_PROFILE);
    }
    return this.atlas;
  }

  /** Price the return direction during the visit. Leave the active route and destination alone. */
  prepareReturn(world: TerrainSampler, walker: RoutedWalker & { homeX: number; homeY: number }): void {
    this.plan(world, walker, cellCentre({ x: walker.homeX, y: walker.homeY }));
  }

  private plan(world: TerrainSampler, walker: RoutedWalker, goal: RouteCell) {
    const atlas = this.map(world);
    let job = this.jobs.get(walker);
    if (!job || !job.matches(walker, goal)) {
      job = new WalkerSearch(atlas, walker, goal);
      this.jobs.set(walker, job);
    }
    return job.advance(this.pool);
  }

  recover(world: TerrainSampler, walker: RoutedWalker): 'ready' | 'pending' | 'blocked' {
    const result = this.plan(world, walker, { x: walker.goalX, y: walker.goalY });
    if (result.status === 'pending') return 'pending';
    if (!result.plan) return 'blocked';
    walker.route = [...result.plan.cells];
    walker.routeIndex = 0;
    this.jobs.delete(walker);
    return 'ready';
  }
}

/** Keep ordinary local routes exact. Only a miss pays for a connected corridor and a wider search. */
export class WalkerSearch {
  readonly atlas: RouteCorridors;
  private readonly start: RouteCell;
  private readonly goal: RouteCell;
  private local?: ResumableRouteSearch;
  private readonly detour: CorridorSearch;

  constructor(atlas: RouteCorridors, start: RouteCell, goal: RouteCell, triedLocal = false) {
    this.atlas = atlas;
    this.start = { x: start.x, y: start.y };
    this.goal = { x: goal.x, y: goal.y };
    if (!triedLocal && !atlas.knownDisconnected(start, goal)) {
      this.local = new ResumableRouteSearch(atlas.world, atlas.profile, start, goal, PILGRIM_ROUTE_TRIAL_EXPANSIONS);
    }
    this.detour = new CorridorSearch(atlas, this.start, this.goal);
  }

  matches(start: RouteCell, goal: RouteCell): boolean {
    return start.x === this.start.x && start.y === this.start.y && goal.x === this.goal.x && goal.y === this.goal.y;
  }

  advance(budget: RouteBudget) {
    if (this.local) {
      const result = this.local.advance(budget);
      if (result.status === 'found' || result.status === 'pending') return result;
      this.local = undefined;
    }
    return this.detour.advance(budget);
  }
}
