import {
  CHUNK_SIZE,
  DEFAULT_WORLD_SIZE,
  cellIndex,
  chunkIndex,
  chunkIndexOfCell,
  chunksPerEdge,
  carveAdmittedCells,
  cellX as cellXIn,
  cellY as cellYIn,
  runFloorBandAt as runFloorBandAtIn,
  packColumnSpans,
} from '@terrace/shared';
import type {
  ChunkUnlockMessage,
  Heightmap,
  JoinSnapshotMessage,
  SculptAppliedMessage,
  SculptDeniedMessage,
  SculptDeniedReason,
  SculptIntent,
  SculptTool,
  TerrainDiffMessage,
} from '@terrace/shared';
import type { Mesh } from 'three';
import type { NodeMaterial } from 'three/webgpu';
import {
  applyChunkUnlock,
  applySnapshot,
  createTerrainMirror,
  isCellReceived,
  sampleHeight,
  type TerrainMirror,
} from './terrain/mirror.ts';
import { visualReplay } from './plugins/kit/visualReplay.ts';
import { CELL_WORLD_SIZE } from './config.ts';
import {
  setServerVersion,
  setWorldIdentity,
  type DenialHint,
} from './state/hudState.ts';
import { noteBuildIdentity } from './net/buildReload.ts';
import {
  setPendingRestartSeconds,
  setPendingSwitch,
  setWorldLoaded,
  setWorldViewScope,
} from './state/worldsState.ts';
import {
  createPredictionStore,
  type PredictionStore,
} from './terrain/prediction.ts';
import {
  createTerrainMeshes,
  type TerrainLoadTrace,
  type TerrainMeshes,
} from './render/terrainMeshes.ts';
import {
  createDirectChunkBuildSource,
  createWorkerChunkBuildSource,
  type ChunkBuildSource,
} from './render/chunkBuildSource.ts';
import { warmTerrainMaterial } from './render/terrainMaterial.ts';
import { createCpuArenaStore, type ArenaStore } from './render/arenaStore.ts';
import {
  GpuArenaUnavailableError,
  createGpuArenaStore,
} from './render/gpuMesher/gpuArenaStore.ts';
import type {
  GpuChunkBuildSource,
  GpuMesherStats,
} from './render/gpuMesher/gpuChunkBuildSource.ts';
import { installMesherDump } from './render/gpuMesher/mesherDump.ts';
import { terrainMesher } from './state/terrainMesherPrefs.ts';
import {
  createLayerEdgeOverlay,
  type LayerEdgeOverlay,
  type LayerEdgeStyle,
  DEFAULT_CREASE_LOOK,
  type CreaseLook,
  DEFAULT_CELL_LOOK,
  type CellLook,
} from './render/layerEdgeOverlay.ts';
import { createEffect, createRoot, on } from 'solid-js';
import { createFrontierFog, type FrontierFog } from './render/frontierFog.ts';
import { createFrontierLine, type FrontierLine } from './render/frontierLine.ts';
import { frontierMistMode } from './state/frontierMistPrefs.ts';
import type { RiverSurface } from './render/water/riverSurface.ts';
import { createRiverRig, RIVER_RIG_DRAW_OBJECTS, type RiverRig } from './render/riverRig.ts';
import { createDrawnGround, drawnGroundYAt, type DrawnGround } from './terrain/drawnGround.ts';
import { createWorkerRiverNetworkSource } from './render/water/riverNetworkSource.ts';
import type { TerrainSink } from './net/connection.ts';
import type { Viewport } from './render/scene.ts';
import { rendererBackendName } from './render/rendererBackend.ts';
import { createWater, WATER_DRAW_OBJECTS, type Water } from './render/water.ts';
import {
  createRevealMask,
  revealedAtCell,
  type RevealClipUniforms,
  type RevealMask,
} from './render/revealMask.ts';
import type { ChartSource } from './terrain/chart.ts';
import {
  bandAtCellIn,
  bandOfPick as bandOfPickIn,
  carveBandOfPick as carveBandOfPickIn,
  graspSpanBandIn,
} from './terrain/pickBand.ts';
import {
  carveReachCell,
  pickPointedCellByRay,
  pickTerrainCellByRay,
  pickTerrainInColumn,
  type CellOccupancy,
  type PointedCellPick,
  type TerrainRayPick,
  type Vec3,
} from './terrain/picking.ts';

export interface LayerEdgeLight {
  readonly litSpanWorldUnits: number;
  readonly heldBand?: number | null;
}

/**
 * Which line a sculpt denial shows: `locked` core-locked ground, `nest` a
 * monster, `ward` relic bedrock, `mana-with-cost` mana. A malformed intent
 * or wire skew is `refused`, not a lock.
 */
export type { DenialHint };

/** The reasons that mean the ground itself said no; anything else is not a lock. */
const LOCKED_DENIAL_REASONS: readonly SculptDeniedReason[] = [
  'locked',
  'plugin-denied',
  'plugin-modified-invalid',
];

export function denialHintFor(
  reason: SculptDeniedReason | undefined,
  detail: string | undefined,
): DenialHint {
  const text = detail ?? '';
  if (text.includes('ward')) return 'ward';
  if (text.includes('mana')) return 'mana-with-cost';
  if (text.includes('monster') || text.includes('occupies') || text.includes('nest')) {
    return 'nest';
  }
  if (reason !== undefined && !LOCKED_DENIAL_REASONS.includes(reason)) return 'refused';
  return 'locked';
}

export interface World extends TerrainSink {
  canSculpt(): boolean;
  predictSculpt(intent: SculptIntent): void;
  /** Hint text the last sculpt denial selected; null before the first denial. */
  denialHint(): DenialHint | null;
  /** How many sculpt denials have arrived; every one pulses the refused hold. */
  deniedPulse(): number;
  /** Seqs sent but predicting no-ops: lane E renders these as ghosts. */
  ghostSeqs(): readonly number[];
  worldSize(): number;
  pickables(): Mesh[];
  revealedAt(x: number, y: number): boolean;
  applyRevealClip(material: NodeMaterial, label: string): void;
  revealClipUniforms(): RevealClipUniforms;
  pickCell(origin: Vec3, direction: Vec3): TerrainRayPick | null;
  pickInColumn(x: number, y: number, origin: Vec3, direction: Vec3): TerrainRayPick | null;
  pickPointedCell(
    origin: Vec3,
    direction: Vec3,
    occupants: readonly CellOccupancy[],
  ): PointedCellPick | null;
  highlightLayerEdge(pick: TerrainRayPick | null, light: LayerEdgeLight): number | null;
  setLayerEdgeStyle(style: LayerEdgeStyle): void;
  /** Draw the lip line over the lit riser; the riser face shows regardless. */
  setLipHighlight(visible: boolean): void;
  setCreaseLook(look: CreaseLook): void;
  setCellLook(look: CellLook): void;
  setCellLinesVisible(visible: boolean): void;
  setBandGridVisible(visible: boolean): void;
  setLipSmoothing(enabled: boolean): void;
  setBrushRefused(refused: boolean): void;
  /** Cap band of the layer holding `spanBand` (the column top when null); after a lower, the layer just beneath it. */
  bandAtCell(x: number, y: number, spanBand: number | null): number | null;
  /** Floor of the run down from `band` in this column — the slab a drag grabbed here writes. */
  runFloorBandAt(x: number, y: number, band: number): number | null;
  /** Cells a carve at this aim would cut, as offsets from it. The same array
   *  returns until an argument or the terrain changes. */
  carveCellsAt(
    x: number,
    y: number,
    band: number,
    radius: number,
    depthBands: number,
  ): readonly (readonly [number, number])[] | null;
  graspSpanBand(pick: TerrainRayPick | null, atX: number, atY: number): number | null;
  carveBand(pick: TerrainRayPick | null): number | null;
  /** Drawn band of the surface under the aim, for every face: what a stroke would edit there. */
  aimBand(pick: TerrainRayPick | null): number | null;
  carveReach(origin: Vec3, direction: Vec3, band: number): { x: number; y: number } | null;
  terrainSampleAt(x: number, y: number): number | null;
  terrainSpansAt(x: number, y: number): readonly number[] | null | undefined;
  terrainRevisionAt(x: number, y: number): number;
  drawnGroundYAt(cellX: number, cellZ: number): number | null;
  drawnRivers(): RiverSurface;
  /** Fires when drawn ground may have arrived or moved: chunk drawn, snapshot, unlock, sculpt. */
  onTerrainChanged(handler: (dirty: ReadonlySet<number>) => void): () => void;
  chartSource(): ChartSource | null;
  drawBudget(): number;
  terrainLoadTrace(): TerrainLoadTrace | null;
  /** Chunks queued, in flight or waiting to be spliced; 0 once the terrain is fully drawn. */
  pendingTerrainCount(): number;
  riversSettled(): boolean;
  /** True from a join or world-change snapshot until the terrain it brought is drawn; plugins are held meanwhile. */
  terrainBuildHeld(): boolean;
  /** Chunks the mesher drew blocky, ascending. */
  blockyChunks(): number[];
  /** What is meshing right now, which a runtime demotion can move away from the setting. */
  terrainMesherActive(): 'gpu' | 'cpu';
  /** Vertex bytes the terrain arena holds, whichever mesher owns it. */
  terrainResidentBytes(): number;
  gpuMesherStats(): GpuMesherStats | null;
  dispose(): void;
}

const nowMs = (): number => performance.now();

const NO_CHUNKS: ReadonlySet<number> = new Set<number>();

/** The store, the build source and the warm-up mesh of one mesher choice, disposed together. */
interface TerrainMesherRig {
  readonly kind: 'gpu' | 'cpu';
  readonly store: ArenaStore;
  readonly source: ChunkBuildSource;
  readonly gpuStats: () => GpuMesherStats | null;
  dispose(): void;
}

export interface WorldOptions {
  /** The session's CPU mesher, also the GPU mesher's fallback; the world disposes it. */
  readonly chunkBuildSource?: ChunkBuildSource;
  /** The session's GPU mesher, built once in main.tsx; `null` demotes every world. */
  readonly gpuMesher?: GpuChunkBuildSource | null;
}

export function createWorld(viewport: Viewport, options?: WorldOptions): World {
  const water: Water = createWater(viewport.scene, DEFAULT_WORLD_SIZE, { renderer: viewport.renderer });
  const fog: FrontierFog = createFrontierFog(viewport.scene, viewport.onFrame);
  const frontierLine: FrontierLine = createFrontierLine(viewport.scene);
  const disposeMistEffect = createRoot((dispose) => {
    createEffect(() => {
      const mode = frontierMistMode();
      fog.setMode(mode);
      frontierLine.setVisible(mode === 'line');
    });
    return dispose;
  });
  const revealMask: RevealMask = createRevealMask(DEFAULT_WORLD_SIZE);
  const rivers: RiverRig = createRiverRig(viewport.scene, viewport.onFrame, {
    networkSource: createWorkerRiverNetworkSource() ?? undefined,
    replay: visualReplay && {
      clock: visualReplay,
      terrainReady: () => meshes?.pendingCount() === 0,
    },
  });

  const chunkBuildSource: ChunkBuildSource =
    options?.chunkBuildSource ?? createWorkerChunkBuildSource() ?? createDirectChunkBuildSource();

  const gpuMesher: GpuChunkBuildSource | null = options?.gpuMesher ?? null;

  const drawnChunkScratch = new Set<number>();

  let rig: TerrainMesherRig | null = null;
  /** Set once by a runtime demotion; the GPU path is not retried for the rest of the session. */
  let gpuDemotedReason: string | null = null;

  let mirror: TerrainMirror | null = null;
  let drawnGround: DrawnGround | null = null;
  let meshes: TerrainMeshes | null = null;
  let layerEdges: LayerEdgeOverlay | null = null;
  let layerEdgeStyle: LayerEdgeStyle = 'debug';
  let creaseLook: CreaseLook = DEFAULT_CREASE_LOOK;
  let lipHighlight = true;
  let cellLook: CellLook = DEFAULT_CELL_LOOK;
  let cellLinesVisible = false;
  let bandGridVisible = false;
  let lipSmoothing = false;
  let predictions: PredictionStore | null = null;

  let chunkRevisions: Int32Array | null = null;
  let terrainEpoch = 0;
  /** Bumps on every terrain revision anywhere; never resets. */
  let terrainChanges = 0;
  let carveMemo: {
    readonly map: Heightmap;
    readonly terrainChanges: number;
    readonly x: number;
    readonly y: number;
    readonly band: number;
    readonly radius: number;
    readonly depthBands: number;
    readonly cells: readonly (readonly [number, number])[];
  } | null = null;

  const terrainChangedHandlers = new Set<(dirty: ReadonlySet<number>) => void>();

  const noteTerrainRevisions = (dirty: ReadonlySet<number>): void => {
    if (chunkRevisions === null || dirty.size === 0) return;
    terrainChanges++;
    for (const idx of dirty) {
      if (idx >= 0 && idx < chunkRevisions.length) chunkRevisions[idx]++;
    }
    for (const handler of [...terrainChangedHandlers]) handler(dirty);
  };

  let framedWorldSize = 0;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;

  // Brush refusals pulse the red hold in the main sink. This record selects the hint.
  let lastDenial: {
    readonly seq: number;
    readonly reason: SculptDeniedReason | undefined;
    readonly detail: string | undefined;
    readonly hint: DenialHint;
  } | null = null;
  let deniedPulses = 0;

  const bandOfPick = (pick: TerrainRayPick): number | null =>
    mirror === null ? null : bandOfPickIn(mirror.map, pick);

  const carveBandOfPick = (pick: TerrainRayPick): number | null =>
    mirror === null ? null : carveBandOfPickIn(mirror.map, pick);

  const clearExpiryTimer = (): void => {
    if (expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  };

  const applyDirty = (dirty: Set<number>): void => {
    if (dirty.size > 0) {
      meshes?.update(dirty);
      noteTerrainRevisions(dirty);
      if (mirror !== null) {
        fog.refresh(mirror, dirty);
        frontierLine.refresh(mirror, dirty);
        water.refresh(mirror, dirty);
      }
    }
    if (mirror !== null && drawnGround !== null) {
      rivers.refresh(mirror, NO_CHUNKS, drawnGround);
    }
  };

  const armExpiryTimer = (): void => {
    clearExpiryTimer();
    const dueAt = predictions?.nextExpiryAtMs();
    if (dueAt === null || dueAt === undefined) return;
    expiryTimer = setTimeout(
      () => {
        expiryTimer = null;
        if (meshes === null || predictions === null) return;
        applyDirty(predictions.expire(nowMs()));
        armExpiryTimer();
      },
      Math.max(0, dueAt - nowMs()),
    );
  };

  const logMesher = (kind: 'gpu' | 'cpu', reason: string): void => {
    console.info(
      `[terrace] terrain mesher: ${kind === 'gpu' ? 'GPU compute' : 'CPU workers'}`,
      reason,
    );
  };

  const createCpuRig = (reason: string): TerrainMesherRig => {
    const store = createCpuArenaStore();
    const warmUp = warmTerrainMaterial(viewport.terrainGroup, store.material, store.layout);
    logMesher('cpu', reason);
    return {
      kind: 'cpu',
      store,
      source: chunkBuildSource,
      gpuStats: (): GpuMesherStats | null => null,
      dispose(): void {
        warmUp.removeFromParent();
        store.destroy();
      },
    };
  };

  /** The rig, or the reason the GPU path was refused. */
  const createGpuRig = (): TerrainMesherRig | string => {
    if (gpuMesher === null) return 'the session has no GPU terrain mesher';
    if (rendererBackendName(viewport.renderer) !== 'webgpu') {
      return 'the renderer is not running the WebGPU backend';
    }
    let store: ArenaStore;
    try {
      store = createGpuArenaStore(viewport.renderer, {
        onFailure: (error) => demoteToCpu(error.message),
        onFrameCommands: (encoder) => gpuMesher.recordEmitTimestamps(encoder),
      });
    } catch (error) {
      if (!(error instanceof GpuArenaUnavailableError)) throw error;
      return error.message;
    }
    const warmUp = warmTerrainMaterial(viewport.terrainGroup, store.material, store.layout);
    logMesher('gpu', `setting "${terrainMesher()}" on the WebGPU backend`);
    return {
      kind: 'gpu',
      store,
      source: gpuMesher,
      gpuStats: (): GpuMesherStats | null => gpuMesher.stats(),
      // The mesher is the session's, not the rig's: a swap back to the GPU reuses it.
      dispose(): void {
        warmUp.removeFromParent();
        store.destroy();
      },
    };
  };

  const createMesherRig = (): TerrainMesherRig => {
    if (terrainMesher() === 'cpu') {
      return createCpuRig('the terrain mesher setting is CPU workers');
    }
    if (gpuDemotedReason !== null) return createCpuRig(gpuDemotedReason);
    const gpu = createGpuRig();
    return typeof gpu === 'string' ? createCpuRig(gpu) : gpu;
  };

  // One wiring path for a fresh world and for a live mesher swap. The mirror is the
  // caller's: a swap keeps the one it already has.
  const buildTerrain = (
    nextMirror: TerrainMirror,
  ): { meshes: TerrainMeshes; ground: DrawnGround } => {
    const worldSize = nextMirror.map.size;
    meshes?.dispose();
    layerEdges?.dispose();
    rig?.dispose();
    const nextRig = createMesherRig();
    rig = nextRig;
    const nextMeshes = createTerrainMeshes(
      viewport.terrainGroup,
      nextMirror,
      { onFrame: (handler) => viewport.onFrame(handler), replay: visualReplay },
      nextRig.source,
      nextRig.store,
    );
    const nextLayerEdges = createLayerEdgeOverlay(
      viewport.terrainGroup,
      nextMirror,
      worldSize,
      nextMeshes.drawnGround(),
    );
    nextLayerEdges.setCreaseLook(creaseLook);
    nextLayerEdges.setStyle(layerEdgeStyle);
    nextLayerEdges.setLipHighlight(lipHighlight);
    nextLayerEdges.setCellLook(cellLook);
    nextLayerEdges.setCellLinesVisible(cellLinesVisible);
    nextLayerEdges.setBandGridVisible(bandGridVisible);
    nextLayerEdges.setLipSmoothing(lipSmoothing);
    const nextGround = createDrawnGround(nextMirror, nextMeshes.drawnGround());
    nextMirror.isDrawnCell = (x, y) => nextGround.isDrawnAt(x, y);
    nextMirror.isBlockyCell = (x, y) => nextMeshes.drawnGround().chartOf(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE))?.plan.blocky ?? false;
    nextMeshes.onChunkDrawn((chunkIdx) => {
      nextLayerEdges.refreshChunk(chunkIdx);
      drawnChunkScratch.clear();
      drawnChunkScratch.add(chunkIdx);
      // Drawn ground is read by plugins through drawnGroundYAt; its arrival is a revision too.
      noteTerrainRevisions(drawnChunkScratch);
      rivers.refresh(nextMirror, drawnChunkScratch, nextGround);
    });
    meshes = nextMeshes;
    layerEdges = nextLayerEdges;
    drawnGround = nextGround;
    return { meshes: nextMeshes, ground: nextGround };
  };

  const resetWorld = (
    worldSize: number,
  ): {
    mirror: TerrainMirror;
    meshes: TerrainMeshes;
    predictions: PredictionStore;
    ground: DrawnGround;
  } => {
    predictions = null;
    clearExpiryTimer();
    // Each chunk can advance at most once per change. Start above every previous chunk revision.
    terrainEpoch = ++terrainChanges;
    chunkRevisions = new Int32Array(chunksPerEdge(worldSize) ** 2);
    carveMemo = null;
    const nextMirror = createTerrainMirror(worldSize);
    mirror = nextMirror;
    const built = buildTerrain(nextMirror);
    const nextPredictions = createPredictionStore(nextMirror);
    water.setWorldSize(worldSize);

    if (worldSize !== framedWorldSize) {
      viewport.restoreOrFocus(worldSize);
      framedWorldSize = worldSize;
    }

    return {
      mirror: nextMirror,
      meshes: built.meshes,
      predictions: nextPredictions,
      ground: built.ground,
    };
  };

  // Everything downstream of the arena is rebuilt from the mirror the world already holds.
  const rebuildTerrain = (): void => {
    const current = mirror;
    if (current === null) return;
    const built = buildTerrain(current);
    built.meshes.update(current.received);
    noteTerrainRevisions(current.received);
    fog.sync(current);
    frontierLine.sync(current);
    revealMask.sync(current);
    water.sync(current);
    water.refresh(current, current.received);
    rivers.forceRefresh(current, built.ground);
  };

  // Both demotion signals arrive inside a frame callback or a promise, so the rebuild waits
  // for the stack to unwind rather than disposing the arena mid-frame.
  function demoteToCpu(reason: string): void {
    if (gpuDemotedReason !== null) return;
    gpuDemotedReason = reason;
    console.warn(`[terrace] terrain mesher: demoted to CPU workers — ${reason}`);
    queueMicrotask(() => {
      if (rig?.kind === 'gpu') rebuildTerrain();
    });
  }

  // A lost device takes every later build to the workers; the same rebuild the injection
  // guard uses moves what is already drawn.
  const stopDeviceLostWatch = gpuMesher?.onDeviceLost((reason) => demoteToCpu(reason));

  const disposeMesherEffect = createRoot((dispose) => {
    createEffect(on(terrainMesher, () => rebuildTerrain(), { defer: true }));
    return dispose;
  });

  // Only a snapshot arms it, so sculpts never hold plugins. A chunk whose build never
  // succeeds keeps it armed, and the plugins held, for the rest of that world.
  let snapshotBuildHeld = false;
  // Pose phase: the host reads it at the start of the same frame, before any plugin runs.
  const stopBuildHoldWatch = viewport.onFrame(() => {
    if (snapshotBuildHeld && (meshes?.pendingCount() ?? 0) === 0) snapshotBuildHeld = false;
  }, 'pose');

  const stopMesherDump = import.meta.env.DEV
    ? installMesherDump({
        camera: viewport.camera,
        renderer: viewport.renderer,
        mirror: () => mirror,
        meshes: () => meshes,
        store: () => rig?.store ?? null,
        gpuMesher,
      })
    : null;

  return {
    onSnapshot(msg: JoinSnapshotMessage): void {
      // Before the first terrain notification below, so plugins never see it unheld.
      snapshotBuildHeld = true;
      setWorldIdentity({
        name: msg.worldName ?? null,
        difficulty: msg.difficulty ?? null,
      });
      setWorldLoaded(true);
      setWorldViewScope('mine');
      setPendingSwitch(null);
      setPendingRestartSeconds(null);
      setServerVersion(msg.serverVersion);
      noteBuildIdentity(msg.buildIdentity);

      const previous = mirror?.map.size === msg.worldSize ? mirror.received : null;
      const fresh = resetWorld(msg.worldSize);
      const snapshotDirty = fresh.predictions.applyAuthoritative(
        (m) => {
          return applySnapshot(m, msg);
        },
        nowMs(),
      );
      fresh.meshes.update(snapshotDirty);
      // Returning from whole-world view also invalidates chunks that disappeared.
      noteTerrainRevisions(previous ? new Set([...previous, ...snapshotDirty]) : snapshotDirty);
      fog.sync(fresh.mirror);
      frontierLine.sync(fresh.mirror);
      revealMask.sync(fresh.mirror);
      water.sync(fresh.mirror);
      water.refresh(fresh.mirror, snapshotDirty);
      rivers.forceRefresh(fresh.mirror, fresh.ground);
      predictions = fresh.predictions;
    },

    onWorldUnloaded(): void {
      const dirty = predictions?.clear();
      predictions = null;
      clearExpiryTimer();
      if (dirty !== undefined && dirty.size > 0) applyDirty(dirty);
      setWorldLoaded(false);
    },

    onChunkUnlock(msg: ChunkUnlockMessage): void {
      if (meshes === null || predictions === null || mirror === null) return;
      const unlockDirty = predictions.applyAuthoritative(
        (m) => applyChunkUnlock(m, msg),
        nowMs(),
      );
      meshes.update(unlockDirty);
      noteTerrainRevisions(unlockDirty);
      fog.sync(mirror);
      frontierLine.sync(mirror);
      revealMask.sync(mirror);
      water.sync(mirror);
      water.refresh(mirror, unlockDirty);
      if (drawnGround !== null) rivers.refresh(mirror, NO_CHUNKS, drawnGround);
      armExpiryTimer();
    },

    onTerrainDiff(msg: TerrainDiffMessage): void {
      if (meshes === null || predictions === null) return;
      applyDirty(
        predictions.applyCellDiff(msg, nowMs()),
      );
      armExpiryTimer();
    },

    canSculpt(): boolean {
      return predictions !== null;
    },

    predictSculpt(intent: SculptIntent): void {
      if (meshes === null || predictions === null) return;
      applyDirty(predictions.predict(intent, nowMs()));
      armExpiryTimer();
    },

    denialHint(): DenialHint | null {
      return lastDenial === null ? null : lastDenial.hint;
    },

    deniedPulse(): number {
      return deniedPulses;
    },

    ghostSeqs(): readonly number[] {
      return predictions?.ghostSeqs() ?? [];
    },

    onSculptDenied(msg: SculptDeniedMessage): void {
      if (meshes !== null && predictions !== null) {
        applyDirty(predictions.resolveSeq(msg.seq));
        armExpiryTimer();
      }
      if (msg.reason === 'world-unavailable') return;
      deniedPulses++;
      lastDenial = {
        seq: msg.seq,
        reason: msg.reason,
        detail: msg.detail,
        hint: denialHintFor(msg.reason, msg.detail),
      };
    },

    onSculptApplied(msg: SculptAppliedMessage): void {
      if (meshes === null || predictions === null) return;
      applyDirty(predictions.resolveSeq(msg.seq));
      armExpiryTimer();
    },

    worldSize(): number {
      return mirror?.map.size ?? 0;
    },

    terrainSampleAt(x: number, y: number): number | null {
      if (mirror === null) return null;
      if (!isCellReceived(mirror, x, y)) return null;
      return sampleHeight(mirror, x, y);
    },

    terrainSpansAt(x: number, y: number): readonly number[] | null | undefined {
      if (mirror === null || !isCellReceived(mirror, x, y)) return null;
      return packColumnSpans(mirror.map, x, y);
    },

    terrainRevisionAt(x: number, y: number): number {
      if (mirror === null || chunkRevisions === null) return 0;
      const max = mirror.map.size - 1;
      const cx = x < 0 ? 0 : x > max ? max : x;
      const cy = y < 0 ? 0 : y > max ? max : y;
      return terrainEpoch + chunkRevisions[chunkIndexOfCell(mirror.map.size, cx, cy)];
    },

    drawnRivers: () => rivers.drawn(),

    drawnGroundYAt(cellX: number, cellZ: number): number | null {
      if (drawnGround === null || mirror === null) return null;
      return drawnGroundYAt(mirror, drawnGround, cellX, cellZ);
    },

    onTerrainChanged(handler: (dirty: ReadonlySet<number>) => void): () => void {
      terrainChangedHandlers.add(handler);
      return () => {
        terrainChangedHandlers.delete(handler);
      };
    },

    highlightLayerEdge(pick: TerrainRayPick | null, light: LayerEdgeLight): number | null {
      if (layerEdges === null) return null;
      const band = light.heldBand ?? (pick === null ? null : bandOfPick(pick));
      const atX = pick === null ? 0 : pick.hitX;
      const atZ = pick === null ? 0 : pick.hitZ;
      // Lip proximity decides what the overlay draws, never which band the aim names.
      layerEdges.lightBand(pick, band, atX, atZ, light.litSpanWorldUnits);
      return band;
    },
    setLayerEdgeStyle(style: LayerEdgeStyle): void {
      layerEdgeStyle = style;
      layerEdges?.setStyle(style);
    },
    setLipHighlight(visible: boolean): void {
      lipHighlight = visible;
      layerEdges?.setLipHighlight(visible);
    },
    setCreaseLook(look: CreaseLook): void {
      creaseLook = look;
      layerEdges?.setCreaseLook(look);
    },
    setCellLook(look: CellLook): void {
      cellLook = look;
      layerEdges?.setCellLook(look);
    },
    setCellLinesVisible(visible: boolean): void {
      cellLinesVisible = visible;
      layerEdges?.setCellLinesVisible(visible);
    },
    setBandGridVisible(visible: boolean): void {
      bandGridVisible = visible;
      layerEdges?.setBandGridVisible(visible);
    },
    setLipSmoothing(enabled: boolean): void {
      lipSmoothing = enabled;
      layerEdges?.setLipSmoothing(enabled);
    },
    setBrushRefused(refused: boolean): void {
      layerEdges?.setRefused(refused);
    },
    bandAtCell(x: number, y: number, spanBand: number | null): number | null {
      if (mirror === null) return null;
      return bandAtCellIn(mirror, x, y, spanBand);
    },
    runFloorBandAt(x: number, y: number, band: number): number | null {
      if (mirror === null) return null;
      return runFloorBandAtIn(mirror.map, x, y, band);
    },
    carveCellsAt(
      x: number,
      y: number,
      band: number,
      radius: number,
      depthBands: number,
    ): readonly (readonly [number, number])[] | null {
      if (mirror === null) return null;
      const map = mirror.map;
      const memo = carveMemo;
      if (
        memo !== null &&
        memo.map === map &&
        memo.terrainChanges === terrainChanges &&
        memo.x === x &&
        memo.y === y &&
        memo.band === band &&
        memo.radius === radius &&
        memo.depthBands === depthBands
      ) {
        return memo.cells;
      }
      // Frozen: callers share this array until the answer changes.
      const cells = Object.freeze(carveAdmittedCells(map, x, y, radius, band, depthBands).map(
        (i) => Object.freeze([cellXIn(map.size, i) - x, cellYIn(map.size, i) - y] as const),
      ));
      carveMemo = { map, terrainChanges, x, y, band, radius, depthBands, cells };
      return cells;
    },
    graspSpanBand(pick: TerrainRayPick | null, atX: number, atY: number): number | null {
      if (pick === null || mirror === null) return null;
      // The pick proves its own column holds the span; another column must be asked.
      return graspSpanBandIn(mirror.map, pick, atX, atY);
    },
    carveBand(pick: TerrainRayPick | null): number | null {
      if (pick === null) return null;
      return carveBandOfPick(pick);
    },
    aimBand(pick: TerrainRayPick | null): number | null {
      if (pick === null) return null;
      return bandOfPick(pick);
    },
    carveReach(origin: Vec3, direction: Vec3, band: number): { x: number; y: number } | null {
      if (mirror === null) return null;
      return carveReachCell(mirror, origin, direction, band, layerEdges);
    },
    pickCell(origin: Vec3, direction: Vec3): TerrainRayPick | null {
      if (mirror === null) return null;
      return pickTerrainCellByRay(mirror, origin, direction, layerEdges);
    },
    pickInColumn(x: number, y: number, origin: Vec3, direction: Vec3): TerrainRayPick | null {
      if (mirror === null) return null;
      return pickTerrainInColumn(mirror, x, y, origin, direction, layerEdges);
    },
    pickPointedCell(
      origin: Vec3,
      direction: Vec3,
      occupants: readonly CellOccupancy[],
    ): PointedCellPick | null {
      if (mirror === null) return null;
      return pickPointedCellByRay(mirror, origin, direction, occupants, layerEdges);
    },

    drawBudget(): number {
      return (
        (meshes?.drawCallCount() ?? 0) +
        fog.drawCallCount() +
        WATER_DRAW_OBJECTS +
        RIVER_RIG_DRAW_OBJECTS +
        (layerEdges?.drawCallCount() ?? 0)
      );
    },
    terrainLoadTrace(): TerrainLoadTrace | null {
      return meshes?.loadTrace() ?? null;
    },
    pendingTerrainCount(): number {
      return meshes?.pendingCount() ?? 0;
    },
    riversSettled: rivers.settled,
    terrainBuildHeld(): boolean {
      return snapshotBuildHeld;
    },
    blockyChunks(): number[] {
      return meshes?.drawnGround().blockyChunkIndices() ?? [];
    },
    terrainMesherActive(): 'gpu' | 'cpu' {
      return rig?.kind ?? 'cpu';
    },
    terrainResidentBytes(): number {
      return rig?.store.residentBytes() ?? 0;
    },
    gpuMesherStats(): GpuMesherStats | null {
      return rig?.gpuStats() ?? null;
    },
    chartSource(): ChartSource | null {
      const m = mirror;
      if (m === null) return null;
      return {
        size: m.map.size,
        heightAt: (x: number, y: number): number =>
          m.map.cells[cellIndex(m.map, x, y)],
        revealedAt: (x: number, y: number): boolean => revealedAtCell(m, x, y),
      };
    },

    pickables(): Mesh[] {
      return meshes?.pickables() ?? [];
    },

    revealedAt(x: number, y: number): boolean {
      const m = mirror;
      return m === null ? false : revealedAtCell(m, x, y);
    },

    applyRevealClip(material: NodeMaterial, label: string): void {
      revealMask.applyRevealClip(material, label);
    },

    revealClipUniforms(): RevealClipUniforms {
      return revealMask.uniforms();
    },

    dispose(): void {
      disposeMistEffect();
      disposeMesherEffect();
      clearExpiryTimer();
      terrainChangedHandlers.clear();
      stopBuildHoldWatch();
      stopMesherDump?.();
      stopDeviceLostWatch?.();
      meshes?.dispose();
      layerEdges?.dispose();
      rig?.dispose();
      rig = null;
      meshes = null;
      layerEdges = null;
      mirror = null;
      carveMemo = null;
      drawnGround = null;
      predictions = null;
      water.dispose();
      fog.dispose();
      frontierLine.dispose();
      revealMask.dispose();
      rivers.dispose();
      gpuMesher?.dispose();
      chunkBuildSource.dispose();
    },
  };
}
