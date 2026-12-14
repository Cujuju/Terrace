import {
  CHUNK_SIZE, MAX_HEIGHT, admitsHeight, canProceedAlong, cellCentre, findRoute, forEachLineCell,
  isWalkableCell, navigableWaterProfile, withCachedClearance,
  type RouteCell, type TerrainSampler, type TraversalProfile,
} from '@terrace/shared';
import type { BoatWorld } from './fleet.ts';

const TILE_AREA = CHUNK_SIZE * CHUNK_SIZE;
const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const CARDINAL_NEIGHBOURS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
// Bound active disconnection certificates across a chart so tile watch lists stay O(1).
const MAX_DISCONNECTION_CERTIFICATES = 64;

const OPEN_TILE_LABELS = new Uint8Array(TILE_AREA).fill(1);
const floodQueue = new Int32Array(TILE_AREA);
const floodWalkable = new Uint8Array(TILE_AREA);
let scratchHeights = new Float64Array(0);

interface Disconnection {
  readonly seen: ReadonlyMap<Tile, ReadonlySet<number>>;
  readonly exits: readonly RouteCell[];
  stale: boolean;
}

interface Tile {
  readonly x: number;
  readonly y: number;
  readonly labels: Uint8Array;
  readonly disconnections: Disconnection[];
  readonly watchedBy: Disconnection[];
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

function discOffsets(radius: number): ReadonlyArray<readonly [number, number]> {
  const offsets: Array<readonly [number, number]> = [];
  const bound = Math.ceil(radius);
  const limit = radius * radius;
  for (let dy = -bound; dy <= bound; dy++) {
    for (let dx = -bound; dx <= bound; dx++) {
      if (dx * dx + dy * dy <= limit) offsets.push([dx, dy]);
    }
  }
  return offsets;
}

function labelChunk(
  world: BoatWorld,
  profile: TraversalProfile,
  left: number,
  top: number,
  radius: number,
  disc: ReadonlyArray<readonly [number, number]>,
): Uint8Array {
  const size = world.worldSize;
  const span = CHUNK_SIZE + 2 * radius;
  const needed = span * span;
  if (scratchHeights.length < needed) scratchHeights = new Float64Array(needed);

  let allOpen = left + CHUNK_SIZE <= size && top + CHUNK_SIZE <= size;
  for (let py = 0; py < span; py++) {
    const wy = top - radius + py;
    const row = py * span;
    if (wy < 0 || wy >= size) {
      for (let px = 0; px < span; px++) scratchHeights[row + px] = -Infinity;
      continue;
    }
    for (let px = 0; px < span; px++) {
      const wx = left - radius + px;
      if (wx < 0 || wx >= size) {
        scratchHeights[row + px] = -Infinity;
        continue;
      }
      const height = world.isCellUnlocked(wx, wy) ? world.heightAt(wx, wy) : MAX_HEIGHT;
      scratchHeights[row + px] = height;
      if (allOpen && !admitsHeight(profile, height)) allOpen = false;
    }
  }
  if (allOpen) return OPEN_TILE_LABELS;

  for (let dy = 0; dy < CHUNK_SIZE; dy++) {
    const wy = top + dy;
    const rowOffset = dy * CHUNK_SIZE;
    for (let dx = 0; dx < CHUNK_SIZE; dx++) {
      const wx = left + dx;
      if (wx >= size || wy >= size) {
        floodWalkable[rowOffset + dx] = 0;
        continue;
      }
      let max = -Infinity;
      for (let k = 0; k < disc.length; k++) {
        const h = scratchHeights[(dy + radius + disc[k][1]) * span + (dx + radius + disc[k][0])];
        if (h > max) max = h;
      }
      floodWalkable[rowOffset + dx] = admitsHeight(profile, max) ? 1 : 0;
    }
  }

  const labels = new Uint8Array(TILE_AREA);
  let nextLabel = 0;
  for (let start = 0; start < TILE_AREA; start++) {
    if (!floodWalkable[start] || labels[start] !== 0) continue;
    nextLabel++;
    labels[start] = nextLabel;
    let head = 0;
    let tail = 0;
    floodQueue[tail++] = start;
    while (head < tail) {
      const key = floodQueue[head++];
      const cx = key % CHUNK_SIZE;
      const cy = Math.floor(key / CHUNK_SIZE);
      for (const [dx, dy] of CARDINAL_NEIGHBOURS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= CHUNK_SIZE || ny >= CHUNK_SIZE) continue;
        const nKey = ny * CHUNK_SIZE + nx;
        if (!floodWalkable[nKey] || labels[nKey] !== 0) continue;
        labels[nKey] = nextLabel;
        floodQueue[tail++] = nKey;
      }
    }
  }
  return labels;
}

/** Label only touched chunks. An edge joins two local components through adjacent navigable cells. */
export class SeaChart {
  readonly world: BoatWorld;
  readonly profile: TraversalProfile;
  readonly draft: number;
  readonly beamRadius: number;
  readonly turnRadius: number;
  private readonly channelRadius: number;
  private readonly channelDisc: ReadonlyArray<readonly [number, number]>;
  private readonly tiles = new Map<number, Tile>();
  private readonly disconnections: Disconnection[] = [];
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
    this.channelRadius = beamRadius * 2;
    this.channelDisc = discOffsets(this.channelRadius);
    this.beam = this.sampler(beamRadius);
    // At the gunwale the pose probes another beam radius beyond the centre.
    this.channel = this.sampler(this.channelRadius);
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
    this.channel = this.sampler(this.channelRadius);
    this.turning = this.sampler(this.turnRadius);
    const reach = Math.max(this.turnRadius, this.channelRadius);
    const firstCol = Math.max(0, Math.floor((minX - reach) / CHUNK_SIZE));
    const firstRow = Math.max(0, Math.floor((minY - reach) / CHUNK_SIZE));
    const size = this.world.worldSize;
    for (let y = firstRow * CHUNK_SIZE; y <= maxY + reach && y < size; y += CHUNK_SIZE) {
      for (let x = firstCol * CHUNK_SIZE; x <= maxX + reach && x < size; x += CHUNK_SIZE) {
        const key = y * size + x;
        const tile = this.tiles.get(key);
        if (!tile) continue;
        tile.stale = true;
        for (const cert of tile.watchedBy) cert.stale = true;
        tile.watchedBy.length = 0;
        tile.disconnections.length = 0;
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
      const labels = labelChunk(this.world, this.profile, left, top, this.channelRadius, this.channelDisc);
      tile = { x: left, y: top, labels, disconnections: [], watchedBy: [], stale: false };
      this.tiles.set(key, tile);
    }
    return tile;
  }

  recordDisconnection(
    seen: ReadonlyMap<Tile, ReadonlySet<number>>,
    exits: readonly RouteCell[],
    watched: ReadonlySet<Tile>,
  ): Disconnection | null {
    for (const tile of watched) if (tile.stale) return null;
    const compact = (list: Disconnection[]): void => {
      let write = 0;
      for (let read = 0; read < list.length; read++) {
        if (!list[read].stale) list[write++] = list[read];
      }
      list.length = write;
    };
    compact(this.disconnections);
    if (this.disconnections.length >= MAX_DISCONNECTION_CERTIFICATES) {
      this.disconnections.shift()!.stale = true;
    }
    const cert: Disconnection = { seen, exits, stale: false };
    this.disconnections.push(cert);
    for (const tile of seen.keys()) {
      compact(tile.disconnections);
      tile.disconnections.push(cert);
    }
    for (const tile of watched) {
      compact(tile.watchedBy);
      tile.watchedBy.push(cert);
    }
    return cert;
  }
}

function region(tile: Tile, x: number, y: number): number {
  return tile.labels[(y - tile.y) * CHUNK_SIZE + (x - tile.x)];
}

export class Passage {
  private readonly chart: SeaChart;
  private readonly pending: Generator<void, RouteCell[] | null>;
  private readonly visited = new Set<Tile>();
  private disconnection: Disconnection | null = null;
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
    if (this.disconnection?.stale) return true;
    if (this.cells === null && this.visited.size === 0 && !this.disconnection) return true;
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

  private cachedDisconnection(
    first: Tile,
    origin: number,
    last: Tile,
    destination: number,
    inDomain: (left: number, top: number) => boolean,
  ): Disconnection | null {
    const proves = (aTile: Tile, aRegion: number, bTile: Tile, bRegion: number): Disconnection | null => {
      for (const cert of aTile.disconnections) {
        if (cert.stale) continue;
        if (!cert.seen.get(aTile)?.has(aRegion) || cert.seen.get(bTile)?.has(bRegion)) continue;
        if (cert.exits.every((exit) => !inDomain(exit.x, exit.y))) return cert;
      }
      return null;
    };
    return proves(first, origin, last, destination) ?? proves(last, destination, first, origin);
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
    if (!origin || !destination) return null;

    const bounded = Number.isFinite(this.margin);
    const sx = first.x / CHUNK_SIZE, sy = first.y / CHUNK_SIZE;
    const gx = last.x / CHUNK_SIZE, gy = last.y / CHUNK_SIZE;
    const maxSpan = bounded
      ? Math.abs(gx - sx) + Math.abs(gy - sy) + 2 * Math.ceil(this.margin / CHUNK_SIZE)
      : Infinity;
    const inDomain = (left: number, top: number): boolean => {
      if (!bounded) return true;
      const cx = left / CHUNK_SIZE, cy = top / CHUNK_SIZE;
      return Math.abs(cx - sx) + Math.abs(cy - sy) + Math.abs(cx - gx) + Math.abs(cy - gy) <= maxSpan;
    };

    const cached = this.cachedDisconnection(first, origin, last, destination, inDomain);
    if (cached) {
      this.disconnection = cached;
      return null;
    }

    const frontier: Crossing[] = [
      { tile: first, region: origin, entry: start, exit: start, previous: null, priority: 0 },
    ];
    const seen = new Map<Tile, Set<number>>([[first, new Set([origin])]]);
    const exits: RouteCell[] = [];
    const exitKeys = new Set<number>();
    while (frontier.length) {
      const current = frontier.pop()!;
      const { tile } = current;
      if (tile === last && current.region === destination) {
        const cells = yield* this.refine(current, goal);
        if (cells && start !== this.start) cells.unshift(this.start);
        if (cells && goal !== this.goal) cells.push(this.goal);
        return cells;
      }
      for (const [dx, dy] of SIDES) {
        const left = tile.x + dx * CHUNK_SIZE, top = tile.y + dy * CHUNK_SIZE;
        if (left < 0 || top < 0 || left >= chart.world.worldSize || top >= chart.world.worldSize) continue;
        // Patrols can choose another spoke. Dispatches may need the whole sea.
        if (!inDomain(left, top)) {
          for (let i = 0; i < CHUNK_SIZE; i++) {
            const x = tile.x + (dx === 0 ? i : dx > 0 ? CHUNK_SIZE - 1 : 0);
            const y = tile.y + (dy === 0 ? i : dy > 0 ? CHUNK_SIZE - 1 : 0);
            if (region(tile, x, y) === current.region) {
              const exitKey = top * chart.world.worldSize + left;
              if (!exitKeys.has(exitKey)) {
                exitKeys.add(exitKey);
                exits.push({ x: left, y: top });
              }
              break;
            }
          }
          continue;
        }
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
      if (frontier.length) yield;
    }
    this.disconnection = chart.recordDisconnection(seen, exits, this.visited);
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
