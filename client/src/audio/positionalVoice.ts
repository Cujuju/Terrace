import { Object3D, PositionalAudio, Quaternion, Vector3 } from 'three';
import { CAMERA_MAX_DISTANCE, CAMERA_MIN_DISTANCE } from '../config.ts';
import type { WorldPosition } from '../plugins/types.ts';
import {
  MATRIX_ELEMENTS,
  MAX_AUDIO_RAMP_SECONDS,
  sameMatrixElements,
  scheduleBoundedAudioParam,
  type AudioGraph,
} from './audioGraph.ts';

/** Carry of an ordinary sound: full level at the closest the camera gets. */
export const DEFAULT_CARRY_WORLD_UNITS = CAMERA_MIN_DISTANCE;

const MAX_DISTANCE_WORLD_UNITS = CAMERA_MAX_DISTANCE;

const ROLLOFF_FACTOR = 1;

const PANNING_MODEL: PanningModelType = 'equalpower';

const MILLISECONDS_PER_SECOND = 1000;

const pannerPos = new Vector3();
const pannerQuat = new Quaternion();
const pannerScale = new Vector3();
const pannerOrientation = new Vector3();

export class BoundedPositionalAudio extends PositionalAudio {
  private lastElements: Float32Array | null = null;
  private lastPushWallMs = 0;
  private lastContextTime = -1;
  private needsSync = true;

  override updateMatrixWorld(force?: boolean): void {
    Object3D.prototype.updateMatrixWorld.call(this, force);
    if ((this.hasPlaybackControl && !this.isPlaying) || this.context.state !== 'running') {
      this.needsSync = true;
      return;
    }
    const elements = this.matrixWorld.elements;
    if (!this.needsSync && this.lastElements !== null && sameMatrixElements(this.lastElements, elements)) {
      return;
    }
    const nowMs = performance.now();
    const rawDelta =
      this.lastPushWallMs === 0 ? 0 : (nowMs - this.lastPushWallMs) / MILLISECONDS_PER_SECOND;
    const rampSeconds = this.needsSync ? 0 : Math.min(Math.max(0, rawDelta), MAX_AUDIO_RAMP_SECONDS);
    this.lastPushWallMs = nowMs;

    this.matrixWorld.decompose(pannerPos, pannerQuat, pannerScale);
    pannerOrientation.set(0, 0, 1).applyQuaternion(pannerQuat);

    const panner = this.panner;
    if (panner.positionX !== undefined) {
      const now = this.context.currentTime;
      const endTime = now + rampSeconds;
      const snap = this.needsSync;
      const cancelAt = now === this.lastContextTime;
      scheduleBoundedAudioParam(panner.positionX, pannerPos.x, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(panner.positionY, pannerPos.y, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(panner.positionZ, pannerPos.z, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(panner.orientationX, pannerOrientation.x, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(panner.orientationY, pannerOrientation.y, now, endTime, snap, cancelAt);
      scheduleBoundedAudioParam(panner.orientationZ, pannerOrientation.z, now, endTime, snap, cancelAt);
      this.lastContextTime = now;
    } else {
      panner.setPosition(pannerPos.x, pannerPos.y, pannerPos.z);
      panner.setOrientation(pannerOrientation.x, pannerOrientation.y, pannerOrientation.z);
    }

    this.needsSync = false;
    this.lastElements ??= new Float32Array(MATRIX_ELEMENTS);
    this.lastElements.set(elements);
  }
}

export function carryOf(requested: number | undefined): number {
  return requested !== undefined && Number.isFinite(requested) && requested > 0
    ? requested
    : DEFAULT_CARRY_WORLD_UNITS;
}

export function createPositionalVoice(
  graph: AudioGraph,
  at: WorldPosition,
  carry: number | undefined,
): BoundedPositionalAudio {
  const voice = new BoundedPositionalAudio(graph.listener);
  voice.panner.panningModel = PANNING_MODEL;
  voice.setDistanceModel('inverse');
  voice.setRefDistance(carryOf(carry));
  voice.setMaxDistance(MAX_DISTANCE_WORLD_UNITS);
  voice.setRolloffFactor(ROLLOFF_FACTOR);
  voice.position.set(at.x, at.y, at.z);
  graph.positionalRoot.add(voice);
  return voice;
}
