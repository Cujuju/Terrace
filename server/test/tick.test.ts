import { afterEach, describe, expect, it, vi } from 'vitest';
import { startTickLoop } from '../src/tick.ts';

const TICK_HZ = 50;
const PERIOD_MS = 1000 / TICK_HZ;
const TICKS_SAMPLED = 3;
// Work done inside one tick, to show the headroom shrinks by what the tick spent.
const BUSY_MS = 5;

describe('TickLoop.msUntilNextTick', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports at most one period before the first tick', () => {
    vi.useFakeTimers();
    const loop = startTickLoop(TICK_HZ, () => {});
    try {
      const left = loop.msUntilNextTick();
      expect(left).toBeGreaterThan(0);
      expect(left).toBeLessThanOrEqual(PERIOD_MS);
    } finally {
      loop.stop();
    }
  });

  it('reports the current period headroom inside a tick, net of the tick work', () => {
    vi.useFakeTimers();
    const samples: { before: number; after: number }[] = [];
    const loop = startTickLoop(TICK_HZ, () => {
      const before = loop.msUntilNextTick();
      vi.advanceTimersByTime(BUSY_MS);
      samples.push({ before, after: loop.msUntilNextTick() });
    });
    try {
      for (let i = 0; i < TICKS_SAMPLED; i++) {
        vi.advanceTimersToNextTimer();
      }
    } finally {
      loop.stop();
    }
    expect(samples).toHaveLength(TICKS_SAMPLED);
    for (const { before, after } of samples) {
      expect(before).toBeGreaterThanOrEqual(0);
      expect(before).toBeLessThanOrEqual(PERIOD_MS);
      expect(after).toBeLessThanOrEqual(Math.max(0, before - BUSY_MS));
    }
  });
});
