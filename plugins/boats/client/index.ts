import { Group, Vector3 } from 'three';
import { NO_SAMPLE } from '../../../client/src/plugins/kit/viewReconcile.ts';
import { serverWorldPosition } from '../../../client/src/plugins/kit/groundFollow.ts';
import type {
  ClientPluginCtx,
  MoverPose,
  TerraceClientPlugin,
} from '../../../client/src/plugins/types.ts';
import { SEA_SURFACE_WORLD_Y } from '../../../client/src/worldScale.ts';
import {
  BOATS_PAYLOAD_CAP,
  BOATS_PLUGIN_NAME,
  BOATS_STATE_MESSAGE,
  BOATS_WAYPOINTS_MESSAGE,
  parseBoatsPayload,
} from '../protocol.ts';
import { BoatInterpolator } from './interpolation.ts';
import {
  WAYPOINTS_DEBUG_DRAW_OBJECTS,
  createWaypointsOverlay,
  type WaypointsOverlay,
} from './waypointsOverlay.ts';
import warBoatUrl from './assets/war-boat.glb?url';
import {
  BOAT_SHAPE,
  FLEET_SAIL_DRAW_OBJECTS,
  createBoatModels,
  disposeBoatKit,
  preloadBoatModels,
  installBoatForMount,
  type BoatModel,
  type BoatModels,
} from './models.ts';
import { attachBoatSound } from './sound.ts';

const MAX_ANIMATION_STEP_SECONDS = 0.1;

const PHASE_PER_ID = 0.618;

/** URL flag enabling the fleet-chain debug overlay (`?waypoints`). */
const WAYPOINTS_DEBUG_QUERY_FLAG = 'waypoints';

interface BoatView {
  readonly model: BoatModel;
  readonly phase: number;
  readonly drawnAt: Vector3;
}

const interpolator = new BoatInterpolator();
const views = new Map<number, BoatView>();

let models: BoatModels | null = null;
let container: Group | null = null;

let unmarkPickable: (() => void) | null = null;
let unpublishMovers: (() => void) | null = null;
let unsubscribeMessages: (() => void) | null = null;
let unsubscribeWaypoints: (() => void) | null = null;
let unsubscribeBoatMirror: (() => void) | null = null;
let waypointsOverlay: WaypointsOverlay | null = null;
let unsubscribeFrames: (() => void) | null = null;
let unsubscribeReset: (() => void) | null = null;
let animationSeconds = 0;

function reconcileViews(sampled: ReadonlyMap<number, unknown>): void {
  if (models === null || container === null) return;

  for (const [id, view] of views) {
    if (sampled.has(id)) continue;
    view.model.dispose();
    views.delete(id);
  }

  for (const id of sampled.keys()) {
    if (views.has(id)) continue;
    views.set(id, { model: models.create(), phase: (id * PHASE_PER_ID) % 1, drawnAt: new Vector3() });
  }
}

function forgetViews(): void {
  reconcileViews(NO_SAMPLE);
  interpolator.clear();
}

function renderFrame(dt: number): void {
  const step = Math.min(dt, MAX_ANIMATION_STEP_SECONDS);
  animationSeconds += step;
  interpolator.advance(dt);

  const sampled = interpolator.sample();
  reconcileViews(sampled);

  models?.beginFrame();

  for (const [id, boat] of sampled) {
    const view = views.get(id);
    if (view === undefined) continue;

    view.drawnAt.set(
      serverWorldPosition(boat.x),
      SEA_SURFACE_WORLD_Y + BOAT_SHAPE.waterlineLift,
      serverWorldPosition(boat.y),
    );
    view.model.draw(
      view.drawnAt.x,
      view.drawnAt.y,
      view.drawnAt.z,
      -boat.heading,
      animationSeconds,
      view.phase,
      step,
      boat.fighting,
    );
  }

  models?.commitFrame();

  if (waypointsOverlay !== null) waypointsOverlay.updateMarkers(sampled);
}

function drawnPoseOf(id: number): MoverPose | null {
  const view = views.get(id);
  if (view === undefined) return null;
  const at = view.drawnAt;
  return {
    x: at.x,
    y: at.y,
    z: at.z,
    bodyBottomY: at.y + BOAT_SHAPE.fireColumn.bottomY,
    bodyHeight: BOAT_SHAPE.fireColumn.height,
  };
}

export const clientPlugin: TerraceClientPlugin = {
  name: BOATS_PLUGIN_NAME,

  get drawBudget(): number {
    return (
      BOAT_SHAPE.drawObjects +
      FLEET_SAIL_DRAW_OBJECTS +
      (waypointsOverlay === null ? 0 : WAYPOINTS_DEBUG_DRAW_OBJECTS)
    );
  },

  preload(ctx: ClientPluginCtx): Promise<void> {
    return preloadBoatModels(ctx, warBoatUrl);
  },

  attach(ctx: ClientPluginCtx): void {
    if (ctx.signal.aborted) return;
    installBoatForMount(ctx.signal);
    models = createBoatModels();

    container = new Group();
    container.name = 'boats:afloat';
    for (const object of models.objects) container.add(object);
    ctx.layer.add(container);
    unmarkPickable = ctx.markPickable(container);
    unpublishMovers = ctx.publishMovers(drawnPoseOf);

    unsubscribeMessages = ctx.onMessage(BOATS_STATE_MESSAGE, (payload) => {
      const boats = parseBoatsPayload(payload);
      if (boats === null) return;
      interpolator.receive(boats);
    });

    if (new URLSearchParams(window.location.search).has(WAYPOINTS_DEBUG_QUERY_FLAG)) {
      waypointsOverlay = createWaypointsOverlay(container);
      const overlay = waypointsOverlay;
      unsubscribeWaypoints = ctx.onMessage(BOATS_WAYPOINTS_MESSAGE, (payload) => {
        overlay.receive(payload);
      });
      unsubscribeBoatMirror = ctx.onMessage(BOATS_STATE_MESSAGE, (payload) => {
        overlay.receiveBoats(payload);
      });
    }

    unsubscribeFrames = ctx.onFrame(renderFrame);
    unsubscribeReset = ctx.onWorldReset(forgetViews);
  },

  attachSound(ctx: ClientPluginCtx): void {
    attachBoatSound(ctx, () => interpolator.sample());
  },

  dispose(): void {
    unsubscribeMessages?.();
    unsubscribeFrames?.();
    unsubscribeReset?.();
    unsubscribeMessages = null;
    unsubscribeFrames = null;
    unsubscribeReset = null;
    unsubscribeWaypoints?.();
    unsubscribeWaypoints = null;
    unsubscribeBoatMirror?.();
    unsubscribeBoatMirror = null;
    waypointsOverlay?.dispose();
    waypointsOverlay = null;
    unmarkPickable?.();
    unmarkPickable = null;
    unpublishMovers?.();
    unpublishMovers = null;

    forgetViews();

    container?.clear();
    container = null;

    models?.dispose();
    models = null;
    disposeBoatKit();
    animationSeconds = 0;
  },
};
