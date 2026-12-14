import { CHUNK_SIZE } from './constants.ts';
import {
  ResumableRouteSearch, labelSeaRegions, type RouteBudget, type RouteCell, type RouteSearchProgress,
} from './pathing.ts';
import { admitsEveryRise, isWalkableCell, type TerrainSampler, type TraversalProfile } from './traversal.ts';

const AREA = CHUNK_SIZE * CHUNK_SIZE;
const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

interface Region {
  readonly x: number;
  readonly y: number;
  component?: Region;
}

interface Tile {
  readonly labels: Int32Array;
  readonly regions: Region[];
}

const FULL = new Int32Array(AREA).fill(1);
const EMPTY = new Int32Array(AREA);
const PENDING = { status: 'pending', plan: null } as const;
const UNREACHABLE = { status: 'unreachable', plan: null } as const;

/** One terrain snapshot. Cardinal connectivity is exact only when all rises are passable and diagonals require both flanks. */
export class RouteCorridors {
  private readonly tiles = new Map<number, Tile>();
  readonly world: TerrainSampler;
  readonly profile: TraversalProfile;

  constructor(world: TerrainSampler, profile: TraversalProfile) {
    if (!admitsEveryRise(profile)) throw new Error('Corridor regions require unrestricted rises');
    this.world = world;
    this.profile = profile;
  }

  /** A drained component includes every connected tile. An unvisited tile cannot belong to it. */
  knownDisconnected(from: RouteCell, to: RouteCell): boolean {
    const component = (p: RouteCell) => this.region(Math.floor(p.x), Math.floor(p.y), false)?.component;
    return component(from) !== component(to);
  }

  private region(x: number, y: number, discover = true): Region | undefined {
    const { world, profile } = this;
    if (x < 0 || y < 0 || x >= world.worldSize || y >= world.worldSize) return;
    const left = x - x % CHUNK_SIZE, top = y - y % CHUNK_SIZE;
    const key = top * world.worldSize + left;
    let tile = this.tiles.get(key);
    if (!tile) {
      if (!discover) return;
      let open = 0;
      for (let dy = 0; dy < CHUNK_SIZE; dy++) {
        for (let dx = 0; dx < CHUNK_SIZE; dx++) {
          if (isWalkableCell(world, profile, left + dx, top + dy)) open++;
        }
      }
      const { labels, regionCount } = open === AREA ? { labels: FULL, regionCount: 1 }
        : open === 0 ? { labels: EMPTY, regionCount: 0 }
        : labelSeaRegions({
          worldSize: CHUNK_SIZE,
          heightAt: (dx, dy) => world.heightAt(left + dx, top + dy),
          isCellUnlocked: (dx, dy) => left + dx < world.worldSize && top + dy < world.worldSize &&
            world.isCellUnlocked?.(left + dx, top + dy) !== false,
          freshwater: { at: (dx, dy) => world.freshwater?.at(left + dx, top + dy) ?? 'none' },
        }, profile);
      tile = { labels, regions: Array.from({ length: regionCount }, () => ({ x: left, y: top })) };
      this.tiles.set(key, tile);
    }
    return tile.regions[tile.labels[(y - top) * CHUNK_SIZE + x - left] - 1];
  }

  /** Find a connected strip, leaving the choice of crossings and all climb pricing to cell A*. */
  *connect(from: RouteCell, to: RouteCell): Generator<void, TerrainSampler | null> {
    const start = this.region(Math.floor(from.x), Math.floor(from.y));
    const end = this.region(Math.floor(to.x), Math.floor(to.y));
    if (!start || !end || start.component !== end.component) return null;

    const parent = new Map<Region, Region | null>([[start, null]]);
    const frontier: Region[][] = [];
    let closest = Infinity;
    const enqueue = (r: Region) => {
      const h = (Math.abs(r.x - end.x) + Math.abs(r.y - end.y)) / CHUNK_SIZE;
      (frontier[h] ??= []).push(r);
      closest = Math.min(closest, h);
    };
    enqueue(start);
    while (closest < frontier.length) {
      const current = frontier[closest]?.pop();
      if (!current) { closest++; continue; }
      if (current === end) {
        // Allow one neighbouring chunk either side so A* can round corners and avoid risky climbs.
        const allowed = new Set<number>();
        const size = this.world.worldSize;
        for (let r: Region | null = end; r; r = parent.get(r) ?? null) {
          for (let dy = -CHUNK_SIZE; dy <= CHUNK_SIZE; dy += CHUNK_SIZE) {
            for (let dx = -CHUNK_SIZE; dx <= CHUNK_SIZE; dx += CHUNK_SIZE) {
              const x = r.x + dx, y = r.y + dy;
              if (x >= 0 && y >= 0 && x < size && y < size) allowed.add(y * size + x);
            }
          }
        }
        return {
          worldSize: size, freshwater: this.world.freshwater,
          heightAt: (x, y) => this.world.heightAt(x, y),
          isCellUnlocked: (x, y) => allowed.has((y - y % CHUNK_SIZE) * size + x - x % CHUNK_SIZE) &&
            this.world.isCellUnlocked?.(x, y) !== false,
        };
      }
      yield;
      for (const [dx, dy] of SIDES) {
        for (let i = 0; i < CHUNK_SIZE; i++) {
          const x = current.x + (dx === 0 ? i : dx > 0 ? CHUNK_SIZE - 1 : 0);
          const y = current.y + (dy === 0 ? i : dy > 0 ? CHUNK_SIZE - 1 : 0);
          if (this.region(x, y) !== current) continue;
          const next = this.region(x + dx, y + dy);
          if (!next || parent.has(next)) continue;
          parent.set(next, current);
          enqueue(next);
        }
      }
    }
    // Only a fully drained component proves disconnection for other homes.
    for (const r of parent.keys()) r.component = start;
    return null;
  }
}

// Charge four borders per region, including discovery of adjacent tiles.
const REGION_COST = CHUNK_SIZE * SIDES.length;

export class CorridorSearch {
  private readonly atlas: RouteCorridors;
  private readonly start: RouteCell;
  private readonly goal: RouteCell;
  private readonly connection: Generator<void, TerrainSampler | null>;
  private search?: ResumableRouteSearch;
  private regionWork = REGION_COST;
  private blocked = false;

  constructor(atlas: RouteCorridors, start: RouteCell, goal: RouteCell) {
    this.atlas = atlas;
    this.start = start;
    this.goal = goal;
    this.connection = atlas.connect(start, goal);
  }

  advance(pool: RouteBudget): RouteSearchProgress {
    if (this.blocked) return UNREACHABLE;
    while (!this.search) {
      const work = Math.min(pool.remaining, this.regionWork);
      pool.remaining -= work;
      this.regionWork -= work;
      if (this.regionWork > 0) return PENDING;
      this.regionWork = REGION_COST;
      const next = this.connection.next();
      if (!next.done) continue;
      if (!next.value) {
        this.blocked = true;
        return UNREACHABLE;
      }
      this.search = new ResumableRouteSearch(next.value, this.atlas.profile, this.start, this.goal, Infinity, Infinity);
    }
    return this.search.advance(pool);
  }
}
