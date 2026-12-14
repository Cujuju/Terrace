import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Renderer } from 'three/webgpu';
import {
  flushFrameStats,
  frameStatsSample,
  recordFrame,
  recordPluginFrame,
  resetFrameStats,
  setGpuSampleSource,
  type FrameStatsSample,
} from '../src/render/frameStats.ts';
import { createFramePacer } from '../src/render/frameRate.ts';
import { createGpuTimer, RESOLVE_EVERY_FRAMES, type GpuTimer } from '../src/render/gpuTimer.ts';

/** More resolves than the old eight-sample cap. */
const RESOLVES_PAST_OLD_CAP = 12;
const GPU_MS = 3;

/** Mimics three's timestamp pool: a fresh resolve replaces the frame list, a stale answer repeats lastValue. */
function fakePool() {
  let lastValue = 0;
  let frames: number[] = [];
  let nextFrame = 1;
  let answer: () => Promise<number | undefined> = () => Promise.resolve(lastValue);
  const renderer = {
    hasFeature: () => true,
    resolveTimestampsAsync: () => answer(),
    backend: { getTimestampFrames: (type: string) => (type === 'render' ? frames : []) },
  } as unknown as Renderer;
  return {
    renderer,
    fresh(ms: number): void {
      answer = () => {
        lastValue = ms;
        frames = [nextFrame++];
        return Promise.resolve(ms);
      };
    },
    stale(): void {
      answer = () => Promise.resolve(lastValue);
    },
    deferFresh(ms: number): () => void {
      let finish = (): void => {};
      answer = () =>
        new Promise((resolve) => {
          finish = () => {
            lastValue = ms;
            frames = [nextFrame++];
            resolve(ms);
          };
        });
      return () => finish();
    },
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function resolveOnce(timer: GpuTimer): Promise<void> {
  for (let i = 0; i < RESOLVE_EVERY_FRAMES; i++) timer.mark();
  await settle();
}

describe('gpu timer', () => {
  it('keeps every fresh resolve until drain, past eight', async () => {
    const pool = fakePool();
    const timer = createGpuTimer(pool.renderer);
    for (let i = 0; i < RESOLVES_PAST_OLD_CAP; i++) {
      pool.fresh(GPU_MS + i);
      await resolveOnce(timer);
    }
    expect(timer.drain()).toHaveLength(RESOLVES_PAST_OLD_CAP);
    expect(timer.drain()).toEqual([]);
  });

  it('drops stale repeats by frame id, not by duration', async () => {
    const pool = fakePool();
    const timer = createGpuTimer(pool.renderer);
    pool.fresh(GPU_MS);
    await resolveOnce(timer);
    pool.stale();
    await resolveOnce(timer);
    pool.fresh(GPU_MS);
    await resolveOnce(timer);
    expect(timer.drain()).toEqual([GPU_MS, GPU_MS]);
  });

  it('rejects zero and negative durations', async () => {
    const pool = fakePool();
    const timer = createGpuTimer(pool.renderer);
    pool.stale();
    await resolveOnce(timer);
    pool.fresh(-GPU_MS);
    await resolveOnce(timer);
    expect(timer.drain()).toEqual([]);
  });

  it('drops a resolve in flight across reset, and its later stale repeat', async () => {
    const pool = fakePool();
    const timer = createGpuTimer(pool.renderer);
    const finish = pool.deferFresh(GPU_MS);
    for (let i = 0; i < RESOLVE_EVERY_FRAMES; i++) timer.mark();
    timer.reset();
    finish();
    await settle();
    pool.stale();
    await resolveOnce(timer);
    expect(timer.drain()).toEqual([]);
  });

  it('accepts valid durations when the backend exposes no frame list', async () => {
    const renderer = {
      hasFeature: () => true,
      resolveTimestampsAsync: () => Promise.resolve(GPU_MS),
      backend: {},
    } as unknown as Renderer;
    const timer = createGpuTimer(renderer);
    await resolveOnce(timer);
    expect(timer.drain()).toEqual([GPU_MS]);
  });
});

describe('frame stats windows', () => {
  const gpu = { drain: vi.fn((): number[] => []), reset: vi.fn() };

  function closed(): FrameStatsSample {
    flushFrameStats();
    const sample = frameStatsSample();
    if (sample === null) throw new Error('no sample');
    return sample;
  }

  beforeEach(() => {
    setGpuSampleSource(gpu);
    resetFrameStats();
    gpu.drain.mockReset().mockReturnValue([]);
    gpu.reset.mockReset();
  });

  it('separates the 120 fps interval floor from the 140 fps work budget, starting at zero', () => {
    recordFrame(0, 0, 7.5); // work over 140 budget; no interval
    recordFrame(8, 8, 15); // interval under 120 floor
    recordFrame(17, 17, 24); // interval over floor
    const sample = closed();
    expect(sample.frames).toBe(3);
    expect(sample.intervals).toBe(2);
    expect(sample.workOverBudgetFrames).toBe(1);
    expect(sample.intervalOverFloorFrames).toBe(1);
    expect(sample.intervalMsP50).toBe(8);
    expect(sample.intervalMsMax).toBe(9);
  });

  it('counts the interval that spans a window close', () => {
    recordFrame(0, 0, 1);
    closed();
    recordFrame(20, 20, 21);
    const sample = closed();
    expect(sample.frames).toBe(1);
    expect(sample.intervals).toBe(1);
    expect(sample.intervalOverFloorFrames).toBe(1);
  });

  it('restarts interval counting and drops gpu samples on reset', () => {
    recordFrame(0, 0, 1);
    recordFrame(20, 20, 21);
    resetFrameStats();
    expect(gpu.reset).toHaveBeenCalledTimes(1);
    recordFrame(100, 100, 101);
    recordFrame(108, 108, 109);
    const sample = closed();
    expect(sample.intervals).toBe(1);
    expect(sample.intervalOverFloorFrames).toBe(0);
  });

  it('summarises gpu samples and plugin runs per window', () => {
    gpu.drain.mockReturnValueOnce([3, 1, 2]);
    recordFrame(0, 0, 1);
    recordPluginFrame('alpha', 1);
    recordFrame(8, 8, 9);
    recordPluginFrame('alpha', 1);
    recordFrame(16, 16, 17);
    const sample = closed();
    expect(sample.gpuSamples).toBe(3);
    expect(sample.gpuMsP50).toBe(2);
    expect(sample.gpuMsP95).toBe(3);
    expect(sample.plugins.find((p) => p.name === 'alpha')?.runs).toBe(2);
    recordFrame(24, 24, 25);
    expect(closed().gpuMsP50).toBeNull();
  });
});

describe('frame pacer', () => {
  it('waits a full interval after target enable and after a late wakeup instead of bursting two frames', () => {
    const pacer = createFramePacer();
    const tickMs = 1000 / 120;
    pacer.setTarget(60);

    expect(pacer.shouldRender(10_000)).toBe(true);
    expect(pacer.shouldRender(10_000 + tickMs)).toBe(false);
    expect(pacer.shouldRender(10_000 + tickMs * 2)).toBe(true);

    // Late wakeup (50 ms hitch): render immediately, then wait one full 60 Hz interval.
    const afterHitch = 10_000 + tickMs * 2 + 50;
    expect(pacer.shouldRender(afterHitch)).toBe(true);
    expect(pacer.shouldRender(afterHitch + tickMs)).toBe(false);
    expect(pacer.shouldRender(afterHitch + tickMs * 2)).toBe(true);
  });

  it('preserves phase-locked fractional cadence (144 fps on a 240 Hz display)', () => {
    const pacer = createFramePacer();
    pacer.setTarget(144);
    const tickMs = 1000 / 240;
    let rendered = 0;
    for (let i = 0; i < 240; i++) {
      if (pacer.shouldRender(10_000 + i * tickMs)) rendered++;
    }
    expect(rendered).toBe(144);
  });

  it('renders every tick when target meets or exceeds display refresh, or is uncapped', () => {
    const pacer = createFramePacer();
    const tickMs = 1000 / 120;
    pacer.setTarget(144);
    let rendered = 0;
    for (let i = 0; i < 120; i++) {
      if (pacer.shouldRender(10_000 + i * tickMs)) rendered++;
    }
    expect(rendered).toBe(120);

    pacer.setTarget(null);
    expect(pacer.shouldRender(12_000)).toBe(true);
    expect(pacer.shouldRender(12_001)).toBe(true);
  });
});
