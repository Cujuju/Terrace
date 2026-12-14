import { Group } from 'three';
import { NO_SAMPLE } from '../../../client/src/plugins/kit/viewReconcile.ts';
import {
  serverGroundSampler,
  serverWorldPosition,
  followClimbGroundY,
  newClimbGroundState,
  type ClimbGroundState,
} from '../../../client/src/plugins/kit/groundFollow.ts';
import {
  advanceClimbRiserShift,
  newClimbRiserShift,
  type ClimbRiserShift,
} from '../../../client/src/plugins/kit/climbRiser.ts';
import { moverGaitOf } from '../../../client/src/plugins/kit/moverGait.ts';
import { MAX_RELIEF_WORLD_UNITS, moverStanceFromWire } from '@terrace/shared';
import type {
  ClientPluginCtx,
  MoverPose,
  TerraceClientPlugin,
} from '../../../client/src/plugins/types.ts';
import {
  PILGRIMS_ENTITIES_MESSAGE,
  PILGRIMS_PLUGIN_NAME,
  parseEntitiesPayload,
  type SettlerRace,
  type WalkerKind,
} from '../protocol.ts';
import { PilgrimInterpolator, type InterpolatedPilgrim } from './interpolation.ts';
import {
  PILGRIM_HEIGHT,
  createPilgrimModels,
  type PilgrimModels,
} from './models.ts';

const PHASE_RADIANS_PER_ID = Math.PI * (3 - Math.sqrt(5));

const MAX_ANIMATION_STEP_SECONDS = 0.1;

// Covers full terrain relief plus body/riser margin so climbing pilgrims never clip at frustum edges.
const PILGRIM_FRUSTUM_MARGIN_WORLD_UNITS = 8;
const PILGRIM_FRUSTUM_CENTER_Y = MAX_RELIEF_WORLD_UNITS / 2;
const PILGRIM_FRUSTUM_RADIUS = PILGRIM_FRUSTUM_CENTER_Y + PILGRIM_FRUSTUM_MARGIN_WORLD_UNITS;

interface PilgrimView {
  race: SettlerRace;
  kind: WalkerKind;
  readonly phase: number;
  drawn: boolean;
  culled: boolean;
  drawnX: number;
  drawnY: number | null;
  drawnZ: number;
  readonly riserShift: ClimbRiserShift;
  readonly climbGround: ClimbGroundState;
}

let models: PilgrimModels | null = null;
let container: Group | null = null;
let activeCtx: ClientPluginCtx | null = null;
let lastFrameDt = 0;
let lastSampled: ReadonlyMap<number, InterpolatedPilgrim> = NO_SAMPLE;
const views = new Map<number, PilgrimView>();
const interpolator = new PilgrimInterpolator();

let unmarkPickable: (() => void) | null = null;
let unpublishMovers: (() => void) | null = null;
let animationSeconds = 0;
let unsubscribeMessages: (() => void) | null = null;
let unsubscribeFrames: (() => void) | null = null;
let unsubscribeReset: (() => void) | null = null;

function reconcileViews(sampled: ReadonlyMap<number, InterpolatedPilgrim>): void {
  for (const [id, pilgrim] of sampled) {
    if (views.has(id)) continue;
    views.set(id, {
      race: pilgrim.race,
      kind: pilgrim.kind,
      phase: id * PHASE_RADIANS_PER_ID,
      drawn: false,
      culled: false,
      drawnX: 0,
      drawnY: null,
      drawnZ: 0,
      riserShift: newClimbRiserShift(),
      climbGround: newClimbGroundState(),
    });
  }

  for (const [id] of views) {
    if (sampled.has(id)) continue;
    views.delete(id);
  }
}

function forgetViews(): void {
  reconcileViews(NO_SAMPLE);
  interpolator.clear();
  lastSampled = NO_SAMPLE;
}

function updatePilgrimPose(
  ctx: ClientPluginCtx,
  pilgrim: InterpolatedPilgrim,
  view: PilgrimView,
  groundAt: (cellX: number, cellY: number) => number | null,
  dt: number,
): boolean {
  const terrainY = groundAt(pilgrim.x, pilgrim.y);
  if (terrainY === null) {
    view.drawn = false;
    view.drawnY = null;
    view.riserShift.x = 0;
    view.riserShift.y = 0;
    return false;
  }
  // Continuous climb progress joins drawn support at both ends.
  const drawnY = followClimbGroundY(view.climbGround, ctx, pilgrim, view.drawnY, terrainY, dt);
  if (drawnY === null) {
    view.drawn = false;
    return false;
  }
  view.drawnY = drawnY;
  advanceClimbRiserShift(view.riserShift, ctx, pilgrim, drawnY, dt);
  view.drawnX = serverWorldPosition(pilgrim.x + view.riserShift.x);
  view.drawnZ = serverWorldPosition(pilgrim.y + view.riserShift.y);
  view.drawn = true;
  return true;
}

function renderFrame(ctx: ClientPluginCtx, dt: number): void {
  if (models === null) return;
  const step = Math.min(dt, MAX_ANIMATION_STEP_SECONDS);
  animationSeconds += step;
  lastFrameDt = dt;
  interpolator.advance(dt);

  const sampled = interpolator.sample();
  lastSampled = sampled;
  reconcileViews(sampled);
  models.beginFrame(animationSeconds);

  const groundAt = serverGroundSampler(ctx);

  for (const [id, pilgrim] of sampled) {
    const view = views.get(id);
    if (view === undefined) continue;
    view.race = pilgrim.race;
    view.kind = pilgrim.kind;

    if (
      ctx.isSphereInView !== undefined &&
      !ctx.isSphereInView(
        serverWorldPosition(pilgrim.x),
        PILGRIM_FRUSTUM_CENTER_Y,
        serverWorldPosition(pilgrim.y),
        PILGRIM_FRUSTUM_RADIUS,
      )
    ) {
      view.culled = true;
      continue;
    }

    view.culled = false;
    if (!updatePilgrimPose(ctx, pilgrim, view, groundAt, dt)) continue;
    models.draw(
      view.race,
      view.kind,
      view.phase,
      moverGaitOf(pilgrim.climbHeight, pilgrim.falling, moverStanceFromWire(pilgrim.stance)),
      view.drawnX,
      view.drawnY!,
      view.drawnZ,
      -pilgrim.heading,
    );
  }

  models.endFrame();
}

function drawnPoseOf(id: number): MoverPose | null {
  const view = views.get(id);
  if (view === undefined) return null;
  if (view.culled) {
    view.culled = false;
    const pilgrim = lastSampled.get(id);
    if (pilgrim === undefined || activeCtx === null) return null;
    if (!updatePilgrimPose(activeCtx, pilgrim, view, serverGroundSampler(activeCtx), lastFrameDt)) {
      return null;
    }
  }
  if (!view.drawn || view.drawnY === null) return null;
  return {
    x: view.drawnX,
    y: view.drawnY,
    z: view.drawnZ,
    bodyBottomY: view.drawnY,
    bodyHeight: PILGRIM_HEIGHT,
  };
}

const PILGRIM_HERD_DRAW_OBJECTS = 6;

export const clientPlugin: TerraceClientPlugin = {
  name: PILGRIMS_PLUGIN_NAME,

  drawBudget: PILGRIM_HERD_DRAW_OBJECTS,

  attach(ctx: ClientPluginCtx): void {
    activeCtx = ctx;
    models = createPilgrimModels();
    if (models.objects.length !== PILGRIM_HERD_DRAW_OBJECTS) {
      throw new Error(
        `pilgrims: draw budget is ${String(PILGRIM_HERD_DRAW_OBJECTS)} objects but the ` +
          `model pool baked ${String(models.objects.length)} — update the herd surface ` +
          'table in client/index.ts.',
      );
    }

    container = new Group();
    container.name = 'pilgrims:walkers';
    container.matrixAutoUpdate = false;
    for (const object of models.objects) container.add(object);
    ctx.layer.add(container);
    unmarkPickable = ctx.markPickable(container);
    unpublishMovers = ctx.publishMovers(drawnPoseOf);

    unsubscribeMessages = ctx.onMessage(PILGRIMS_ENTITIES_MESSAGE, (payload) => {
      const pilgrims = parseEntitiesPayload(payload);
      if (pilgrims === null) return;
      interpolator.receive(pilgrims);
    });

    unsubscribeFrames = ctx.onFrame((dt) => renderFrame(ctx, dt));
    unsubscribeReset = ctx.onWorldReset(forgetViews);
  },

  dispose(): void {
    unsubscribeMessages?.();
    unsubscribeFrames?.();
    unsubscribeReset?.();
    unsubscribeMessages = null;
    unsubscribeFrames = null;
    unsubscribeReset = null;
    unmarkPickable?.();
    unmarkPickable = null;
    unpublishMovers?.();
    unpublishMovers = null;

    forgetViews();

    container?.clear();
    container = null;

    models?.dispose();
    models = null;
    activeCtx = null;
    lastFrameDt = 0;
    animationSeconds = 0;
  },
};
