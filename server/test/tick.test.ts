import { describe, expect, it } from 'vitest';
import { startTickLoop } from '../src/tick.ts';

const TICK_HZ = 50;
const PERIOD_MS = 1000 / TICK_HZ;
const TICKS_SAMPLED = 3;
// Work done inside one tick, to show the headroom shrinks by what the tick spent.
const BUSY_MS = 5;

function busyWait(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) { /* spin */ }
}

describe('TickLoop.msUntilNextTick', () => {
  it('reports at most one period before the first tick', () => {
    const loop = startTickLoop(TICK_HZ, () => {});
    try {
      const left = loop.msUntilNextTick();
      expect(left).toBeGreaterThan(0);
      expect(left).toBeLessThanOrEqual(PERIOD_MS);
    } finally {
      loop.stop();
    }
  });

  it('reports the current period headroom inside a tick, net of the tick work', async () => {
    const samples: { before: number; after: number }[] = [];
    await new Promise<void>((resolve) => {
      const loop = startTickLoop(TICK_HZ, () => {
        const before = loop.msUntilNextTick();
        busyWait(BUSY_MS);
        samples.push({ before, after: loop.msUntilNextTick() });
        if (samples.length < TICKS_SAMPLED) return;
        loop.stop();
        resolve();
      });
    });
    for (const { before, after } of samples) {
      expect(before).toBeGreaterThanOrEqual(0);
      expect(before).toBeLessThanOrEqual(PERIOD_MS);
      expect(after).toBeLessThanOrEqual(Math.max(0, before - BUSY_MS));
    }
  });
});
