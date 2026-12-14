import {
  CHUNK_SIZE, MAX_HEIGHT, canProceedAlong, cellCentre, findRoute, forEachLineCell,
  isWalkableCell, navigableWaterProfile, withCachedClearance,
  type RouteCell, type TerrainSampler, type TraversalProfile,
} from '@terrace/shared';
import { SeaRegionIndex } from './sea-regions.ts';
import type { BoatWorld } from './fleet.ts';

const TILE_AREA = CHUNK_SIZE * CHUNK_SIZE;
// A flood scans each cell once and dequeues each wet cell once.
const COMPLETE_FLOOD = TILE_AREA * 2;
const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

interface Tile {
  readonly x: number;
  readonly y: number;
  readonly regions: SeaRegionIndex;
  stale: boolean;
}

interface Crossing {
  tile: Tile;
  region: number;
  entry: RouteCell;
  exit: RouteCell;
  previous: Crossing | null;
  priority: number;
}

/** One step expands a component or refines the crossing of one chunk. */
export interface SearchPool { remaining: number }

function cell(point: RouteCell): RouteCell {
  return { x: Math.floor(point.x), y: Math.floor(point.y) };
}

/** Label only touched chunks. An edge joins two local components through adjacent navigable cells. */
export class SeaChart {
  readonly world: BoatWorld;
  readonly profile: TraversalProfile;
  readonly draft: number;
  readonly beamRadius: number;
  readonly turnRadius: number;
  private readonly tiles = new Map<number, Tile>();
  beam: TerrainSampler;
  channel: TerrainSampler;
  turning: TerrainSampler;
  revision = 0;

  constructor(world: BoatWorld, draft: number, beamRadius: number, turnRadius: number) {
    this.world = world;
    this.profile = navigableWaterProfile(draft);
    this.draft = draft;
    this.beamRadius = beamRadius;
    this.turnRadius = turnRadius;
    this.beam = this.sampler(beamRadius);
    // At the gunwale the pose probes another beam radius beyond the centre.
    this.channel = this.sampler(beamRadius * 2);
    this.turning = this.sampler(turnRadius);
  }

  private sampler(radius: number): TerrainSampler {
    const world = this.world;
    return withCachedClearance({
      worldSize: world.worldSize,
      heightAt: (x, y) => world.isCellUnlocked(x, y) ? world.heightAt(x, y) : MAX_HEIGHT,
    }, radius);
  }

  invalidate(minX: number, minY: number, maxX: number, maxY: number): void {
    this.revision++;
    this.beam = this.sampler(this.beamRadius);
    this.channel = this.sampler(this.beamRadius * 2);
    this.turning = this.sampler(this.turnRadius);
    const firstCol = Math.max(0, Math.floor((minX - this.turnRadius) / CHUNK_SIZE));
    const firstRow = Math.max(0, Math.floor((minY - this.turnRadius) / CHUNK_SIZE));
    const size = this.world.worldSize;
    for (let y = firstRow * CHUNK_SIZE; y <= maxY + this.turnRadius && y < size; y += CHUNK_SIZE) {
      for (let x = firstCol * CHUNK_SIZE; x <= maxX + this.turnRadius && x < size; x += CHUNK_SIZE) {
        const key = y * size + x;
        const tile = this.tiles.get(key);
        if (!tile) continue;
        tile.stale = true;
        this.tiles.delete(key);
      }
    }
  }

  get tileCount(): number { return this.tiles.size; }

  tileAt(x: number, y: number): Tile {
    const left = Math.floor(x / CHUNK_SIZE) * CHUNK_SIZE;
    const top = Math.floor(y / CHUNK_SIZE) * CHUNK_SIZE;
    const key = top * this.world.worldSize + left;
    let tile = this.tiles.get(key);
    if (!tile) {
      const regions = new SeaRegionIndex(CHUNK_SIZE, this.draft);
      regions.advance({
        worldSize: CHUNK_SIZE,
        heightAt: (dx, dy) => left + dx >= this.world.worldSize || top + dy >= this.world.worldSize
          ? MAX_HEIGHT : this.channel.heightAt(left + dx, top + dy),
      }, COMPLETE_FLOOD);
      tile = { x: left, y: top, regions, stale: false };
      this.tiles.set(key, tile);
    }
    return tile;
  }
}

function region(tile: Tile, x: number, y: number): number {
  return tile.regions.at(x - tile.x, y - tile.y);
}

export class Passage {
  private readonly chart: SeaChart;
  private readonly pending: Generator<void, RouteCell[] | null>;
  private readonly visited = new Set<Tile>();
  private revision: number;
  readonly start: RouteCell;
  readonly goal: RouteCell;
  private readonly margin: number;
  // Undefined while pending, null once the reachable frontier is exhausted.
  cells: RouteCell[] | null | undefined;
  direct = false;

  constructor(chart: SeaChart, start: RouteCell, goal: RouteCell, margin = Infinity) {
    this.chart = chart;
    this.revision = chart.revision;
    this.start = cell(start);
    this.goal = cell(goal);
    this.margin = margin;
    this.pending = this.plan();
  }

  get stale(): boolean {
    if (this.revision === this.chart.revision) return false;
    if (this.direct && !this.clearLine()) return true;
    if (this.cells === null && this.visited.size === 0) return true;
    for (const tile of this.visited) if (tile.stale) return true;
    this.revision = this.chart.revision;
    return false;
  }

  private clearLine(): boolean {
    const from = cellCentre(this.start), to = cellCentre(this.goal);
    return canProceedAlong(this.chart.channel, this.chart.profile, from.x, from.y, to.x, to.y);
  }

  advance(pool: SearchPool): void {
    while (this.cells === undefined && pool.remaining > 0) {
      pool.remaining--;
      const step = this.pending.next();
      if (step.done) this.cells = step.value;
    }
  }

  private tile(x: number, y: number): Tile {
    const tile = this.chart.tileAt(x, y);
    this.visited.add(tile);
    return tile;
  }

  // A moored hull can fit closer to a bank than a cell-centred crossing.
  private approach(point: RouteCell): RouteCell | null {
    const { channel, beam, profile } = this.chart;
    if (isWalkableCell(channel, profile, point.x, point.y)) return point;
    if (!isWalkableCell(beam, profile, point.x, point.y)) return null;
    for (const [dx, dy] of SIDES) {
      const x = point.x + dx, y = point.y + dy;
      if (isWalkableCell(channel, profile, x, y)) return { x, y };
    }
    return null;
  }

  private *plan(): Generator<void, RouteCell[] | null> {
    const { chart } = this;
    const start = this.approach(this.start), goal = this.approach(this.goal);
    if (!start || !goal) return null;
    if (start === this.start && goal === this.goal && this.clearLine()) {
      this.direct = true;
      const cells: RouteCell[] = [];
      forEachLineCell(start.x, start.y, goal.x, goal.y, (x, y) => cells.push({ x, y }));
      return cells;
    }
    const first = this.tile(start.x, start.y);
    const last = this.tile(goal.x, goal.y);
    const destination = region(last, goal.x, goal.y);
    const origin = region(first, start.x, start.y);
    const frontier: Crossing[] = [
      { tile: first, region: origin, entry: start, exit: start, previous: null, priority: 0 },
    ];
    const seen = new Map<Tile, Set<number>>([[first, new Set([origin])]]);
    while (frontier.length) {
      const current = frontier.pop()!;
      const { tile } = current;
      if (tile === last && current.region === destination) {
        const cells = yield* this.refine(current, goal);
        if (cells && start !== this.start) cells.unshift(this.start);
        if (cells && goal !== this.goal) cells.push(this.goal);
        return cells;
      }
      yield;
      for (const [dx, dy] of SIDES) {
        const left = tile.x + dx * CHUNK_SIZE, top = tile.y + dy * CHUNK_SIZE;
        if (left < 0 || top < 0 || left >= chart.world.worldSize || top >= chart.world.worldSize) continue;
        // Patrols can choose another spoke. Dispatches may need the whole sea.
        if (left > Math.max(start.x, goal.x) + this.margin || left + CHUNK_SIZE <= Math.min(start.x, goal.x) - this.margin ||
            top > Math.max(start.y, goal.y) + this.margin || top + CHUNK_SIZE <= Math.min(start.y, goal.y) - this.margin) continue;
        let neighbour: Tile | undefined;
        for (let i = 0; i < CHUNK_SIZE; i++) {
          const x = tile.x + (dx === 0 ? i : dx > 0 ? CHUNK_SIZE - 1 : 0);
          const y = tile.y + (dy === 0 ? i : dy > 0 ? CHUNK_SIZE - 1 : 0);
          if (region(tile, x, y) !== current.region) continue;
          neighbour ??= this.tile(left, top);
          const next = region(neighbour, x + dx, y + dy);
          if (!next || seen.get(neighbour)?.has(next)) continue;
          const ids = seen.get(neighbour) ?? new Set<number>();
          ids.add(next);
          seen.set(neighbour, ids);
          // Hold course through open water. Centre on the opening near a bank.
          let end = i;
          while (end + 1 < CHUNK_SIZE) {
            const ex = dx === 0 ? tile.x + end + 1 : x;
            const ey = dy === 0 ? tile.y + end + 1 : y;
            if (region(tile, ex, ey) !== current.region || region(neighbour, ex + dx, ey + dy) !== next) break;
            end++;
          }
          const across = dx === 0 ? current.entry.x - tile.x : current.entry.y - tile.y;
          const mid = across >= i + chart.turnRadius && across <= end - chart.turnRadius
            ? across : Math.floor((i + end) / 2);
          const exit = { x: dx === 0 ? tile.x + mid : x, y: dy === 0 ? tile.y + mid : y };
          const entry = { x: exit.x + dx, y: exit.y + dy };
          // Nearest chunk first. Equal priorities retain discovery order.
          const priority = (left - last.x) ** 2 + (top - last.y) ** 2;
          let at = frontier.length;
          while (at && frontier[at - 1].priority <= priority) at--;
          frontier.splice(at, 0, { tile: neighbour, region: next, previous: current, entry, exit, priority });
        }
      }
    }
    return null;
  }

  private *refine(end: Crossing, goal: RouteCell): Generator<void, RouteCell[] | null> {
    const crossings: Crossing[] = [];
    for (let c: Crossing | null = end; c; c = c.previous) crossings.push(c);
    const cells: RouteCell[] = [];
    const { chart } = this;
    for (let i = crossings.length - 1; i >= 0; i--) {
      yield;
      const { entry, tile } = crossings[i];
      const exit = i ? crossings[i - 1].exit : goal;
      const from = { x: entry.x - tile.x, y: entry.y - tile.y };
      const to = { x: exit.x - tile.x, y: exit.y - tile.y };
      // Stay inside the labelled chunk. Only narrow crossings relax turning room.
      const cross = (terrain: TerrainSampler, limit?: number) => findRoute({
        worldSize: CHUNK_SIZE,
        heightAt: (x, y) => tile.x + x >= chart.world.worldSize || tile.y + y >= chart.world.worldSize
          ? MAX_HEIGHT : terrain.heightAt(tile.x + x, tile.y + y),
      }, chart.profile, from, to, limit);
      const local = cross(chart.turning, TILE_AREA) ?? cross(chart.channel);
      if (!local) return null;
      for (const p of local.cells) cells.push({ x: p.x + tile.x, y: p.y + tile.y });
    }
    return cells;
  }
}
