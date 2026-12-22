import type { ClientPluginCtx, WorldPosition } from '../types.ts';

export interface SfxBankSpec {
  /** Takes of the same event; the same one never plays twice running. */
  readonly urls: readonly string[];
  readonly gain?: number;
  readonly carry?: number;
  /** Largest random pitch change either way, as a share of the recorded pitch. */
  readonly rateSpread?: number;
  /** Plays asked for sooner than this after the last one are dropped. */
  readonly minGapSeconds?: number;
}

export interface SfxBank {
  /** Without a place it sounds the same from everywhere. */
  play(at?: WorldPosition, gain?: number): void;
}

const DEFAULT_RATE_SPREAD = 0.06;
const MILLISECONDS_PER_SECOND = 1000;

export function createSfxBank(ctx: ClientPluginCtx, spec: SfxBankSpec): SfxBank {
  const spread = spec.rateSpread ?? DEFAULT_RATE_SPREAD;
  const minGapMs = (spec.minGapSeconds ?? 0) * MILLISECONDS_PER_SECOND;
  let lastIndex = -1;
  let lastPlayedMs = -Infinity;

  for (const url of spec.urls) ctx.audio.preload(url);

  function nextUrl(): string {
    const step = spec.urls.length > 1 ? 1 + Math.floor(Math.random() * (spec.urls.length - 1)) : 1;
    lastIndex = lastIndex < 0
      ? Math.floor(Math.random() * spec.urls.length)
      : (lastIndex + step) % spec.urls.length;
    return spec.urls[lastIndex]!;
  }

  return {
    play(at, gain = 1): void {
      const now = performance.now();
      if (now - lastPlayedMs < minGapMs) return;
      lastPlayedMs = now;
      ctx.audio.playSfx(nextUrl(), {
        at,
        gain: gain * (spec.gain ?? 1),
        carry: spec.carry,
        playbackRate: 1 + (Math.random() * 2 - 1) * spread,
      });
    },
  };
}
