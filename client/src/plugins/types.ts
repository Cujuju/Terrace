import type { SculptIntent } from '@terrace/shared';
import type { Group, Intersection, Object3D, Ray } from 'three';
import type { NodeMaterial } from 'three/webgpu';
import type { Component } from 'solid-js';
import type { CellOccupancy } from '../terrain/occupancy.ts';
import type { RevealClipUniforms } from '../render/revealMask.ts';
import type { RigAsset } from '../render/rigAsset.ts';

export type { CellColumn, CellOccupancy, CellRayChord } from '../terrain/occupancy.ts';

export type RigLighting = 'sky-environment' | 'lamps-only';

export interface ToolCell { readonly x: number; readonly y: number }
export interface ToolInputOptions {
  active(): boolean;
  pick: 'terrain' | 'world';
  onPress(cell: ToolCell | null): void;
}
export interface ToolInput {
  /** Re-picks the current visible ray, including camera and terrain changes. */
  aim(): ToolCell | null;
  dispose(): void;
}

export interface SkyRigState {
  readonly sunDirection: { readonly x: number; readonly y: number; readonly z: number };
  readonly sunColor: number;
  readonly sunIntensity: number;
  readonly hemisphereSkyColor: number;
  readonly hemisphereGroundColor: number;
  readonly hemisphereIntensity: number;
  readonly ambientColor: number;
  readonly ambientIntensity: number;
  readonly backgroundColor: number;
}

export interface GroundShadeDisc {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly radius: number;
  readonly darkness: number;
  readonly inner: number;
  /** Clear eye radius in world units; absent or zero keeps a solid disc. */
  readonly eyeRadius?: number;
}

export interface WorldPosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SfxOptions {
  readonly at?: WorldPosition;
  readonly gain?: number;
  readonly playbackRate?: number;
  readonly delaySeconds?: number;
  /** World units from the source it still plays at full level; louder things carry further. */
  readonly carry?: number;
}

/** One place a looping sound comes from. */
export interface LoopSource {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly gain: number;
  readonly playbackRate?: number;
}

/** Read once, when a url's loop is first given a source. */
export interface LoopOptions {
  readonly carry?: number;
  readonly bus?: 'sfx' | 'ambience';
}

/** Rivers and lakes as last drawn; a new object after every recompute. */
export interface DrawnRivers {
  readonly cells: Int32Array;
  readonly bands: Int16Array;
}

export interface MusicOutlet {
  readonly context: AudioContext;
  readonly destination: AudioNode;
}

export interface MusicGenerator {
  stop(fadeSeconds: number): void;
}

export interface PluginAudio {
  preload(url: string): void;

  playSfx(url: string, opts?: SfxOptions): void;

  ambience(url: string, weight: number): void;

  /** Every place `url` sounds from now. Call again as they move; the loudest few get voices. */
  loops(url: string, sources: readonly LoopSource[], opts?: LoopOptions): void;

  setMusic(url: string | null): void;

  setMusicGenerator(start: ((outlet: MusicOutlet) => MusicGenerator) | null): void;
}

export interface MoverPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly bodyBottomY: number;
  readonly bodyHeight: number;
}

export interface ClientPluginCtx {
  /** Aborted before disposal, including canceled preloads. */
  readonly signal: AbortSignal;
  readonly layer: Group;

  readonly audio: PluginAudio;

  worldSize(): number;

  /** The server's raw height sample, for reproducing server rules. Anything drawn uses drawnGroundYAt. */
  terrainSampleAt(x: number, y: number): number | null;
  /** Packed spans; undefined is a single span, null is unknown terrain. */
  terrainSpansAt(x: number, y: number): readonly number[] | null | undefined;

  terrainRevisionAt(x: number, y: number): number;

  drawnGroundYAt(cellX: number, cellZ: number): number | null;

  drawnRivers(): DrawnRivers;

  /** Changed chunk indices when ground arrives or moves: chunk drawn, snapshot, unlock, sculpt. */
  onTerrainChanged(handler: (dirty: ReadonlySet<number>) => void): () => void;

  onMessage(type: string, handler: (payload: unknown) => void): () => void;

  send(type: string, payload: unknown): void;

  onFrame(handler: (dt: number) => void): () => void;

  /** Host-timed and auto-cleared on unmount; prefer over globals. */
  setInterval(handler: () => void, ms: number): () => void;

  /** Host-timed and auto-cleared on unmount; prefer over globals. */
  setTimeout(handler: () => void, ms: number): () => void;

  onWorldReset(handler: () => void): () => void;

  registerHudPanel(
    component: Component,
    options?: {
      placement?:
        | 'panel'
        | 'top-center'
        | 'bottom-center'
        | 'bottom-right'
        | 'connection'
        | 'settings';
      headerSummary?: Component;
      tabSummary?: () => string;
      hasBody?: () => boolean;
    },
  ): void;

  registerTool(tool: {
    id: string;
    label: string;
    title: string;
    icon: Component;
    onSelected: (selected: boolean) => void;
  }): void;

  registerWorldHeaderAction(action: {
    icon: Component;
    label: string;
    onClick: () => void;
  }): void;

  onCanvasPress(handler: (event: PointerEvent) => boolean): () => void;

  bindToolInput(options: ToolInputOptions): ToolInput;

  pickTerrainCell(clientX: number, clientY: number): { x: number; y: number } | null;

  /** Camera ray under the pointer; `groundDistance` is where terrain first blocks it (Infinity if none). */
  aimRay(clientX: number, clientY: number): { ray: Ray; groundDistance: number } | null;

  /** Mesh hits use the nearest registered ancestor's resolver; null skips the hit. */
  markPickable(
    object: Object3D,
    occupancy?: CellOccupancy,
    resolveHit?: (hit: Intersection) => { x: number; y: number } | null,
  ): () => void;

  pickWorldCell(clientX: number, clientY: number): { x: number; y: number } | null;

  cameraPosition(): WorldPosition;

  /** Conservative view-frustum sphere test, updated once per frame; true if the sphere may be visible. */
  isSphereInView?(x: number, y: number, z: number, radius: number): boolean;

  revealedAt(x: number, y: number): boolean;

  applyRevealClip(material: NodeMaterial, label: string): void;

  revealClipUniforms(): RevealClipUniforms;

  publishGroundShade(lookup: () => readonly GroundShadeDisc[]): () => void;

  publishMovers(lookup: (id: number) => MoverPose | null): () => void;

  moverPose(pluginName: string, id: number): MoverPose | null;

  publishGauge(key: string, read: () => number): () => void;

  gauge(pluginName: string, key: string): number | null;

  onLocalIntent(handler: (intent: SculptIntent) => boolean): () => void;

  setSkyRig(state: SkyRigState): void;

  loadRigAsset(url: string, lighting: RigLighting): Promise<RigAsset>;

  modulateSkyRig(modify: (state: SkyRigState) => SkyRigState): () => void;

  /** Asks the host to re-run the settle shader warmup once it has run; coalesced. */
  requestShaderWarmup(): void;
}

export interface TerraceClientPlugin {
  readonly name: string;

  readonly drawBudget: number;

  /**
   * Each onTerrainChanged subscriber receives the union of dirty chunks once per changed frame
   * before rendering. Snapshot batches still run before release warmup.
   */
  readonly batchTerrainChanges?: boolean;

  readonly groundShadeBudget?: number;

  readonly clientOnly?: boolean;

  attach(ctx: ClientPluginCtx): void;

  /** Runs after attach. Sound only: it cannot break drawing, and ctx undoes what it registers. */
  attachSound?(ctx: ClientPluginCtx): void;

  preload?(ctx: ClientPluginCtx): Promise<void>;

  dispose?(): void;
}
