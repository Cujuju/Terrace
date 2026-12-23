import type { ClientPluginCtx, LoopOptions, LoopSource } from '../types.ts';

export interface LoopEmitter {
  /** Starts a new list of places; whatever is not added again falls silent at `end`. */
  begin(): void;
  add(id: number, x: number, y: number, z: number, gain: number, playbackRate?: number): void;
  end(): void;
}

type MutableSource = { -readonly [K in keyof LoopSource]: LoopSource[K] };

export function createLoopEmitter(
  ctx: ClientPluginCtx,
  url: string,
  options?: LoopOptions,
): LoopEmitter {
  // Refilled in place over a pool: this runs every frame and must allocate nothing.
  const pool: MutableSource[] = [];
  const sources: MutableSource[] = [];

  return {
    begin(): void {
      sources.length = 0;
    },
    add(id, x, y, z, gain, playbackRate = 1): void {
      let source = pool[sources.length];
      if (source === undefined) {
        source = { id, x, y, z, gain, playbackRate };
        pool.push(source);
      }
      source.id = id;
      source.x = x;
      source.y = y;
      source.z = z;
      source.gain = gain;
      source.playbackRate = playbackRate;
      sources.push(source);
    },
    end(): void {
      ctx.audio.loops(url, sources, options);
    },
  };
}
