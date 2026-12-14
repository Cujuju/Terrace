import {
  CorridorReachabilitySearch,
  CorridorSearch,
  ResumableRouteSearch,
  RouteCorridors,
  cellsAcross,
  floodReachableRegion,
  type ReachableRegion,
  type RouteBudget,
  type RouteCell,
} from '@terrace/shared';
import {
  PILGRIM_ROUTE_TRIAL_EXPANSIONS,
  PILGRIM_WALKER_PROFILE,
  isWalkableCell,
  type PilgrimWorld,
} from './pilgrimage.ts';
import { WalkerSearch } from './routes.ts';
import { canFoundStructureAt } from './structures-bridge.ts';

export const SETTLE_MIN_DISTANCE_CELLS = cellsAcross(4);

export const SETTLE_MAX_DISTANCE_CELLS = cellsAcross(20);

export const SETTLE_RING_SAMPLES = 48;

export const SETTLE_DISTANCE_STEPS = 16;

const TOTAL_RING_SAMPLES = SETTLE_RING_SAMPLES * SETTLE_DISTANCE_STEPS;

// Two local trials per tick: keeps ordinary local sites 1-tick while bounding extreme detours to a few ms.
export const SETTLE_SCAN_TICK_BUDGET = PILGRIM_ROUTE_TRIAL_EXPANSIONS * 2;

// Reserve one trial's work for the local settlement-ring flood so no tick runs both a full probe and a flood.
const SETTLE_FLOOD_WORK = PILGRIM_ROUTE_TRIAL_EXPANSIONS;

// Each ring sample or structure-recheck probes one 2x2 site; charging 1 unit bounds capacity-full bursts.
const CANDIDATE_SAMPLE_WORK = 1;

export const HOMESTEAD_EDGE_CELLS = 2;

export const HOMESTEAD_MIN_CELLS = 3;

export interface SettleOrigin {
  readonly x: number;
  readonly y: number;
}

export interface SettleSite {
  readonly x: number;
  readonly y: number;
  readonly goalX: number;
  readonly goalY: number;
}

export type SettlerSiteScanMode = 'reachability' | 'route';

export type SettlerSiteScanOutcome =
  | { readonly status: 'found'; readonly site: SettleSite; readonly planned: RouteCell[] }
  | { readonly status: 'pending' }
  | { readonly status: 'unreachable' };

const PENDING: SettlerSiteScanOutcome = { status: 'pending' };
const UNREACHABLE: SettlerSiteScanOutcome = { status: 'unreachable' };

function isBlockWalkable(terrain: PilgrimWorld, anchorX: number, anchorY: number): boolean {
  for (let dy = 0; dy < HOMESTEAD_EDGE_CELLS; dy++) {
    for (let dx = 0; dx < HOMESTEAD_EDGE_CELLS; dx++) {
      if (!isWalkableCell(terrain, anchorX + dx, anchorY + dy)) return false;
    }
  }
  return true;
}

function isBlockBuildable(world: PilgrimWorld, anchorX: number, anchorY: number): boolean {
  for (let dy = 0; dy < HOMESTEAD_EDGE_CELLS; dy++) {
    for (let dx = 0; dx < HOMESTEAD_EDGE_CELLS; dx++) {
      if (!canFoundStructureAt(world, anchorX + dx, anchorY + dy)) return false;
    }
  }
  return true;
}

export function isBlockSettleable(
  world: PilgrimWorld,
  anchorX: number,
  anchorY: number,
  terrain: PilgrimWorld = world,
): boolean {
  return isBlockWalkable(terrain, anchorX, anchorY) && isBlockBuildable(world, anchorX, anchorY);
}

type ScanStage =
  | 'init'
  | 'local-probe'
  | 'collect-rest'
  | 'flood'
  | 'near'
  | 'distant'
  | 'route-distant'
  | 'recheck-blocked'
  | 'done';

/** Resumable settler site scanner bound to one `RouteCorridors` snapshot. */
export class SettlerSiteScan {
  readonly atlas: RouteCorridors;
  private readonly origin: SettleOrigin;
  private readonly start: RouteCell;
  private readonly bearingOffset: number;
  private readonly mode: SettlerSiteScanMode;
  private stage: ScanStage = 'init';
  private sampleIndex = 0;
  private readonly seenAnchors = new Set<number>();
  private candidates: SettleSite[] = [];
  private blockedByStructures: SettleSite[] = [];
  private initPaused = false;
  private newlyFreed: SettleSite[] = [];
  private firstProbed: SettleSite | null = null;
  private localProbe?: ResumableRouteSearch;
  private near: SettleSite[] = [];
  private nearIndex = 0;
  private nearSearch?: WalkerSearch;
  private distant: SettleSite[] = [];
  private distantBatch: SettleSite[] = [];
  private reachSearch?: CorridorReachabilitySearch;
  private distantTarget?: SettleSite;
  private distantRoute?: CorridorSearch;

  constructor(
    atlas: RouteCorridors,
    origin: SettleOrigin,
    start: RouteCell,
    roll: number,
    mode: SettlerSiteScanMode,
  ) {
    this.atlas = atlas;
    this.origin = { x: origin.x, y: origin.y };
    this.start = { x: start.x, y: start.y };
    this.bearingOffset = ((roll % SETTLE_RING_SAMPLES) + SETTLE_RING_SAMPLES) % SETTLE_RING_SAMPLES;
    this.mode = mode;
  }

  private sampleRingStep(world: PilgrimWorld, terrain: PilgrimWorld): SettleSite | null {
    const index = this.sampleIndex++;
    const s = Math.floor(index / SETTLE_DISTANCE_STEPS);
    const d = index % SETTLE_DISTANCE_STEPS;
    const span = SETTLE_MAX_DISTANCE_CELLS - SETTLE_MIN_DISTANCE_CELLS;
    const bearing = ((this.bearingOffset + s) % SETTLE_RING_SAMPLES) / SETTLE_RING_SAMPLES;
    const angle = bearing * Math.PI * 2;
    const distance =
      SETTLE_MIN_DISTANCE_CELLS + (span * d) / Math.max(1, SETTLE_DISTANCE_STEPS - 1);
    const anchorX = Math.floor(this.origin.x + Math.cos(angle) * distance);
    const anchorY = Math.floor(this.origin.y + Math.sin(angle) * distance);
    const key = anchorY * terrain.worldSize + anchorX;
    if (this.seenAnchors.has(key)) return null;
    this.seenAnchors.add(key);
    if (!isBlockWalkable(terrain, anchorX, anchorY)) return null;
    const goalX = anchorX + HOMESTEAD_EDGE_CELLS / 2;
    const goalY = anchorY + HOMESTEAD_EDGE_CELLS / 2;
    if (this.atlas.knownDisconnected(this.start, { x: goalX, y: goalY })) return null;
    const site: SettleSite = { x: anchorX, y: anchorY, goalX, goalY };
    if (!isBlockBuildable(world, anchorX, anchorY)) {
      this.blockedByStructures.push(site);
      return null;
    }
    return site;
  }

  advance(world: PilgrimWorld, budget: RouteBudget): SettlerSiteScanOutcome {
    const terrain = this.atlas.world;

    for (;;) {
      if (this.stage === 'done') return UNREACHABLE;

      if (this.stage === 'init') {
        if (this.sampleIndex === 0) {
          if (budget.remaining <= 0) return PENDING;
          if (!isWalkableCell(terrain, Math.floor(this.start.x), Math.floor(this.start.y))) {
            this.stage = 'done';
            return UNREACHABLE;
          }
        }
        while (this.sampleIndex < TOTAL_RING_SAMPLES) {
          if (budget.remaining <= 0) {
            this.initPaused = true;
            return PENDING;
          }
          budget.remaining -= CANDIDATE_SAMPLE_WORK;
          const site = this.sampleRingStep(world, terrain);
          if (site === null) continue;
          this.candidates.push(site);
          this.firstProbed = site;
          this.localProbe = new ResumableRouteSearch(
            terrain,
            PILGRIM_WALKER_PROFILE,
            this.start,
            { x: site.goalX, y: site.goalY },
            PILGRIM_ROUTE_TRIAL_EXPANSIONS,
          );
          this.stage = 'local-probe';
          break;
        }
        if (this.stage === 'init') {
          if (this.initPaused && this.blockedByStructures.length > 0) {
            this.newlyFreed = [];
            this.stage = 'recheck-blocked';
            continue;
          }
          this.stage = 'done';
          return UNREACHABLE;
        }
      }

      if (this.stage === 'local-probe') {
        if (budget.remaining <= 0) return PENDING;
        const first = this.firstProbed!;
        const result = this.localProbe!.advance(budget);
        if (result.status === 'pending') return PENDING;
        this.localProbe = undefined;
        if (result.plan !== null && isBlockSettleable(world, first.x, first.y, terrain)) {
          this.stage = 'done';
          return { status: 'found', site: first, planned: this.mode === 'route' ? [...result.plan.cells] : [] };
        }
        this.stage = 'collect-rest';
      }

      if (this.stage === 'collect-rest') {
        while (this.sampleIndex < TOTAL_RING_SAMPLES) {
          if (budget.remaining <= 0) return PENDING;
          budget.remaining -= CANDIDATE_SAMPLE_WORK;
          const site = this.sampleRingStep(world, terrain);
          if (site !== null) this.candidates.push(site);
        }
        this.stage = 'flood';
      }

      if (this.stage === 'flood') {
        if (budget.remaining <= 0) return PENDING;
        budget.remaining = Math.max(0, budget.remaining - SETTLE_FLOOD_WORK);
        const reach = SETTLE_MAX_DISTANCE_CELLS + HOMESTEAD_EDGE_CELLS;
        const local: ReachableRegion = floodReachableRegion(terrain, PILGRIM_WALKER_PROFILE, this.start, {
          minX: Math.floor(this.origin.x - reach),
          minY: Math.floor(this.origin.y - reach),
          maxX: Math.ceil(this.origin.x + reach),
          maxY: Math.ceil(this.origin.y + reach),
        });
        for (const site of this.candidates) {
          if (local.has(site.goalX, site.goalY)) this.near.push(site);
          else this.distant.push(site);
        }
        this.candidates = [];
        this.nearIndex = 0;
        this.stage = 'near';
      }

      if (this.stage === 'near') {
        while (this.nearIndex < this.near.length) {
          const site = this.near[this.nearIndex];
          if (!isBlockSettleable(world, site.x, site.y, terrain)) {
            this.nearIndex++;
            this.nearSearch = undefined;
            continue;
          }
          if (this.mode === 'reachability') {
            this.stage = 'done';
            return { status: 'found', site, planned: [] };
          }
          if (budget.remaining <= 0) return PENDING;
          this.nearSearch ??= new WalkerSearch(
            this.atlas,
            this.start,
            { x: site.goalX, y: site.goalY },
            site === this.firstProbed,
          );
          const result = this.nearSearch.advance(budget);
          if (result.status === 'pending') return PENDING;
          this.nearSearch = undefined;
          if (result.plan !== null && isBlockSettleable(world, site.x, site.y, terrain)) {
            this.stage = 'done';
            return { status: 'found', site, planned: [...result.plan.cells] };
          }
          this.nearIndex++;
        }
        this.near = [];
        this.stage = 'distant';
      }

      if (this.stage === 'distant') {
        if (this.reachSearch === undefined) {
          this.distant = this.distant.filter((site) =>
            isBlockSettleable(world, site.x, site.y, terrain) &&
            !this.atlas.knownDisconnected(this.start, { x: site.goalX, y: site.goalY }),
          );
          if (this.distant.length === 0) {
            if (this.blockedByStructures.length > 0) {
              this.newlyFreed = [];
              this.stage = 'recheck-blocked';
              continue;
            }
            this.stage = 'done';
            return UNREACHABLE;
          }
          this.distantBatch = [...this.distant];
          this.reachSearch = new CorridorReachabilitySearch(
            this.atlas,
            this.start,
            this.distantBatch.map((site) => ({ x: site.goalX, y: site.goalY })),
          );
        }
        if (budget.remaining <= 0) return PENDING;
        const probe = this.reachSearch.advance(budget);
        if (probe.status === 'pending') return PENDING;
        this.reachSearch = undefined;
        if (probe.status === 'unreachable') {
          this.distant = [];
          this.distantBatch = [];
          if (this.blockedByStructures.length > 0) {
            this.newlyFreed = [];
            this.stage = 'recheck-blocked';
            continue;
          }
          this.stage = 'done';
          return UNREACHABLE;
        }
        const hit = this.distantBatch[probe.index];
        this.distantBatch = [];
        if (!isBlockSettleable(world, hit.x, hit.y, terrain)) {
          this.distant = this.distant.filter((site) => site !== hit);
          continue;
        }
        if (this.mode === 'reachability') {
          this.stage = 'done';
          return { status: 'found', site: hit, planned: [] };
        }
        this.distantTarget = hit;
        this.distantRoute = new CorridorSearch(this.atlas, this.start, { x: hit.goalX, y: hit.goalY });
        this.stage = 'route-distant';
      }

      if (this.stage === 'route-distant') {
        if (budget.remaining <= 0) return PENDING;
        const target = this.distantTarget!;
        const result = this.distantRoute!.advance(budget);
        if (result.status === 'pending') return PENDING;
        this.distantRoute = undefined;
        this.distantTarget = undefined;
        if (result.plan !== null && isBlockSettleable(world, target.x, target.y, terrain)) {
          this.stage = 'done';
          return { status: 'found', site: target, planned: [...result.plan.cells] };
        }
        this.distant = this.distant.filter((site) => site !== target);
        this.stage = 'distant';
      }

      if (this.stage === 'recheck-blocked') {
        // Every blocked-site list has at most TOTAL_RING_SAMPLES (768 <= SETTLE_SCAN_TICK_BUDGET).
        // Wait for enough budget to verify all blocked sites atomically in one tick so none freed between ticks is missed.
        const needed = this.blockedByStructures.length * CANDIDATE_SAMPLE_WORK;
        if (budget.remaining < needed) return PENDING;
        budget.remaining -= needed;
        for (const site of this.blockedByStructures) {
          if (
            !this.atlas.knownDisconnected(this.start, { x: site.goalX, y: site.goalY }) &&
            isBlockSettleable(world, site.x, site.y, terrain)
          ) {
            this.newlyFreed.push(site);
          }
        }
        if (this.newlyFreed.length === 0) {
          this.stage = 'done';
          return UNREACHABLE;
        }
        const freedSet = new Set(this.newlyFreed);
        this.blockedByStructures = this.blockedByStructures.filter((site) => !freedSet.has(site));
        this.candidates = this.newlyFreed;
        this.newlyFreed = [];
        const first = this.candidates[0];
        this.firstProbed = first;
        this.localProbe = new ResumableRouteSearch(
          terrain,
          PILGRIM_WALKER_PROFILE,
          this.start,
          { x: first.goalX, y: first.goalY },
          PILGRIM_ROUTE_TRIAL_EXPANSIONS,
        );
        this.stage = 'local-probe';
      }
    }
  }
}
