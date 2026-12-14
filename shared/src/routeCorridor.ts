import { CHUNK_SIZE } from './constants.ts';
import {
  CHUNK_AREA,
  CHUNK_SIDES,
  PortalOpenSet,
  buildTilePortals,
  createChunkDijkstraScratch,
  runIntraChunkDijkstra,
  type CorridorRegion,
  type CorridorTile,
  type IntraEdge,
} from './corridorPortals.ts';
import { NO_FRESHWATER } from './freshwater.ts';
import {
  ResumableRouteSearch,
  labelSeaRegions,
  octileHeuristic,
  type RouteBudget,
  type RouteCell,
  type RouteSearchProgress,
} from './pathing.ts';
import {
  admitsEveryRise,
  admitsFreshwater,
  admitsHeight,
  type TerrainSampler,
  type TraversalProfile,
} from './traversal.ts';

// Charge four borders per region in unweighted connectivity, including adjacent discovery.
const REGION_COST = CHUNK_SIZE * CHUNK_SIDES.length;
// Portal work weights reflect real work: cached pop, first-time 4-border scan, new-tile scan, and 16x16 Dijkstra.
const PORTAL_STEP_WORK = CHUNK_SIZE;
const PORTAL_BUILD_WORK = REGION_COST;
const TILE_DISCOVER_WORK = CHUNK_SIZE * 2;
const CHUNK_DIJKSTRA_WORK = CHUNK_AREA / 2;

const FULL = new Int32Array(CHUNK_AREA).fill(1);
const EMPTY = new Int32Array(CHUNK_AREA);
const PENDING = { status: 'pending', plan: null } as const;
const UNREACHABLE = { status: 'unreachable', plan: null } as const;

/** One terrain snapshot. Cardinal connectivity is exact only when all rises are passable and diagonals require both flanks. */
export class RouteCorridors {
  private readonly tiles = new Map<number, CorridorTile>();
  private readonly scanWalkable = new Uint8Array(CHUNK_AREA);
  private readonly scanHeights = new Float64Array(CHUNK_AREA);
  private readonly dijkstraScratch = createChunkDijkstraScratch();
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

  private tileAt(left: number, top: number, discover = true): CorridorTile | undefined {
    const { world, profile } = this;
    const size = world.worldSize;
    if (left < 0 || top < 0 || left >= size || top >= size) return undefined;
    const key = top * size + left;
    let tile = this.tiles.get(key);
    if (tile || !discover) return tile;

    const freshwater = world.freshwater ?? NO_FRESHWATER;
    const walkable = this.scanWalkable;
    const heights = this.scanHeights;
    let open = 0;
    let minH = Infinity;
    let maxH = -Infinity;

    for (let dy = 0; dy < CHUNK_SIZE; dy++) {
      const cy = top + dy;
      const row = dy * CHUNK_SIZE;
      for (let dx = 0; dx < CHUNK_SIZE; dx++) {
        const cx = left + dx;
        const idx = row + dx;
        if (cx >= size || cy >= size || world.isCellUnlocked?.(cx, cy) === false) {
          walkable[idx] = 0;
          continue;
        }
        const h = world.heightAt(cx, cy);
        if (!admitsHeight(profile, h) || !admitsFreshwater(profile.freshwater, freshwater.at(cx, cy))) {
          walkable[idx] = 0;
          continue;
        }
        walkable[idx] = 1;
        heights[idx] = h;
        open++;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }

    const flat = open === 0 || (open === CHUNK_AREA && minH === maxH);
    const { labels, regionCount } = open === CHUNK_AREA ? { labels: FULL, regionCount: 1 }
      : open === 0 ? { labels: EMPTY, regionCount: 0 }
      : labelSeaRegions({
        worldSize: CHUNK_SIZE,
        heightAt: (dx, dy) => heights[dy * CHUNK_SIZE + dx],
        isCellUnlocked: (dx, dy) => walkable[dy * CHUNK_SIZE + dx] === 1,
      }, profile);

    tile = {
      left,
      top,
      labels,
      regions: Array.from({ length: regionCount }, () => ({ x: left, y: top })),
      flat,
      flatHeight: open > 0 ? minH : 0,
      heights: flat ? null : heights.slice(),
      portalsBuilt: false,
      portalCells: [],
      interEdges: null,
      intraEdges: null,
    };
    this.tiles.set(key, tile);
    return tile;
  }

  private region(x: number, y: number, discover = true): CorridorRegion | undefined {
    const size = this.world.worldSize;
    if (x < 0 || y < 0 || x >= size || y >= size) return undefined;
    const left = x - x % CHUNK_SIZE;
    const top = y - y % CHUNK_SIZE;
    const tile = this.tileAt(left, top, discover);
    if (!tile) return undefined;
    return tile.regions[tile.labels[(y - top) * CHUNK_SIZE + x - left] - 1];
  }

  private corridorSampler(chunks: ReadonlySet<number>): TerrainSampler {
    const size = this.world.worldSize;
    return {
      worldSize: size,
      freshwater: this.world.freshwater,
      heightAt: (x, y) => this.world.heightAt(x, y),
      isCellUnlocked: (x, y) => chunks.has((y - y % CHUNK_SIZE) * size + x - x % CHUNK_SIZE) &&
        this.world.isCellUnlocked?.(x, y) !== false,
    };
  }

  private addChunkHalo(allowed: Set<number>, left: number, top: number): void {
    const size = this.world.worldSize;
    for (let dy = -CHUNK_SIZE; dy <= CHUNK_SIZE; dy += CHUNK_SIZE) {
      for (let dx = -CHUNK_SIZE; dx <= CHUNK_SIZE; dx += CHUNK_SIZE) {
        const x = left + dx;
        const y = top + dy;
        if (x >= 0 && y >= 0 && x < size && y < size) allowed.add(y * size + x);
      }
    }
  }

  /** Sliced multi-target connectivity search. Returns index of the first reached goal, or -1 after draining. */
  *connectAny(from: RouteCell, goals: ReadonlyArray<RouteCell>): Generator<number, number> {
    const start = this.region(Math.floor(from.x), Math.floor(from.y));
    if (!start) return -1;

    const goalMap = new Map<CorridorRegion, number>();
    let targetX = start.x;
    let targetY = start.y;
    for (let i = 0; i < goals.length; i++) {
      const r = this.region(Math.floor(goals[i].x), Math.floor(goals[i].y));
      if (!r || r.component !== start.component) continue;
      if (r === start) return i;
      if (!goalMap.has(r)) {
        if (goalMap.size === 0) { targetX = r.x; targetY = r.y; }
        goalMap.set(r, i);
      }
    }
    if (goalMap.size === 0) return -1;

    const visited = new Set<CorridorRegion>([start]);
    const frontier: CorridorRegion[][] = [];
    let closest = Infinity;
    const enqueue = (r: CorridorRegion) => {
      const h = (Math.abs(r.x - targetX) + Math.abs(r.y - targetY)) / CHUNK_SIZE;
      (frontier[h] ??= []).push(r);
      closest = Math.min(closest, h);
    };
    enqueue(start);

    while (closest < frontier.length) {
      const current = frontier[closest]?.pop();
      if (!current) { closest++; continue; }
      const hit = goalMap.get(current);
      if (hit !== undefined) return hit;
      yield REGION_COST;
      for (const [dx, dy] of CHUNK_SIDES) {
        for (let i = 0; i < CHUNK_SIZE; i++) {
          const x = current.x + (dx === 0 ? i : dx > 0 ? CHUNK_SIZE - 1 : 0);
          const y = current.y + (dy === 0 ? i : dy > 0 ? CHUNK_SIZE - 1 : 0);
          if (this.region(x, y) !== current) continue;
          const next = this.region(x + dx, y + dy);
          if (!next || visited.has(next)) continue;
          visited.add(next);
          enqueue(next);
        }
      }
    }
    for (const r of visited) r.component = start;
    return -1;
  }

  /** Yields discovery work while checking whether a direct octile-optimal path is flat and unobstructed. */
  private *octileFlatCorridor(
    startX: number,
    startY: number,
    goalX: number,
    goalY: number,
  ): Generator<number, Set<number> | null> {
    const startTile = this.tileAt(startX - startX % CHUNK_SIZE, startY - startY % CHUNK_SIZE, false);
    if (!startTile || !startTile.flat || startTile.labels !== FULL) return null;
    const targetHeight = startTile.flatHeight;
    const allowed = new Set<number>();
    const checked = new Set<number>();
    const size = this.world.worldSize;

    const probeChunk = (x: number, y: number): 'seen' | 'cached' | 'discovered' | 'miss' => {
      const left = x - x % CHUNK_SIZE;
      const top = y - y % CHUNK_SIZE;
      const key = top * size + left;
      if (checked.has(key)) return 'seen';
      const existing = this.tileAt(left, top, false);
      const tile = existing ?? this.tileAt(left, top, true);
      if (!tile || !tile.flat || tile.labels !== FULL || tile.flatHeight !== targetHeight) return 'miss';
      checked.add(key);
      this.addChunkHalo(allowed, left, top);
      return existing ? 'cached' : 'discovered';
    };

    const verify = function* (x: number, y: number): Generator<number, boolean> {
      const res = probeChunk(x, y);
      if (res === 'discovered') yield REGION_COST;
      else if (res === 'cached') yield PORTAL_STEP_WORK;
      return res !== 'miss';
    };

    let x = startX;
    let y = startY;
    if (!(yield* verify(x, y))) return null;
    while (x !== goalX || y !== goalY) {
      const sx = Math.sign(goalX - x);
      const sy = Math.sign(goalY - y);
      if (sx !== 0 && sy !== 0) {
        if (!(yield* verify(x + sx, y)) || !(yield* verify(x, y + sy))) return null;
      }
      x += sx;
      y += sy;
      if (!(yield* verify(x, y))) return null;
    }
    return allowed;
  }

  /** Proves connectivity cheaply, then runs weighted chunk-portal A* to pick a low-cost corridor. */
  *connect(from: RouteCell, to: RouteCell): Generator<number, TerrainSampler | null> {
    const startX = Math.floor(from.x), startY = Math.floor(from.y);
    const goalX = Math.floor(to.x), goalY = Math.floor(to.y);
    const start = this.region(startX, startY);
    const end = this.region(goalX, goalY);
    if (!start || !end || start.component !== end.component) return null;

    // Phase 1: unweighted connectivity proves disconnection cheaply before weighted planning.
    const parent = new Map<CorridorRegion, CorridorRegion | null>([[start, null]]);
    const frontier: CorridorRegion[][] = [];
    let closest = Infinity;
    const enqueue = (r: CorridorRegion) => {
      const h = (Math.abs(r.x - end.x) + Math.abs(r.y - end.y)) / CHUNK_SIZE;
      (frontier[h] ??= []).push(r);
      closest = Math.min(closest, h);
    };
    enqueue(start);
    let reached = false;
    while (closest < frontier.length) {
      const current = frontier[closest]?.pop();
      if (!current) { closest++; continue; }
      if (current === end) { reached = true; break; }
      yield REGION_COST;
      for (const [dx, dy] of CHUNK_SIDES) {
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
    if (!reached) {
      for (const r of parent.keys()) r.component = start;
      return null;
    }

    const octileAllowed = yield* this.octileFlatCorridor(startX, startY, goalX, goalY);
    if (octileAllowed !== null) return this.corridorSampler(octileAllowed);

    return yield* this.weightedCorridor(startX, startY, goalX, goalY);
  }

  private *weightedCorridor(
    startX: number,
    startY: number,
    goalX: number,
    goalY: number,
  ): Generator<number, TerrainSampler | null> {
    const size = this.world.worldSize;
    const goalLeft = goalX - goalX % CHUNK_SIZE;
    const goalTop = goalY - goalY % CHUNK_SIZE;
    const goalLocal = (goalY - goalTop) * CHUNK_SIZE + (goalX - goalLeft);
    const startKey = startY * size + startX;
    const goalKey = goalY * size + goalX;

    const open = new PortalOpenSet();
    const gScore = new Map<number, number>([[startKey, 0]]);
    const cameFrom = new Map<number, number>();
    const startH = octileHeuristic(goalX - startX, goalY - startY);
    open.push({ key: startKey, x: startX, y: startY, g: 0, f: startH, h: startH });

    const relax = (nx: number, ny: number, tentativeG: number, fromKey: number) => {
      const nKey = ny * size + nx;
      const known = gScore.get(nKey);
      if (known !== undefined && tentativeG >= known) return;
      gScore.set(nKey, tentativeG);
      cameFrom.set(nKey, fromKey);
      const h = octileHeuristic(goalX - nx, goalY - ny);
      open.push({ key: nKey, x: nx, y: ny, g: tentativeG, f: tentativeG + h, h });
    };

    let discovered = 0;
    const discoverTile = (left: number, top: number) => {
      const existing = this.tileAt(left, top, false);
      if (existing) return existing;
      discovered++;
      return this.tileAt(left, top, true);
    };

    while (open.size > 0) {
      const current = open.pop()!;
      if (current.g > (gScore.get(current.key) ?? Infinity)) continue;
      if (current.key === goalKey) {
        const allowed = new Set<number>();
        let key: number | undefined = goalKey;
        while (key !== undefined) {
          const cx = key % size;
          const cy = Math.floor(key / size);
          this.addChunkHalo(allowed, cx - cx % CHUNK_SIZE, cy - cy % CHUNK_SIZE);
          if (key === startKey) break;
          key = cameFrom.get(key);
        }
        return this.corridorSampler(allowed);
      }

      const left = current.x - current.x % CHUNK_SIZE;
      const top = current.y - current.y % CHUNK_SIZE;
      const tile = this.tileAt(left, top, true)!;
      const builtNow = !tile.portalsBuilt;
      discovered = 0;
      if (builtNow) buildTilePortals(tile, this.world, this.profile, discoverTile);

      const localU = (current.y - top) * CHUNK_SIZE + (current.x - left);
      const inGoalTile = left === goalLeft && top === goalTop;
      let stepWork = PORTAL_STEP_WORK + (builtNow ? PORTAL_BUILD_WORK : 0) + discovered * TILE_DISCOVER_WORK;

      const inter = tile.interEdges?.get(localU);
      if (inter) {
        for (let i = 0; i < inter.length; i++) {
          const edge = inter[i];
          relax(edge.toX, edge.toY, current.g + edge.cost, current.key);
        }
      }

      if (tile.flat && tile.labels === FULL) {
        for (let i = 0; i < tile.portalCells.length; i++) {
          const localW = tile.portalCells[i];
          if (localW === localU) continue;
          const wy = top + ((localW / CHUNK_SIZE) | 0);
          const wx = left + (localW % CHUNK_SIZE);
          relax(wx, wy, current.g + octileHeuristic(wx - current.x, wy - current.y), current.key);
        }
        if (current.key === startKey) {
          // Symmetric to goalTile: start can step directly across an equal-height flat border to that neighbour's portals.
          for (const [dx, dy] of CHUNK_SIDES) {
            const nLeft = left + dx * CHUNK_SIZE;
            const nTop = top + dy * CHUNK_SIZE;
            const nTile = this.tileAt(nLeft, nTop, false);
            if (!nTile || !nTile.flat || nTile.labels !== FULL || nTile.flatHeight !== tile.flatHeight) continue;
            buildTilePortals(nTile, this.world, this.profile, discoverTile);
            for (let i = 0; i < nTile.portalCells.length; i++) {
              const localW = nTile.portalCells[i];
              const wy = nTop + ((localW / CHUNK_SIZE) | 0);
              const wx = nLeft + (localW % CHUNK_SIZE);
              relax(wx, wy, current.g + octileHeuristic(wx - current.x, wy - current.y), current.key);
            }
          }
        }
        if (inGoalTile) {
          relax(goalX, goalY, current.g + octileHeuristic(goalX - current.x, goalY - current.y), current.key);
        } else if (Math.abs(left - goalLeft) + Math.abs(top - goalTop) === CHUNK_SIZE) {
          // Two adjacent equal-height flat full chunks form one unobstructed rectangle, so direct octile reach to goal is exact.
          const gTile = this.tileAt(goalLeft, goalTop, false);
          if (gTile && gTile.flat && gTile.labels === FULL && gTile.flatHeight === tile.flatHeight) {
            relax(goalX, goalY, current.g + octileHeuristic(goalX - current.x, goalY - current.y), current.key);
          }
        }
      } else {
        const isPortal = tile.interEdges?.has(localU) ?? false;
        let cached = isPortal ? tile.intraEdges?.get(localU) : undefined;
        let dist: Float64Array | undefined;
        if (!cached || inGoalTile) {
          dist = runIntraChunkDijkstra(tile, localU, this.world, this.profile, this.dijkstraScratch);
          stepWork += CHUNK_DIJKSTRA_WORK;
          if (!cached) {
            const edges: IntraEdge[] = [];
            for (let i = 0; i < tile.portalCells.length; i++) {
              const localW = tile.portalCells[i];
              if (localW === localU) continue;
              const d = dist[localW];
              if (d < Infinity) edges.push({ local: localW, cost: d });
            }
            if (isPortal) (tile.intraEdges ??= new Map()).set(localU, edges);
            cached = edges;
          }
        }
        for (let i = 0; i < cached.length; i++) {
          const edge = cached[i];
          const wy = top + ((edge.local / CHUNK_SIZE) | 0);
          const wx = left + (edge.local % CHUNK_SIZE);
          relax(wx, wy, current.g + edge.cost, current.key);
        }
        if (inGoalTile && dist !== undefined && dist[goalLocal] < Infinity) {
          relax(goalX, goalY, current.g + dist[goalLocal], current.key);
        }
      }
      yield stepWork;
    }
    return null;
  }
}

export class CorridorSearch {
  private readonly atlas: RouteCorridors;
  private readonly start: RouteCell;
  private readonly goal: RouteCell;
  private readonly connection: Generator<number, TerrainSampler | null>;
  private search?: ResumableRouteSearch;
  private stepWork = REGION_COST;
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
      const work = Math.min(pool.remaining, this.stepWork);
      pool.remaining -= work;
      this.stepWork -= work;
      if (this.stepWork > 0) return PENDING;
      const next = this.connection.next();
      if (!next.done) {
        this.stepWork = next.value;
        continue;
      }
      if (!next.value) {
        this.blocked = true;
        return UNREACHABLE;
      }
      this.search = new ResumableRouteSearch(next.value, this.atlas.profile, this.start, this.goal, Infinity, Infinity);
    }
    return this.search.advance(pool);
  }
}

export type CorridorReachabilityProgress =
  | { readonly status: 'pending' }
  | { readonly status: 'found'; readonly index: number }
  | { readonly status: 'unreachable' };

/** Resumable multi-target connectivity probe over a shared `RouteCorridors` snapshot. */
export class CorridorReachabilitySearch {
  private readonly probe: Generator<number, number>;
  private stepWork = REGION_COST;
  private outcome: CorridorReachabilityProgress | null = null;

  constructor(atlas: RouteCorridors, start: RouteCell, goals: ReadonlyArray<RouteCell>) {
    this.probe = atlas.connectAny(start, goals);
  }

  advance(pool: RouteBudget): CorridorReachabilityProgress {
    if (this.outcome !== null) return this.outcome;
    for (;;) {
      const work = Math.min(pool.remaining, this.stepWork);
      pool.remaining -= work;
      this.stepWork -= work;
      if (this.stepWork > 0) return { status: 'pending' };
      const next = this.probe.next();
      if (!next.done) {
        this.stepWork = next.value;
        continue;
      }
      this.outcome = next.value >= 0
        ? { status: 'found', index: next.value }
        : { status: 'unreachable' };
      return this.outcome;
    }
  }
}
