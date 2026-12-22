import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  Sphere,
  Vector3,
  type Object3D,
} from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  BAND_HEIGHT,
  cellX,
  cellY,
  chunkIndexOfCell,
  chunksPerEdge,
  CHUNK_SIZE,
  quantizeToBand,
} from '@terrace/shared';
import { CELL_WORLD_SIZE, SEA_SURFACE_WORLD_Y } from '../config.ts';
import { sampleHeight, type TerrainMirror } from '../terrain/mirror.ts';
import { drawnBandCapY } from '../terrain/capEmission.ts';
import { type DrawnGround } from '../terrain/drawnGround.ts';
import { WATER_COLOR } from './water.ts';
import { installWaterBandClock, makeBanded } from './water/waterBands.ts';
import {
  TILE_LATTICE_MAX_OFFSET,
  TILE_LATTICE_MIN_OFFSET,
  appendRegionTile,
  type WaterRegion,
} from './water/waterTread.ts';
import { appendCurtains } from './water/waterCurtain.ts';
import {
  directRiverNetworkSource,
  type RiverNetworkSource,
} from './water/riverNetworkSource.ts';
import { EMPTY_RIVER_SURFACE, type RiverSurface } from './water/riverSurface.ts';
import { watchReducedMotion } from '../plugins/kit/reducedMotion.ts';

const RIVER_RECOMPUTE_INTERVAL_MS = 500;

const RIVER_SURFACE_LIFT_WORLD_UNITS = 1 / 64;

const WATER_DEPTH_BIAS_FACTOR = -1;
const WATER_DEPTH_BIAS_UNITS = -1;

const WATER_OPACITY = 0.8;

const VERTICES_PER_TRIANGLE = 3;

/** Empty slots are packed away once they hold this share of the water buffer. */
const WATER_COMPACT_EMPTY_SHARE = 1 / 2;

/** A run's slot: a power of two of triangles, so a resize rarely outgrows it. */
function slotCapacityOf(vertices: number): number {
  const triangles = Math.ceil(vertices / VERTICES_PER_TRIANGLE);
  let slot = 1;
  while (slot < triangles) slot *= 2;
  return slot * VERTICES_PER_TRIANGLE;
}

const RIVER_ROUGHNESS = 0.85;
const RIVER_METALNESS = 0;

function plotRadiusCells(mirror: TerrainMirror, x: number, y: number): number {
  const band = quantizeToBand(sampleHeight(mirror, x, y));
  for (let reach = 1; reach <= SPRING_PLOT_PROBE_CELLS; reach++) {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== reach) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= mirror.map.size || ny >= mirror.map.size) {
          return reach - 0.5;
        }
        if (quantizeToBand(sampleHeight(mirror, nx, ny)) !== band) return reach - 0.5;
      }
    }
  }
  return SPRING_PLOT_PROBE_CELLS;
}

function geometryFromTriangles(positions: readonly number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  const vertexCount = positions.length / 3;
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  const normals = new Float32Array(positions.length);
  for (let v = 0; v < vertexCount; v++) normals[v * 3 + 1] = 1;
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  return geometry;
}

const MIST_PARTICLES_PER_WATERFALL = 8;
const MIST_SPREAD_CELLS = 0.4;
const MIST_HEIGHT_WORLD_UNITS = CELL_WORLD_SIZE * 0.6;
const MIST_COLOR = 0xf4fbff;
const MIST_OPACITY = 0.55;
const MIST_SPRITE_SIZE = CELL_WORLD_SIZE * 0.5;

const MIST_BOB_PERIOD_SECONDS = 6;
const MIST_BOB_HEIGHT_WORLD_UNITS = CELL_WORLD_SIZE * 0.15;

const TWO_PI = Math.PI * 2;

const SPRING_RING_COUNT = 3;

const SPRING_RING_SEGMENTS = 12;

/** Ring buffer stride: inner edge vertices, then outer edge vertices. */
const SPRING_RING_VERTS_PER_RING = SPRING_RING_SEGMENTS * 2;

/** Unit direction of each ring segment, shared by every ring; Float32 as the pose reads it. */
const SPRING_RING_SEGMENT_DIR_X = Float32Array.from({ length: SPRING_RING_SEGMENTS }, (_, s) =>
  Math.cos((s / SPRING_RING_SEGMENTS) * TWO_PI),
);
const SPRING_RING_SEGMENT_DIR_Z = Float32Array.from({ length: SPRING_RING_SEGMENTS }, (_, s) =>
  Math.sin((s / SPRING_RING_SEGMENTS) * TWO_PI),
);

const SPRING_RING_MIN_RADIUS_CELLS = 0.18;

const SPRING_RING_MAX_RADIUS_CELLS = 0.45;

const SPRING_PLOT_PROBE_CELLS = 3;

const SPRING_RING_PLOT_FILL_FRACTION = 0.6;

const SPRING_RING_MAX_WIDTH_CELLS = 0.1;

const SPRING_RIPPLE_PERIOD_SECONDS = 4.5;

const SPRING_FOAM_COLOR = 0xf4fbff;

const SPRING_RING_OPACITY = 0.5;

const SPRING_DOME_RADIUS_CELLS = 0.16;

const SPRING_DOME_HEIGHT_WORLD_UNITS = CELL_WORLD_SIZE * 0.12;

const SPRING_DOME_SEGMENTS = 8;

/** Dome buffer layout: base rim, then mid ring, then one apex vertex last. */
const SPRING_DOME_APEX_VERTEX_OFFSET = SPRING_DOME_SEGMENTS * 2;
const SPRING_DOME_VERTS_PER_DOME = SPRING_DOME_APEX_VERTEX_OFFSET + 1;

const SPRING_DOME_MID_PROFILE = Math.SQRT1_2;

/** Rest heights above the surface, Float32-rounded as a stored offset; the base rim rests at 0. */
const SPRING_DOME_MID_REST_OFFSET_Y = Math.fround(
  SPRING_DOME_HEIGHT_WORLD_UNITS * SPRING_DOME_MID_PROFILE,
);
const SPRING_DOME_APEX_REST_OFFSET_Y = Math.fround(SPRING_DOME_HEIGHT_WORLD_UNITS);

const SPRING_DOME_OPACITY = 0.85;

const SPRING_DOME_SWELL_FRACTION = 0.15;
const SPRING_DOME_SWELL_PERIOD_SECONDS = 6;

const SPRING_EFFECT_LIFT_WORLD_UNITS = RIVER_SURFACE_LIFT_WORLD_UNITS * 2;

interface SpringState {
  readonly ringMesh: Mesh;
  readonly ringGeometry: BufferGeometry;
  readonly domeMesh: Mesh;
  readonly domeGeometry: BufferGeometry;

  /** Per spring. */
  readonly centreX: Float32Array;
  readonly centreZ: Float32Array;
  readonly plotScale: Float32Array;
  readonly surfaceY: Float32Array;
  readonly swellPhase: Float32Array;

  /** Per ring, spring-major. */
  readonly ringCycleOffset: Float32Array;
}

export interface RiverRig {
  settled(): boolean;
  /** The surface last rebuilt; replaced, never mutated. */
  drawn(): RiverSurface;
  refresh(mirror: TerrainMirror, dirty: ReadonlySet<number>, ground: DrawnGround): void;
  forceRefresh(mirror: TerrainMirror, ground: DrawnGround): void;
  dispose(): void;
}

export interface RiverRigOptions {
  readonly replay?: {
    readonly clock: { readonly milliseconds: number };
    terrainReady(): boolean;
  };
  readonly networkSource?: RiverNetworkSource;
  readonly now?: () => number;
}

export const WATER_TILE_FRAME_BUDGET_MS = 1.0;

export const RIVER_RIG_DRAW_OBJECTS = 3;

export function createRiverRig(
  parent: Object3D,
  onFrame: (handler: (dt: number) => void) => () => void,
  options?: RiverRigOptions,
): RiverRig {
  const networkSource = options?.networkSource ?? directRiverNetworkSource;
  const now = options?.now ?? ((): number => performance.now());
  const waterMaterial = new MeshStandardNodeMaterial({
    color: WATER_COLOR,
    transparent: true,
    opacity: WATER_OPACITY,
    roughness: RIVER_ROUGHNESS,
    metalness: RIVER_METALNESS,
    depthWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: WATER_DEPTH_BIAS_FACTOR,
    polygonOffsetUnits: WATER_DEPTH_BIAS_UNITS,
  });

  makeBanded(waterMaterial);
  installWaterBandClock(onFrame);

  const waterMesh = new Mesh(new BufferGeometry(), waterMaterial);
  parent.add(waterMesh);

  /** Vertices past `count` up to `capacity` are zero: degenerate triangles that draw nothing. Slots sit in no order. */
  interface RegionRun {
    offset: number;
    count: number;
    capacity: number;
  }

  const INITIAL_WATER_VERTEX_CAPACITY = 3072;

  let waterPositions = new Float32Array(INITIAL_WATER_VERTEX_CAPACITY * 3);
  let waterNormals = new Float32Array(INITIAL_WATER_VERTEX_CAPACITY * 3);
  let waterPositionAttribute = new BufferAttribute(waterPositions, 3);
  let waterNormalAttribute = new BufferAttribute(waterNormals, 3);
  /** Every slot's capacity: the draw range. */
  let usedWaterVertices = 0;
  /** Capacity of slots no run holds any more. */
  let emptyWaterVertices = 0;
  /** Flat [from, to) vertex pairs written since the last publish. */
  const waterDirty: number[] = [];
  const waterRuns = new Map<number, RegionRun>();

  const runKeyOf = (band: number, tile: number, tileCount: number): number =>
    band * tileCount + tile;

  const fillWaterNormals = (from: number, to: number): void => {
    for (let v = from; v < to; v++) waterNormals[v * 3 + 1] = 1;
  };
  fillWaterNormals(0, INITIAL_WATER_VERTEX_CAPACITY);

  const bindWaterGeometry = (): void => {
    waterPositionAttribute = new BufferAttribute(waterPositions, 3);
    waterNormalAttribute = new BufferAttribute(waterNormals, 3);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', waterPositionAttribute);
    geometry.setAttribute('normal', waterNormalAttribute);
    geometry.setDrawRange(0, usedWaterVertices);
    const previous = waterMesh.geometry;
    waterMesh.geometry = geometry;
    if (previous !== geometry) previous.dispose();
    waterDirty.length = 0;
  };
  bindWaterGeometry();

  const noteWaterDirty = (fromVertex: number, toVertex: number): void => {
    if (toVertex > fromVertex) waterDirty.push(fromVertex, toVertex);
  };

  const ensureWaterCapacity = (vertices: number): void => {
    const capacity = waterPositions.length / 3;
    if (vertices <= capacity) return;
    let grown = Math.max(capacity, 1);
    while (grown < vertices) grown *= 2;
    const positions = new Float32Array(grown * 3);
    positions.set(waterPositions.subarray(0, usedWaterVertices * 3));
    waterPositions = positions;
    waterNormals = new Float32Array(grown * 3);
    fillWaterNormals(0, grown);
    bindWaterGeometry();
  };

  /** A new slot of `capacity` at the end of the buffer. */
  const appendSlot = (capacity: number): number => {
    ensureWaterCapacity(usedWaterVertices + capacity);
    const offset = usedWaterVertices;
    usedWaterVertices += capacity;
    return offset;
  };

  const spliceRun = (key: number, source: readonly number[], count: number): void => {
    let run = waterRuns.get(key);
    if (run === undefined) {
      if (count === 0) return;
      run = { offset: 0, count: 0, capacity: 0 };
      waterRuns.set(key, run);
    }

    // A rebuild re-emits every tile near a dirty chunk; one that came out the same uploads nothing.
    if (count === run.count) {
      const base = run.offset * 3;
      let same = true;
      for (let i = 0; i < count * 3 && same; i++) same = waterPositions[base + i] === Math.fround(source[i]!);
      if (same) return;
    }
    if (count > run.capacity) {
      // Outgrown: the run moves to a new slot at the end; the old one becomes a hole.
      if (run.capacity > 0) {
        waterPositions.fill(0, run.offset * 3, (run.offset + run.count) * 3);
        noteWaterDirty(run.offset, run.offset + run.count);
        emptyWaterVertices += run.capacity;
      }
      run.capacity = slotCapacityOf(count);
      run.offset = appendSlot(run.capacity);
      run.count = 0;
    }

    const base = run.offset * 3;
    for (let i = 0; i < count * 3; i++) waterPositions[base + i] = source[i]!;
    if (run.count > count) waterPositions.fill(0, base + count * 3, base + run.count * 3);
    noteWaterDirty(run.offset, run.offset + Math.max(run.count, count));
    run.count = count;
    if (count === 0) {
      waterRuns.delete(key);
      emptyWaterVertices += run.capacity;
    }
  };

  /** Packs every slot to the front, shrunk to fit: one whole-buffer write, rarely. */
  const compactWater = (): void => {
    const runs = [...waterRuns.values()].sort((a, b) => a.offset - b.offset);
    let packed = 0;
    for (const run of runs) {
      const capacity = slotCapacityOf(run.count);
      waterPositions.copyWithin(packed * 3, run.offset * 3, (run.offset + run.count) * 3);
      waterPositions.fill(0, (packed + run.count) * 3, (packed + capacity) * 3);
      run.offset = packed;
      run.capacity = capacity;
      packed += capacity;
    }
    waterPositions.fill(0, packed * 3, usedWaterVertices * 3);
    noteWaterDirty(0, usedWaterVertices);
    usedWaterVertices = packed;
    emptyWaterVertices = 0;
  };

  const recomputeWaterBounds = (): void => {
    const geometry = waterMesh.geometry;
    if (usedWaterVertices === emptyWaterVertices) {
      geometry.boundingSphere = new Sphere(new Vector3(0, 0, 0), 0);
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (const run of waterRuns.values()) for (let v = run.offset; v < run.offset + run.count; v++) {
      const x = waterPositions[v * 3]!;
      const y = waterPositions[v * 3 + 1]!;
      const z = waterPositions[v * 3 + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const centreX = (minX + maxX) / 2;
    const centreY = (minY + maxY) / 2;
    const centreZ = (minZ + maxZ) / 2;
    let maxSquared = 0;
    for (const run of waterRuns.values()) for (let v = run.offset; v < run.offset + run.count; v++) {
      const dx = waterPositions[v * 3]! - centreX;
      const dy = waterPositions[v * 3 + 1]! - centreY;
      const dz = waterPositions[v * 3 + 2]! - centreZ;
      const squared = dx * dx + dy * dy + dz * dz;
      if (squared > maxSquared) maxSquared = squared;
    }
    geometry.boundingSphere = new Sphere(
      new Vector3(centreX, centreY, centreZ),
      Math.sqrt(maxSquared),
    );
  };

  interface WetCells {
    band: Int16Array;
    stamp: Int32Array;
    list: Int32Array;
    generation: number;
  }

  const makeWetCells = (cellCount: number): WetCells => ({
    band: new Int16Array(cellCount),
    stamp: new Int32Array(cellCount),
    list: new Int32Array(0),
    generation: 0,
  });

  let wetCells = makeWetCells(0);
  let previousWetCells = makeWetCells(0);
  let wetGeneration = 0;

  const beginWetCells = (cellCount: number): void => {
    if (wetCells.band.length !== cellCount) {
      wetCells = makeWetCells(cellCount);
      previousWetCells = makeWetCells(cellCount);
      wetGeneration = 0;
    }
    const rotated = previousWetCells;
    previousWetCells = wetCells;
    wetCells = rotated;
    wetGeneration++;
    wetCells.generation = wetGeneration;
  };

  const regionTriangles: number[] = [];

  const EMPTY_TRIANGLES: readonly number[] = [];

  let emittedRunKeys = new Set<number>();

  interface PendingTile {
    key: number;
    region: WaterRegion;
    tile: number;
    surfaceY: number;
  }

  interface DrainJob {
    mirror: TerrainMirror;
    ground: DrawnGround;
    sources: RiverSurface['sources'];
    waterBandAt: (cellX: number, cellZ: number) => number | null;
    bandWorldY: (band: number) => number;
  }

  const pendingTiles: PendingTile[] = [];
  let pendingCursor = 0;
  let drainJob: DrainJob | null = null;

  const clearPendingTiles = (): void => {
    pendingTiles.length = 0;
    pendingCursor = 0;
    drainJob = null;
  };

  const springRingMaterial = new MeshStandardMaterial({
    color: SPRING_FOAM_COLOR,
    transparent: true,
    opacity: SPRING_RING_OPACITY,
    roughness: RIVER_ROUGHNESS,
    metalness: RIVER_METALNESS,
    depthWrite: false,
    side: DoubleSide,
  });
  const springDomeMaterial = new MeshStandardMaterial({
    color: SPRING_FOAM_COLOR,
    transparent: true,
    opacity: SPRING_DOME_OPACITY,
    roughness: RIVER_ROUGHNESS,
    metalness: RIVER_METALNESS,
    depthWrite: false,
    flatShading: true,
  });
  let spring: SpringState | null = null;

  let lastRebuildMs = Number.NEGATIVE_INFINITY;

  const rebuildSprings = (
    mirror: TerrainMirror,
    sourceCells: Int32Array,
    waterSurfaceYAt: (x: number, y: number) => number | null,
  ): void => {
    if (spring !== null) {
      parent.remove(spring.ringMesh);
      parent.remove(spring.domeMesh);
      spring.ringGeometry.dispose();
      spring.domeGeometry.dispose();
      spring = null;
    }

    const siteCells = new Map<number, { readonly x: number; readonly y: number }>();
    for (const cell of sourceCells) {
      siteCells.set(cell, {
        x: cellX(mirror.map.size, cell),
        y: cellY(mirror.map.size, cell),
      });
    }
    const springs = [...siteCells.values()];
    if (springs.length === 0) return;

    const ringVertsPerSpring = SPRING_RING_COUNT * SPRING_RING_VERTS_PER_RING;
    const ringVertexCount = springs.length * ringVertsPerSpring;
    const ringPositions = new Float32Array(ringVertexCount * 3);
    const ringNormals = new Float32Array(ringVertexCount * 3);
    const ringCycleOffset = new Float32Array(springs.length * SPRING_RING_COUNT);
    const ringIndices = new Uint32Array(
      springs.length * SPRING_RING_COUNT * SPRING_RING_SEGMENTS * 2 * 3,
    );

    const springCentreX = new Float32Array(springs.length);
    const springCentreZ = new Float32Array(springs.length);
    const springPlotScale = new Float32Array(springs.length);
    const springSurfaceY = new Float32Array(springs.length);
    const springSwellPhase = new Float32Array(springs.length);

    const domeVertexCount = springs.length * SPRING_DOME_VERTS_PER_DOME;
    const domePositions = new Float32Array(domeVertexCount * 3);
    const domeIndices = new Uint32Array(springs.length * SPRING_DOME_SEGMENTS * 3 * 3);

    let ringIndexWrite = 0;
    let domeIndexWrite = 0;
    for (let w = 0; w < springs.length; w++) {
      const site = springs[w]!;
      const centreX = site.x * CELL_WORLD_SIZE;
      const centreZ = site.y * CELL_WORLD_SIZE;
      const surfaceY =
        Math.max(waterSurfaceYAt(site.x, site.y) ?? SEA_SURFACE_WORLD_Y, SEA_SURFACE_WORLD_Y) +
        SPRING_EFFECT_LIFT_WORLD_UNITS;
      const springStagger = w / springs.length;
      const fittedRadiusCells = Math.min(
        SPRING_RING_MAX_RADIUS_CELLS,
        plotRadiusCells(mirror, site.x, site.y) * SPRING_RING_PLOT_FILL_FRACTION,
      );
      const plotScale = fittedRadiusCells / SPRING_RING_MAX_RADIUS_CELLS;
      springCentreX[w] = centreX;
      springCentreZ[w] = centreZ;
      springPlotScale[w] = plotScale;
      springSurfaceY[w] = surfaceY;

      for (let r = 0; r < SPRING_RING_COUNT; r++) {
        const ringBase = w * ringVertsPerSpring + r * SPRING_RING_VERTS_PER_RING;
        ringCycleOffset[w * SPRING_RING_COUNT + r] = (r / SPRING_RING_COUNT + springStagger) % 1;
        for (let s = 0; s < SPRING_RING_SEGMENTS; s++) {
          for (let edge = 0; edge < 2; edge++) {
            const v = ringBase + s + edge * SPRING_RING_SEGMENTS;
            ringPositions[v * 3 + 1] = surfaceY;
            ringNormals[v * 3 + 1] = 1;
          }
          const sn = (s + 1) % SPRING_RING_SEGMENTS;
          const innerS = ringBase + s;
          const innerSn = ringBase + sn;
          const outerS = ringBase + SPRING_RING_SEGMENTS + s;
          const outerSn = ringBase + SPRING_RING_SEGMENTS + sn;
          ringIndices[ringIndexWrite++] = innerS;
          ringIndices[ringIndexWrite++] = outerS;
          ringIndices[ringIndexWrite++] = innerSn;
          ringIndices[ringIndexWrite++] = innerSn;
          ringIndices[ringIndexWrite++] = outerS;
          ringIndices[ringIndexWrite++] = outerSn;
        }
      }

      const domeBase = w * SPRING_DOME_VERTS_PER_DOME;
      const apex = domeBase + SPRING_DOME_APEX_VERTEX_OFFSET;
      springSwellPhase[w] = springStagger * TWO_PI;
      for (let s = 0; s < SPRING_DOME_SEGMENTS; s++) {
        const angle = (s / SPRING_DOME_SEGMENTS) * TWO_PI;
        const dirX = Math.cos(angle);
        const dirZ = Math.sin(angle);
        const baseV = domeBase + s;
        const midV = domeBase + SPRING_DOME_SEGMENTS + s;
        domePositions[baseV * 3] =
          centreX + dirX * SPRING_DOME_RADIUS_CELLS * plotScale * CELL_WORLD_SIZE;
        domePositions[baseV * 3 + 2] =
          centreZ + dirZ * SPRING_DOME_RADIUS_CELLS * plotScale * CELL_WORLD_SIZE;
        domePositions[baseV * 3 + 1] = surfaceY;
        domePositions[midV * 3] =
          centreX +
          dirX * SPRING_DOME_RADIUS_CELLS * SPRING_DOME_MID_PROFILE * plotScale * CELL_WORLD_SIZE;
        domePositions[midV * 3 + 2] =
          centreZ +
          dirZ * SPRING_DOME_RADIUS_CELLS * SPRING_DOME_MID_PROFILE * plotScale * CELL_WORLD_SIZE;
        domePositions[midV * 3 + 1] = surfaceY + SPRING_DOME_MID_REST_OFFSET_Y;

        const sn = (s + 1) % SPRING_DOME_SEGMENTS;
        const baseVn = domeBase + sn;
        const midVn = domeBase + SPRING_DOME_SEGMENTS + sn;
        domeIndices[domeIndexWrite++] = baseV;
        domeIndices[domeIndexWrite++] = midV;
        domeIndices[domeIndexWrite++] = baseVn;
        domeIndices[domeIndexWrite++] = baseVn;
        domeIndices[domeIndexWrite++] = midV;
        domeIndices[domeIndexWrite++] = midVn;
        domeIndices[domeIndexWrite++] = midV;
        domeIndices[domeIndexWrite++] = apex;
        domeIndices[domeIndexWrite++] = midVn;
      }
      domePositions[apex * 3] = centreX;
      domePositions[apex * 3 + 2] = centreZ;
      domePositions[apex * 3 + 1] = surfaceY + SPRING_DOME_APEX_REST_OFFSET_Y;
    }

    const ringGeometry = new BufferGeometry();
    const ringPositionAttribute = new BufferAttribute(ringPositions, 3);
    ringGeometry.setAttribute('position', ringPositionAttribute);
    ringGeometry.setAttribute('normal', new BufferAttribute(ringNormals, 3));
    ringGeometry.setIndex(new BufferAttribute(ringIndices, 1));
    const ringMesh = new Mesh(ringGeometry, springRingMaterial);
    ringMesh.frustumCulled = false;
    parent.add(ringMesh);

    const domeGeometry = new BufferGeometry();
    const domePositionAttribute = new BufferAttribute(domePositions, 3);
    domeGeometry.setAttribute('position', domePositionAttribute);
    domeGeometry.setIndex(new BufferAttribute(domeIndices, 1));
    domeGeometry.computeVertexNormals();
    const domeMesh = new Mesh(domeGeometry, springDomeMaterial);
    domeMesh.frustumCulled = false;
    parent.add(domeMesh);

    spring = {
      ringMesh,
      ringGeometry,
      domeMesh,
      domeGeometry,
      centreX: springCentreX,
      centreZ: springCentreZ,
      plotScale: springPlotScale,
      surfaceY: springSurfaceY,
      swellPhase: springSwellPhase,
      ringCycleOffset,
    };
  };

  const rebuild = (
    mirror: TerrainMirror,
    ground: DrawnGround,
    surface: RiverSurface,
    dirtyChunks: ReadonlySet<number> | null,
  ): void => {
    const worldSize = mirror.map.size;
    beginWetCells(worldSize * worldSize);
    const wetBand = wetCells.band;
    const wetStamp = wetCells.stamp;
    const wetList = surface.cells;
    const generation = wetCells.generation;
    const affectedChunks = new Set<number>();
    const tileCols = chunksPerEdge(worldSize);
    const noteChunkAndNeighbours = (chunkIdx: number): void => {
      const chunkX = chunkIdx % tileCols;
      const chunkZ = (chunkIdx - chunkX) / tileCols;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = chunkX + dx;
          const nz = chunkZ + dz;
          if (nx < 0 || nz < 0 || nx >= tileCols || nz >= tileCols) continue;
          affectedChunks.add(nz * tileCols + nx);
        }
      }
    };
    const noteCell = (cell: number): void => {
      const x = cell % worldSize;
      noteChunkAndNeighbours(chunkIndexOfCell(worldSize, x, (cell - x) / worldSize));
    };
    if (dirtyChunks !== null) for (const chunkIdx of dirtyChunks) noteChunkAndNeighbours(chunkIdx);

    const previousBand = previousWetCells.band;
    const previousStamp = previousWetCells.stamp;
    const previousGeneration = previousWetCells.generation;
    for (let i = 0; i < wetList.length; i++) {
      const cell = wetList[i]!;
      const band = surface.bands[i]!;
      wetStamp[cell] = generation;
      wetBand[cell] = band;
      if (previousStamp[cell] !== previousGeneration || previousBand[cell] !== band) {
        noteCell(cell);
      }
    }
    for (const cell of previousWetCells.list) {
      if (wetStamp[cell] !== generation) noteCell(cell);
    }
    wetCells.list = wetList;

    const regions = new Map<number, WaterRegion>();
    const lastCell = worldSize - 1;
    let lastTileRange = -1;
    let lastTileBand = Number.NaN;
    let lastRegion: WaterRegion | undefined;
    for (const cell of wetList) {
      const band = wetBand[cell]!;
      let region = band === lastTileBand ? lastRegion : regions.get(band);
      if (region === undefined) {
        region = {
          isWet: (candidate) =>
            wetStamp[candidate] === generation && wetBand[candidate] === band,
          anchorCell: cell,
          surfaceBand: band,
          tiles: new Set<number>(),
        };
        regions.set(band, region);
      }
      lastRegion = region;
      const x = cell % worldSize;
      const y = (cell - x) / worldSize;
      const tileXLo = Math.floor(Math.max(0, x + TILE_LATTICE_MIN_OFFSET) / CHUNK_SIZE);
      const tileXHi = Math.floor(Math.min(lastCell, x + TILE_LATTICE_MAX_OFFSET) / CHUNK_SIZE);
      const tileYLo = Math.floor(Math.max(0, y + TILE_LATTICE_MIN_OFFSET) / CHUNK_SIZE);
      const tileYHi = Math.floor(Math.min(lastCell, y + TILE_LATTICE_MAX_OFFSET) / CHUNK_SIZE);
      const tileRange =
        ((tileYLo * tileCols + tileXLo) * 2 + (tileXHi - tileXLo)) * 2 + (tileYHi - tileYLo);
      if (tileRange !== lastTileRange || band !== lastTileBand) {
        lastTileRange = tileRange;
        lastTileBand = band;
        for (let tileY = tileYLo; tileY <= tileYHi; tileY++) {
          for (let tileX = tileXLo; tileX <= tileXHi; tileX++) {
            region.tiles.add(tileY * tileCols + tileX);
          }
        }
      }
    }

    const waterBandAt = (cellXCoord: number, cellYCoord: number): number | null => {
      if (cellXCoord < 0 || cellYCoord < 0 || cellXCoord >= worldSize || cellYCoord >= worldSize) {
        return null;
      }
      const cell = cellYCoord * worldSize + cellXCoord;
      return wetStamp[cell] === generation ? wetBand[cell]! : null;
    };

    const bandWorldY = (band: number): number =>
      drawnBandCapY(band) + RIVER_SURFACE_LIFT_WORLD_UNITS;

    const carriedKeys = new Set<number>();
    for (let i = pendingCursor; i < pendingTiles.length; i++) {
      carriedKeys.add(pendingTiles[i]!.key);
    }
    clearPendingTiles();

    const tileCount = tileCols * tileCols;
    const currentKeys = new Set<number>();
    for (const region of regions.values()) {
      const surfaceY = bandWorldY(region.surfaceBand);
      for (const tile of region.tiles) {
        const key = runKeyOf(region.surfaceBand, tile, tileCount);
        currentKeys.add(key);
        const stale =
          dirtyChunks === null ||
          affectedChunks.has(tile) ||
          carriedKeys.has(key) ||
          !emittedRunKeys.has(key);
        if (stale) pendingTiles.push({ key, region, tile, surfaceY });
      }
    }

    for (const key of Array.from(waterRuns.keys())) {
      if (currentKeys.has(key)) continue;
      spliceRun(key, EMPTY_TRIANGLES, 0);
    }
    emittedRunKeys = currentKeys;

    drainJob = { mirror, ground, sources: surface.sources, waterBandAt, bandWorldY };
    publishWaterBuffer();
  };

  const publishWaterBuffer = (): void => {
    if (emptyWaterVertices > usedWaterVertices * WATER_COMPACT_EMPTY_SHARE) compactWater();
    waterMesh.geometry.setDrawRange(0, usedWaterVertices);
    if (waterDirty.length === 0) return;
    const ranges: [number, number][] = [];
    for (let i = 0; i < waterDirty.length; i += 2) ranges.push([waterDirty[i]!, waterDirty[i + 1]!]);
    ranges.sort((a, b) => a[0] - b[0]);
    const stride = waterPositionAttribute.itemSize;
    let [from, to] = ranges[0]!;
    for (let i = 1; i <= ranges.length; i++) {
      const next = ranges[i];
      if (next !== undefined && next[0] <= to) {
        if (next[1] > to) to = next[1];
        continue;
      }
      waterPositionAttribute.addUpdateRange(from * stride, (to - from) * stride);
      if (next !== undefined) [from, to] = next;
    }
    waterPositionAttribute.needsUpdate = true;
    waterDirty.length = 0;
  };

  const emitPendingTile = (job: DrainJob, entry: PendingTile): void => {
    regionTriangles.length = 0;
    const loops = appendRegionTile(
      job.mirror,
      entry.region,
      entry.tile,
      entry.surfaceY,
      regionTriangles,
    );
    appendCurtains(
      job.ground,
      loops,
      entry.region.surfaceBand,
      entry.surfaceY,
      job.bandWorldY,
      job.waterBandAt,
      SEA_SURFACE_WORLD_Y,
      regionTriangles,
    );
    spliceRun(entry.key, regionTriangles, regionTriangles.length / 3);
  };

  const finishDrain = (): void => {
    const job = drainJob;
    drainJob = null;
    publishWaterBuffer();
    recomputeWaterBounds();
    if (job === null) return;
    rebuildSprings(job.mirror, job.sources, (x, y) => {
      const band = job.waterBandAt(x, y);
      return band === null ? null : job.bandWorldY(band);
    });
    applySpringPose(elapsedSeconds);
  };

  const drainWaterTiles = (): void => {
    const job = drainJob;
    if (job === null) return;
    if (pendingCursor >= pendingTiles.length) {
      pendingTiles.length = 0;
      pendingCursor = 0;
      finishDrain();
      return;
    }
    const startedMs = now();
    for (;;) {
      emitPendingTile(job, pendingTiles[pendingCursor]!);
      pendingCursor++;
      if (pendingCursor >= pendingTiles.length || now() - startedMs >= WATER_TILE_FRAME_BUDGET_MS) {
        publishWaterBuffer();
        return;
      }
    }
  };

  const applySpringPose = (seconds: number): void => {
    if (spring === null) return;

    const ringAttribute = spring.ringGeometry.getAttribute('position') as BufferAttribute;
    const ringArray = ringAttribute.array as Float32Array;
    const ringCycle = seconds / SPRING_RIPPLE_PERIOD_SECONDS;
    const radiusSpanCells = SPRING_RING_MAX_RADIUS_CELLS - SPRING_RING_MIN_RADIUS_CELLS;
    const springCount = spring.centreX.length;
    for (let w = 0; w < springCount; w++) {
      const centreX = spring.centreX[w]!;
      const centreZ = spring.centreZ[w]!;
      const plotScale = spring.plotScale[w]!;
      for (let r = 0; r < SPRING_RING_COUNT; r++) {
        const ring = w * SPRING_RING_COUNT + r;
        const progress = (ringCycle + spring.ringCycleOffset[ring]!) % 1;
        const centreLineRadiusCells = SPRING_RING_MIN_RADIUS_CELLS + radiusSpanCells * progress;
        const halfWidthCells = (SPRING_RING_MAX_WIDTH_CELLS * Math.sin(Math.PI * progress)) / 2;
        const innerRadiusWorld =
          (centreLineRadiusCells - halfWidthCells) * plotScale * CELL_WORLD_SIZE;
        const outerRadiusWorld =
          (centreLineRadiusCells + halfWidthCells) * plotScale * CELL_WORLD_SIZE;
        const inner = ring * SPRING_RING_VERTS_PER_RING;
        const outer = inner + SPRING_RING_SEGMENTS;
        for (let s = 0; s < SPRING_RING_SEGMENTS; s++) {
          const dirX = SPRING_RING_SEGMENT_DIR_X[s]!;
          const dirZ = SPRING_RING_SEGMENT_DIR_Z[s]!;
          ringArray[(inner + s) * 3] = centreX + dirX * innerRadiusWorld;
          ringArray[(inner + s) * 3 + 2] = centreZ + dirZ * innerRadiusWorld;
          ringArray[(outer + s) * 3] = centreX + dirX * outerRadiusWorld;
          ringArray[(outer + s) * 3 + 2] = centreZ + dirZ * outerRadiusWorld;
        }
      }
    }
    ringAttribute.needsUpdate = true;

    // The base rim rests on the surface, so only the mid ring and apex swell.
    const domeAttribute = spring.domeGeometry.getAttribute('position') as BufferAttribute;
    const domeArray = domeAttribute.array as Float32Array;
    const swellAngle = (seconds / SPRING_DOME_SWELL_PERIOD_SECONDS) * TWO_PI;
    for (let w = 0; w < springCount; w++) {
      const surfaceY = spring.surfaceY[w]!;
      const swell = 1 + SPRING_DOME_SWELL_FRACTION * Math.sin(swellAngle + spring.swellPhase[w]!);
      const midY = surfaceY + SPRING_DOME_MID_REST_OFFSET_Y * swell;
      const domeBase = w * SPRING_DOME_VERTS_PER_DOME;
      const mid = domeBase + SPRING_DOME_SEGMENTS;
      for (let s = 0; s < SPRING_DOME_SEGMENTS; s++) domeArray[(mid + s) * 3 + 1] = midY;
      domeArray[(domeBase + SPRING_DOME_APEX_VERTEX_OFFSET) * 3 + 1] =
        surfaceY + SPRING_DOME_APEX_REST_OFFSET_Y * swell;
    }
    domeAttribute.needsUpdate = true;
  };

  const replay = options?.replay;
  let replayQueued = false;
  const replayDue = () => replay && replayQueued && (pendingEverything ||
    replay.clock.milliseconds >= lastRebuildMs + RIVER_RECOMPUTE_INTERVAL_MS);
  const reducedMotion = watchReducedMotion();
  let elapsedSeconds = 0;
  const unregisterFrame = onFrame((dt: number) => {
    // Batch all chunk arrivals for one logical frame before asking the worker.
    if (replayDue() && replay?.terrainReady()) {
      replayQueued = false;
      startThrottled();
    }
    drainWaterTiles();
    if (!reducedMotion.matches()) elapsedSeconds += dt;
    if (spring === null || reducedMotion.matches()) return;
    applySpringPose(elapsedSeconds);
  });

  const pendingDirty = new Set<number>();
  let pendingEverything = false;
  let pendingMirror: TerrainMirror | null = null;
  let pendingGround: DrawnGround | null = null;
  let computingFor: TerrainMirror | null = null;
  let recomputeWhenDone = false;
  let drawnSurface: RiverSurface = EMPTY_RIVER_SURFACE;
  let disposed = false;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;

  const startCompute = (): void => {
    const mirror = pendingMirror;
    const ground = pendingGround;
    if (mirror === null || ground === null) return;
    if (computingFor !== null) {
      recomputeWhenDone = true;
      return;
    }
    computingFor = mirror;
    const dirty = pendingEverything ? null : new Set(pendingDirty);
    pendingDirty.clear();
    pendingEverything = false;

    const finish = (surface: RiverSurface): void => {
      computingFor = null;
      if (disposed) return;
      // A stale answer (world switched) is dropped, but the queued recompute still runs.
      if (pendingMirror === mirror) {
        rebuild(mirror, ground, surface, dirty);
        drawnSurface = surface;
      }
      if (recomputeWhenDone) {
        recomputeWhenDone = false;
        startCompute();
      }
    };

    const answer = networkSource.compute(mirror);
    if (answer instanceof Promise) void answer.then(finish);
    else finish(answer);
  };

  const startThrottled = (): void => {
    if (throttleTimer !== null) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    if (disposed) return;
    lastRebuildMs = replay?.clock.milliseconds ?? performance.now();
    startCompute();
  };

  return {
    drawn: () => drawnSurface,
    settled: () => !replayDue() && computingFor === null && drainJob === null && throttleTimer === null,

    refresh(mirror: TerrainMirror, dirty: ReadonlySet<number>, ground: DrawnGround): void {
      pendingMirror = mirror;
      pendingGround = ground;
      for (const chunkIdx of dirty) pendingDirty.add(chunkIdx);
      if (replay) {
        replayQueued = true;
        return;
      }
      const waitMs = lastRebuildMs + RIVER_RECOMPUTE_INTERVAL_MS - performance.now();
      if (waitMs > 0) {
        // Throttled, not dropped: the held work starts once the interval has passed.
        throttleTimer ??= setTimeout(startThrottled, waitMs);
        return;
      }
      startThrottled();
    },

    forceRefresh(mirror: TerrainMirror, ground: DrawnGround): void {
      pendingMirror = mirror;
      pendingGround = ground;
      pendingEverything = true;
      clearPendingTiles();
      if (replay) replayQueued = true;
      else startThrottled();
    },

    dispose(): void {
      disposed = true;
      if (throttleTimer !== null) clearTimeout(throttleTimer);
      clearPendingTiles();
      networkSource.dispose();
      unregisterFrame();
      reducedMotion.stop();
      parent.remove(waterMesh);
      waterMesh.geometry.dispose();
      waterMaterial.dispose();
      springRingMaterial.dispose();
      springDomeMaterial.dispose();
      if (spring !== null) {
        parent.remove(spring.ringMesh);
        parent.remove(spring.domeMesh);
        spring.ringGeometry.dispose();
        spring.domeGeometry.dispose();
      }
    },
  };
}
