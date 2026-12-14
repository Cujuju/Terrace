import { FPS_SAMPLE_INTERVAL_MS } from '../config.ts';
import { setFrameRate } from '../state/hudState.ts';

const MS_PER_S = 1000;

export interface FramePacer {
  setTarget(fps: number | null): void;
  shouldRender(nowMs: number): boolean;
}

export function createFramePacer(): FramePacer {
  let frameIntervalMs: number | null = null;
  let nextDueMs = 0;
  let lastTickMs = 0;
  return {
    setTarget(fps: number | null): void {
      frameIntervalMs = fps === null || !(fps > 0) ? null : MS_PER_S / fps;
      nextDueMs = 0;
    },
    shouldRender(nowMs: number): boolean {
      const tickGapMs = lastTickMs === 0 ? 0 : nowMs - lastTickMs;
      lastTickMs = nowMs;
      if (frameIntervalMs === null) return true;
      if (nowMs + tickGapMs / 2 < nextDueMs) return false;
      const next = nextDueMs + frameIntervalMs;
      // Reset phase one full interval ahead after a late wakeup or target change, avoiding a burst.
      nextDueMs = next <= nowMs ? nowMs + frameIntervalMs : next;
      return true;
    },
  };
}

export function startFrameRateMeter(
  onFrame: (handler: (dt: number) => void) => () => void,
  now: () => number = () => performance.now(),
): () => void {
  let windowStartMs = now();
  let framesThisWindow = 0;
  return onFrame(() => {
    framesThisWindow++;
    const elapsedMs = now() - windowStartMs;
    if (elapsedMs < FPS_SAMPLE_INTERVAL_MS) return;
    setFrameRate(Math.round((framesThisWindow * 1000) / elapsedMs));
    framesThisWindow = 0;
    windowStartMs = now();
  });
}
