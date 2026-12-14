import { logError } from './log.ts';

const MILLISECONDS_PER_SECOND = 1000;
// Least gap requested between wakes, in periods; bounds catch-up bursts after a late wake.
const MIN_WAKE_GAP_PERIODS = 0.5;

export interface TickLoop {
  readonly dt: number;
  /** Time left before the next scheduled tick; inside a tick, the current period's headroom. */
  msUntilNextTick(): number;
  stop(): void;
}

// Absolute monotonic deadlines; Node's repeating timer re-arms from each callback's start, accumulating oversleep.
export function startTickLoop(hz: number, onTick: (dt: number) => void): TickLoop {
  if (!Number.isFinite(hz) || hz <= 0) {
    throw new RangeError(`tick rate must be a positive number, got ${hz}`);
  }

  const dt = 1 / hz;
  const periodMs = MILLISECONDS_PER_SECOND / hz;
  const minWakeGapMs = periodMs * MIN_WAKE_GAP_PERIODS;
  let deadline = performance.now() + periodMs;
  let timer = setTimeout(wake, Math.ceil(periodMs));

  function wake(): void {
    const start = performance.now();
    // A whole missed period is dropped; lesser lateness keeps the fractional schedule.
    deadline = start - deadline >= periodMs ? start + periodMs : deadline + periodMs;
    // Arm before onTick: its work counts against the period, and stop() inside it clears this timer.
    timer = setTimeout(wake, Math.ceil(Math.max(minWakeGapMs, deadline - start)));
    try {
      onTick(dt);
    } catch (error) {
      logError('tick failed', error);
    }
  }

  return {
    dt,
    msUntilNextTick(): number {
      return Math.max(0, deadline - performance.now());
    },
    stop(): void {
      clearTimeout(timer);
    },
  };
}
