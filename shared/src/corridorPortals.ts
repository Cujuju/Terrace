import { drawnBandOfSample } from './bands.ts';
import { CHUNK_SIZE } from './constants.ts';
import {
  DIAGONAL_STEP_COST,
  ORTHOGONAL_STEP_COST,
  stepEdgeCostAtHeights,
} from './pathing.ts';
import { stepKindAt, type TerrainSampler, type TraversalProfile } from './traversal.ts';

export const CHUNK_AREA = CHUNK_SIZE * CHUNK_SIZE;
export const CHUNK_SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const CARDINAL_OFFSETS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const DIAGONAL_OFFSETS = [[1, -1, 0, 1], [1, 1, 1, 2], [-1, 1, 2, 3], [-1, -1, 3, 0]] as const;

export interface CorridorRegion {
  readonly x: number;
  readonly y: number;
  component?: CorridorRegion;
}

export interface PortalEdge {
  readonly toX: number;
  readonly toY: number;
  readonly cost: number;
}

export interface IntraEdge {
  readonly local: number;
  readonly cost: number;
}

export interface CorridorTile {
  readonly left: number;
  readonly top: number;
  readonly labels: Int32Array;
  readonly regions: CorridorRegion[];
  readonly flat: boolean;
  readonly flatHeight: number;
  readonly heights: Float64Array | null;
  portalsBuilt: boolean;
  portalCells: number[];
  interEdges: Map<number, PortalEdge[]> | null;
  intraEdges: Map<number, IntraEdge[]> | null;
}

export interface PortalNode {
  readonly key: number;
  readonly x: number;
  readonly y: number;
  readonly g: number;
  readonly f: number;
  readonly h: number;
}

export function tileHeight(tile: CorridorTile, local: number): number {
  return tile.heights !== null ? tile.heights[local] : tile.flatHeight;
}

function higherPortal(a: PortalNode, b: PortalNode): boolean {
  if (a.f !== b.f) return a.f < b.f;
  if (a.h !== b.h) return a.h < b.h;
  return a.key < b.key;
}

export class PortalOpenSet {
  private readonly items: PortalNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: PortalNode): void {
    this.items.push(node);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!higherPortal(this.items[i], this.items[parent])) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  pop(): PortalNode | undefined {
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
        if (left < n && higherPortal(this.items[left], this.items[smallest])) smallest = left;
        if (right < n && higherPortal(this.items[right], this.items[smallest])) smallest = right;
        if (smallest === i) break;
        [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
        i = smallest;
      }
    }
    return top;
  }
}

/** Scratch buffers shared across intra-chunk Dijkstra calls on one atlas. */
export interface ChunkDijkstraScratch {
  readonly dist: Float64Array;
  readonly heapCell: Int32Array;
  readonly heapCost: Float64Array;
  readonly cardinal: (number | null)[];
}

export function createChunkDijkstraScratch(): ChunkDijkstraScratch {
  return {
    dist: new Float64Array(CHUNK_AREA),
    heapCell: new Int32Array(CHUNK_AREA),
    heapCost: new Float64Array(CHUNK_AREA),
    cardinal: [null, null, null, null],
  };
}

/** Discovers border portals on `tile`, split by region, climb step kind, and drawn band. */
export function buildTilePortals(
  tile: CorridorTile,
  world: TerrainSampler,
  profile: TraversalProfile,
  tileAt: (left: number, top: number) => CorridorTile | undefined,
): void {
  if (tile.portalsBuilt) return;
  tile.portalsBuilt = true;
  const interEdges = new Map<number, PortalEdge[]>();
  tile.interEdges = interEdges;
  const seen = new Set<number>();

    const emitTarget = (lx: number, ly: number, toX: number, toY: number, cost: number) => {
      const local = ly * CHUNK_SIZE + lx;
      if (!seen.has(local)) {
        seen.add(local);
        tile.portalCells.push(local);
      }
      const list = interEdges.get(local);
      const edge: PortalEdge = { toX, toY, cost };
      if (list) list.push(edge);
      else interEdges.set(local, [edge]);
    };

    const emit = (lx: number, ly: number, dx: number, dy: number, cost: number) => {
      emitTarget(lx, ly, tile.left + lx + dx, tile.top + ly + dy, cost);
    };

    const cellWalkableHeight = (wx: number, wy: number): number | null => {
      const size = world.worldSize;
      if (wx < 0 || wy < 0 || wx >= size || wy >= size) return null;
      const tLeft = wx - wx % CHUNK_SIZE;
      const tTop = wy - wy % CHUNK_SIZE;
      const t = tLeft === tile.left && tTop === tile.top ? tile : tileAt(tLeft, tTop);
      if (!t || t.regions.length === 0) return null;
      const local = (wy - tTop) * CHUNK_SIZE + (wx - tLeft);
      return t.labels[local] === 0 ? null : tileHeight(t, local);
    };

    const emitDiagonalIfLegal = (lx: number, ly: number, ddx: number, ddy: number) => {
      const ax = tile.left + lx, ay = tile.top + ly;
      const localA = ly * CHUNK_SIZE + lx;
      if (tile.labels[localA] === 0) return;
      const tx = ax + ddx, ty = ay + ddy;
      const hTarget = cellWalkableHeight(tx, ty);
      if (hTarget === null) return;
      const hFlankX = cellWalkableHeight(ax + ddx, ay);
      const hFlankY = cellWalkableHeight(ax, ay + ddy);
      if (hFlankX === null || hFlankY === null) return;
      const hA = tileHeight(tile, localA);
      if (
        stepEdgeCostAtHeights(world, profile, ax, ay, ax + ddx, ay, hA, hFlankX, ORTHOGONAL_STEP_COST) === null ||
        stepEdgeCostAtHeights(world, profile, ax, ay, ax, ay + ddy, hA, hFlankY, ORTHOGONAL_STEP_COST) === null
      ) return;
      const diagCost = stepEdgeCostAtHeights(world, profile, ax, ay, tx, ty, hA, hTarget, DIAGONAL_STEP_COST);
      if (diagCost !== null) emitTarget(lx, ly, tx, ty, diagCost);
    };

    for (const [dx, dy] of CHUNK_SIDES) {
      const neighbor = tileAt(tile.left + dx * CHUNK_SIZE, tile.top + dy * CHUNK_SIZE);
      if (!neighbor || neighbor.regions.length === 0) continue;

      let segOpen = false;
      let segRa = 0, segRb = 0, segBandA = 0, segBandB = 0;
      let segClimb = false;
      let segLo = 0, segHi = 0;
      let segLoAb = 0, segHiAb = 0;
      let segLoSum = 0, segHiSum = 0;
      let bestMid = -1, bestMidAb = 0, bestMidSum = Infinity;

      const coord = (i: number): [number, number] => [
        dx === 0 ? i : dx > 0 ? CHUNK_SIZE - 1 : 0,
        dy === 0 ? i : dy > 0 ? CHUNK_SIZE - 1 : 0,
      ];

      const compressFlat = tile.flat && neighbor.flat && tile.flatHeight === neighbor.flatHeight;

      const flush = () => {
        if (!segOpen) return;
        if (!compressFlat) {
          for (let i = segLo; i <= segHi; i++) {
            const [lx, ly] = coord(i);
            const ax = tile.left + lx, ay = tile.top + ly;
            const bx = ax + dx, by = ay + dy;
            const localA = ly * CHUNK_SIZE + lx;
            const localB = (by - neighbor.top) * CHUNK_SIZE + (bx - neighbor.left);
            const ab = stepEdgeCostAtHeights(
              world, profile, ax, ay, bx, by, tileHeight(tile, localA), tileHeight(neighbor, localB), ORTHOGONAL_STEP_COST,
            );
            if (ab !== null) emit(lx, ly, dx, dy, ab);
          }
          segOpen = false;
          return;
        }
        const [loX, loY] = coord(segLo);
        emit(loX, loY, dx, dy, segLoAb);
        if (segHi > segLo) {
          const [hiX, hiY] = coord(segHi);
          emit(hiX, hiY, dx, dy, segHiAb);
          if (bestMid > segLo && bestMid < segHi && bestMidSum < segLoSum && bestMidSum < segHiSum) {
            const [midX, midY] = coord(bestMid);
            emit(midX, midY, dx, dy, bestMidAb);
          }
        }
        segOpen = false;
      };

      for (let i = 0; i < CHUNK_SIZE; i++) {
        const [lx, ly] = coord(i);
        const ax = tile.left + lx, ay = tile.top + ly;
        const bx = ax + dx, by = ay + dy;
        const localA = ly * CHUNK_SIZE + lx;
        const localB = (by - neighbor.top) * CHUNK_SIZE + (bx - neighbor.left);
        const ra = tile.labels[localA];
        const rb = neighbor.labels[localB];
        if (ra === 0 || rb === 0) { flush(); continue; }

        const ha = tileHeight(tile, localA);
        const hb = tileHeight(neighbor, localB);
        const ab = stepEdgeCostAtHeights(world, profile, ax, ay, bx, by, ha, hb, ORTHOGONAL_STEP_COST);
        const ba = stepEdgeCostAtHeights(world, profile, bx, by, ax, ay, hb, ha, ORTHOGONAL_STEP_COST);
        if (ab === null || ba === null) { flush(); continue; }

        const climb = stepKindAt(world, profile, ax, ay, bx, by, ha, hb) === 'climb';
        const bandA = drawnBandOfSample(ha);
        const bandB = drawnBandOfSample(hb);
        const sum = ab + ba;

        if (!segOpen || ra !== segRa || rb !== segRb || climb !== segClimb || bandA !== segBandA || bandB !== segBandB) {
          flush();
          segOpen = true;
          segRa = ra; segRb = rb; segClimb = climb; segBandA = bandA; segBandB = bandB;
          segLo = i; segHi = i; segLoAb = ab; segHiAb = ab; segLoSum = sum; segHiSum = sum;
          bestMid = -1; bestMidSum = Infinity;
        } else {
          if (segHi > segLo && segHiSum < bestMidSum) {
            bestMid = segHi; bestMidAb = segHiAb; bestMidSum = segHiSum;
          }
          segHi = i; segHiAb = ab; segHiSum = sum;
        }
      }
      flush();

      // Emit legal diagonal inter-chunk crossings across non-flat or elevation-step borders.
      if (!compressFlat) {
        const px = dy === 0 ? 0 : 1;
        const py = dx === 0 ? 0 : 1;
        for (let i = 0; i < CHUNK_SIZE; i++) {
          const [lx, ly] = coord(i);
          emitDiagonalIfLegal(lx, ly, dx + px, dy + py);
          emitDiagonalIfLegal(lx, ly, dx - px, dy - py);
        }
      }
    }

    // Also allow legal diagonal steps across the four chunk corners.
    const max = CHUNK_SIZE - 1;
    emitDiagonalIfLegal(0, 0, -1, -1);
    emitDiagonalIfLegal(max, 0, 1, -1);
    emitDiagonalIfLegal(0, max, -1, 1);
    emitDiagonalIfLegal(max, max, 1, 1);
}

/** Bounded CHUNK_SIZE^2 intra-chunk Dijkstra using shared step costs and diagonal flanks. */
export function runIntraChunkDijkstra(
  tile: CorridorTile,
  startLocal: number,
  world: TerrainSampler,
  profile: TraversalProfile,
  scratch: ChunkDijkstraScratch,
): Float64Array {
  const { dist, heapCell, heapCost, cardinal } = scratch;
  dist.fill(Infinity);
  dist[startLocal] = 0;

  let heapSize = 1;
  heapCell[0] = startLocal;
  heapCost[0] = 0;

  const push = (cell: number, cost: number) => {
    let i = heapSize++;
    heapCell[i] = cell;
    heapCost[i] = cost;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const pc = heapCost[parent];
      if (cost > pc || (cost === pc && cell >= heapCell[parent])) break;
      heapCell[i] = heapCell[parent];
      heapCost[i] = pc;
      heapCell[parent] = cell;
      heapCost[parent] = cost;
      i = parent;
    }
  };

  const { left, top, labels } = tile;
  while (heapSize > 0) {
    const u = heapCell[0];
    const uCost = heapCost[0];
    heapSize--;
    if (heapSize > 0) {
      const lastCell = heapCell[heapSize];
      const lastCost = heapCost[heapSize];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let s = i;
        let sc = lastCost;
        let sk = lastCell;
        if (l < heapSize && (heapCost[l] < sc || (heapCost[l] === sc && heapCell[l] < sk))) {
          s = l; sc = heapCost[l]; sk = heapCell[l];
        }
        if (r < heapSize && (heapCost[r] < sc || (heapCost[r] === sc && heapCell[r] < sk))) {
          s = r; sc = heapCost[r]; sk = heapCell[r];
        }
        if (s === i) break;
        heapCell[i] = sk;
        heapCost[i] = sc;
        i = s;
      }
      heapCell[i] = lastCell;
      heapCost[i] = lastCost;
    }

    if (uCost > dist[u]) continue;
    const ly = (u / CHUNK_SIZE) | 0;
    const lx = u - ly * CHUNK_SIZE;
    const cx = left + lx;
    const cy = top + ly;
    const fromH = tileHeight(tile, u);

    for (let i = 0; i < 4; i++) {
      const nx = lx + CARDINAL_OFFSETS[i][0];
      const ny = ly + CARDINAL_OFFSETS[i][1];
      if (nx < 0 || ny < 0 || nx >= CHUNK_SIZE || ny >= CHUNK_SIZE) {
        cardinal[i] = null;
        continue;
      }
      const nLocal = ny * CHUNK_SIZE + nx;
      if (labels[nLocal] === 0) { cardinal[i] = null; continue; }
      const c = stepEdgeCostAtHeights(
        world, profile, cx, cy, left + nx, top + ny, fromH, tileHeight(tile, nLocal), ORTHOGONAL_STEP_COST,
      );
      cardinal[i] = c;
      if (c !== null && uCost + c < dist[nLocal]) {
        dist[nLocal] = uCost + c;
        push(nLocal, dist[nLocal]);
      }
    }

    for (let i = 0; i < 4; i++) {
      const [dx, dy, fA, fB] = DIAGONAL_OFFSETS[i];
      if (cardinal[fA] === null || cardinal[fB] === null) continue;
      const nx = lx + dx;
      const ny = ly + dy;
      const nLocal = ny * CHUNK_SIZE + nx;
      if (labels[nLocal] === 0) continue;
      const c = stepEdgeCostAtHeights(
        world, profile, cx, cy, left + nx, top + ny, fromH, tileHeight(tile, nLocal), DIAGONAL_STEP_COST,
      );
      if (c !== null && uCost + c < dist[nLocal]) {
        dist[nLocal] = uCost + c;
        push(nLocal, dist[nLocal]);
      }
    }
  }
  return dist;
}
