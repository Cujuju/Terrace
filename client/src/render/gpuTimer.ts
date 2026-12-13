import type { Renderer } from 'three/webgpu';
import { FRAME_STATS_CAPACITY } from '../config.ts';

/** Frames per resolve. The pool drains on a cadence; three reports the
 * batch's last frame, so that frame is the sample. */
export const RESOLVE_EVERY_FRAMES = 16;

/** At most one resolve starts per batch, so a stats window holding the frame ring's
 * capacity yields this many completions; beyond it the oldest drop, as frames do. */
const MAX_BUFFERED_SAMPLES = Math.ceil(FRAME_STATS_CAPACITY / RESOLVE_EVERY_FRAMES);

export const TIMESTAMP_QUERY_FEATURE = 'timestamp-query';

export interface GpuTimer {
  readonly supported: boolean;
  mark(): void;
  drain(): number[];
  /** Drops buffered samples and any resolve already in flight. */
  reset(): void;
}

const UNSUPPORTED: GpuTimer = {
  supported: false,
  mark: () => {},
  drain: () => [],
  reset: () => {},
};

// three returns its zero initial value before any resolve; a reversed timestamp pair
// subtracts to a negative BigInt. Neither is a GPU duration.
function isValidDuration(ms: number | undefined): ms is number {
  return ms !== undefined && Number.isFinite(ms) && ms > 0;
}

// The backend keeps the last resolved frame ids (three 0.186, untyped); null when absent.
function lastResolvedFrameReader(renderer: Renderer): (() => number | undefined) | null {
  const backend: object = renderer.backend;
  if (!('getTimestampFrames' in backend) || typeof backend.getTimestampFrames !== 'function') return null;
  const getFrames = backend.getTimestampFrames as (type: string) => unknown;
  return () => {
    const frames = getFrames.call(backend, 'render');
    const last: unknown = Array.isArray(frames) ? frames[frames.length - 1] : undefined;
    return typeof last === 'number' ? last : undefined;
  };
}

// Drains the per-frame pool on a cadence. A concurrent resolver (perf probe) shares the
// pending resolve. Fresh completions accumulate until drain: one sample per resolve, not per frame.
export function createGpuTimer(renderer: Renderer): GpuTimer {
  if (!renderer.hasFeature(TIMESTAMP_QUERY_FEATURE)) return UNSUPPORTED;

  const readLastFrame = lastResolvedFrameReader(renderer);
  let resolved: number[] = [];
  let inFlight = false;
  let framesSinceResolve = 0;
  let generation = 0;
  let lastSeenFrame: number | undefined;

  // three answers lastValue without resolving when busy, empty or failed; the frame list
  // is then unchanged, so a repeated last frame id marks a stale answer.
  function isFresh(ms: number | undefined): ms is number {
    if (!isValidDuration(ms)) return false;
    if (readLastFrame === null) return true;
    const frame = readLastFrame();
    if (frame === undefined || frame === lastSeenFrame) return false;
    lastSeenFrame = frame;
    return true;
  }

  return {
    supported: true,
    mark(): void {
      framesSinceResolve++;
      if (inFlight || framesSinceResolve < RESOLVE_EVERY_FRAMES) return;
      inFlight = true;
      framesSinceResolve = 0;
      const startedGeneration = generation;
      void renderer.resolveTimestampsAsync('render').then(
        (ms) => {
          inFlight = false;
          // Checked even after reset so its frame id is seen and cannot repeat later.
          if (!isFresh(ms) || startedGeneration !== generation) return;
          resolved.push(ms);
          if (resolved.length > MAX_BUFFERED_SAMPLES) resolved.shift();
        },
        () => {
          inFlight = false;
        },
      );
    },
    drain(): number[] {
      const out = resolved;
      resolved = [];
      return out;
    },
    reset(): void {
      generation++;
      resolved = [];
      framesSinceResolve = 0;
    },
  };
}
