import { Audio, AudioListener, Group, Object3D, Quaternion, Vector3 } from 'three';
import { createEffect, createRoot } from 'solid-js';
import {
  AUDIO_BUS_NAMES,
  effectiveBusGain,
  effectiveMasterGain,
  type AudioBusName,
} from '../state/audioPrefs.ts';
import type { Viewport } from '../render/scene.ts';

export type AnyAudio = Audio<AudioNode>;

export const SILENT_GAIN = 0;

export const UNITY_GAIN = 1;

export const MASTER_RAMP_SECONDS = 0.05;

// Caps spatial AudioParam smoothing after pauses or resume so stale gaps never cause multi-second ramps.
export const MAX_AUDIO_RAMP_SECONDS = 0.05;
export const MATRIX_ELEMENTS = 16;

const listenerPos = new Vector3();
const listenerQuat = new Quaternion();
const listenerScale = new Vector3();
const listenerForward = new Vector3();
const listenerUp = new Vector3();

export function sameMatrixElements(a: Float32Array, b: readonly number[]): boolean {
  for (let i = 0; i < MATRIX_ELEMENTS; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function scheduleBoundedAudioParam(
  param: AudioParam,
  value: number,
  now: number,
  endTime: number,
  snap: boolean,
  cancelAt: boolean,
): void {
  if (cancelAt) param.cancelScheduledValues(now);
  if (snap || endTime <= now) param.setValueAtTime(value, now);
  else param.linearRampToValueAtTime(value, endTime);
}

/**
 * Guards Three's AudioListener against unbounded AudioParam timeline growth when the
 * AudioContext is suspended and skips redundant WebIDL calls when the camera is still.
 */
export class BoundedAudioListener extends AudioListener {
  override timeDelta = 0;
  private lastElements: Float32Array | null = null;
  private lastPushWallMs = 0;
  private lastContextTime = -1;
  private needsSync = true;

  override updateMatrixWorld(force?: boolean): void {
    Object3D.prototype.updateMatrixWorld.call(this, force);
    if (this.context.state !== 'running') {
      this.needsSync = true;
      return;
    }
    const elements = this.matrixWorld.elements;
    if (!this.needsSync && this.lastElements !== null && sameMatrixElements(this.lastElements, elements)) {
      return;
    }
    const nowMs = performance.now();
    const rawDelta = this.lastPushWallMs === 0 ? 0 : (nowMs - this.lastPushWallMs) / 1000;
    const rampSeconds = this.needsSync ? 0 : Math.min(Math.max(0, rawDelta), MAX_AUDIO_RAMP_SECONDS);
    this.timeDelta = rampSeconds;
    this.lastPushWallMs = nowMs;

    this.matrixWorld.decompose(listenerPos, listenerQuat, listenerScale);
    listenerForward.set(0, 0, -1).applyQuaternion(listenerQuat);
    listenerUp.set(0, 1, 0).applyQuaternion(listenerQuat);

    const listener = this.context.listener;
    if (listener.positionX !== undefined) {
      const now = this.context.currentTime;
      const endTime = now + rampSeconds;
      const snap = this.needsSync;
      const cancelAt = now === this.lastContextTime;
      scheduleBoundedAudioParam(listener.positionX, listenerPos.x, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.positionY, listenerPos.y, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.positionZ, listenerPos.z, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.forwardX, listenerForward.x, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.forwardY, listenerForward.y, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.forwardZ, listenerForward.z, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.upX, listenerUp.x, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.upY, listenerUp.y, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(listener.upZ, listenerUp.z, now, endTime, snap, cancelAt);
      this.lastContextTime = now;
    } else {
      listener.setPosition(listenerPos.x, listenerPos.y, listenerPos.z);
      listener.setOrientation(
        listenerForward.x,
        listenerForward.y,
        listenerForward.z,
        listenerUp.x,
        listenerUp.y,
        listenerUp.z,
      );
    }

    this.needsSync = false;
    this.lastElements ??= new Float32Array(MATRIX_ELEMENTS);
    this.lastElements.set(elements);
  }
}

const LIMITER_THRESHOLD_DB = -2;

const LIMITER_KNEE_DB = 0;

const LIMITER_RATIO = 20;

const LIMITER_ATTACK_SECONDS = 0.003;

const LIMITER_RELEASE_SECONDS = 0.25;

const POSITIONAL_VOICE_GROUP_NAME = 'core:audio-voices';

export interface AudioGraph {
  readonly context: AudioContext;
  readonly listener: AudioListener;
  readonly master: GainNode;
  readonly limiter: DynamicsCompressorNode;
  readonly buses: Readonly<Record<AudioBusName, GainNode>>;
  readonly positionalRoot: Group;
}

export function buildAudioGraph(viewport: Viewport): AudioGraph | null {
  let listener: AudioListener;
  try {
    listener = new BoundedAudioListener();
  } catch (error) {
    console.warn('[terrace] audio unavailable; the world will be silent', error);
    return null;
  }
  const context = listener.context;

  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = LIMITER_THRESHOLD_DB;
  limiter.knee.value = LIMITER_KNEE_DB;
  limiter.ratio.value = LIMITER_RATIO;
  limiter.attack.value = LIMITER_ATTACK_SECONDS;
  limiter.release.value = LIMITER_RELEASE_SECONDS;
  limiter.connect(context.destination);

  const master = context.createGain();
  master.gain.value = effectiveMasterGain();
  master.connect(limiter);

  const buses = {} as Record<AudioBusName, GainNode>;
  for (const name of AUDIO_BUS_NAMES) {
    const bus = context.createGain();
    bus.gain.value = effectiveBusGain(name);
    bus.connect(master);
    buses[name] = bus;
  }

  viewport.camera.add(listener);

  const positionalRoot = new Group();
  positionalRoot.name = POSITIONAL_VOICE_GROUP_NAME;
  positionalRoot.matrixAutoUpdate = false;
  viewport.scene.add(positionalRoot);

  return { context, listener, master, limiter, buses, positionalRoot };
}

export function disposeAudioGraph(graph: AudioGraph): void {
  graph.positionalRoot.removeFromParent();
  graph.listener.removeFromParent();
  graph.master.disconnect();
  graph.limiter.disconnect();
  void graph.context.close().catch(() => {
  });
}

export function followAudioPrefs(graph: AudioGraph): () => void {
  return createRoot((disposeRoot) => {
    createEffect(() => {
      rampGain(graph.master.gain, effectiveMasterGain(), MASTER_RAMP_SECONDS, graph.context);
    });
    for (const name of AUDIO_BUS_NAMES) {
      createEffect(() => {
        rampGain(graph.buses[name].gain, effectiveBusGain(name), MASTER_RAMP_SECONDS, graph.context);
      });
    }
    return disposeRoot;
  });
}

export function rampGain(
  param: AudioParam,
  target: number,
  seconds: number,
  context: AudioContext,
): void {
  const now = context.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(target, now + seconds);
}

export function routeToBus(voice: AnyAudio, bus: AudioBusName, graph: AudioGraph): void {
  voice.gain.disconnect();
  voice.gain.connect(graph.buses[bus]);
}

export function clampGain(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(UNITY_GAIN, Math.max(SILENT_GAIN, value));
}
