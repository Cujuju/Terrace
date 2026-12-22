import type { LoopOptions, LoopSource } from '../plugins/types.ts';
import { reportAssetFailure, type AudioBufferCache } from './audioBuffers.ts';
import type { AudioDebugLog } from './audioDebug.ts';
import { clampGain, rampGain, routeToBus, SILENT_GAIN, UNITY_GAIN, type AudioGraph } from './audioGraph.ts';
import { carryOf, createPositionalVoice, type BoundedPositionalAudio } from './positionalVoice.ts';

/** Past three, more copies of one texture read as louder, not as more places. */
export const MAX_VOICES_PER_LOOP = 3;

/** About -48 dB: a source quieter than this at the camera gets no voice. */
const AUDIBLE_FLOOR = 0.004;

/** A sounding source keeps its voice until a rival is this much louder; stops flapping. */
const HOLD_ADVANTAGE = 1.3;

const FADE_IN_SECONDS = 0.5;
const FADE_OUT_SECONDS = 0.7;
const FOLLOW_SECONDS = 0.12;

/** One 8-bit gain step: smaller changes are inaudible and skip the ramp. */
const GAIN_DEADBAND = 1 / 256;
const RATE_DEADBAND = 0.002;

const STOP_SLACK_SECONDS = 0.1;
const MILLISECONDS_PER_SECOND = 1000;

interface LoopVoice {
  readonly sourceId: number;
  readonly audio: BoundedPositionalAudio;
  gain: number;
  rate: number;
}

export interface LoopLayer {
  readonly url: string;
  readonly carry: number;
  readonly bus: 'sfx' | 'ambience';
  readonly voices: LoopVoice[];
  buffer: AudioBuffer | null;
  requested: boolean;
}

export interface AudioLoops {
  open(url: string, opts: LoopOptions | undefined): LoopLayer;
  update(layer: LoopLayer, sources: readonly LoopSource[]): void;
  release(layer: LoopLayer): void;
  stopAll(): void;
}

export function createAudioLoops(deps: {
  readonly graph: AudioGraph;
  readonly buffers: AudioBufferCache;
  readonly debugLog: AudioDebugLog;
}): AudioLoops {
  const { graph, buffers, debugLog } = deps;

  const fading = new Map<BoundedPositionalAudio, ReturnType<typeof setTimeout>>();

  // Loudest first; refilled in place because update runs every frame.
  const chosen: LoopSource[] = [];
  const chosenLevels: number[] = [];

  function silence(audio: BoundedPositionalAudio): void {
    if (audio.isPlaying) audio.stop();
    audio.gain.disconnect();
    audio.removeFromParent();
  }

  function fadeOut(audio: BoundedPositionalAudio): void {
    rampGain(audio.gain.gain, SILENT_GAIN, FADE_OUT_SECONDS, graph.context);
    const timer = setTimeout(
      () => {
        fading.delete(audio);
        silence(audio);
      },
      (FADE_OUT_SECONDS + STOP_SLACK_SECONDS) * MILLISECONDS_PER_SECOND,
    );
    fading.set(audio, timer);
  }

  function choose(layer: LoopLayer, sources: readonly LoopSource[]): void {
    chosen.length = 0;
    chosenLevels.length = 0;
    const ear = graph.listener.matrixWorld.elements;
    for (const source of sources) {
      const distance = Math.hypot(source.x - ear[12], source.y - ear[13], source.z - ear[14]);
      let level = (clampGain(source.gain, UNITY_GAIN) * layer.carry) / Math.max(layer.carry, distance);
      if (level < AUDIBLE_FLOOR) continue;
      if (layer.voices.some((voice) => voice.sourceId === source.id)) level *= HOLD_ADVANTAGE;
      let rank = chosen.length;
      while (rank > 0 && chosenLevels[rank - 1]! < level) rank--;
      if (rank >= MAX_VOICES_PER_LOOP) continue;
      chosen.splice(rank, 0, source);
      chosenLevels.splice(rank, 0, level);
      chosen.length = Math.min(chosen.length, MAX_VOICES_PER_LOOP);
      chosenLevels.length = chosen.length;
    }
  }

  function start(layer: LoopLayer, buffer: AudioBuffer, source: LoopSource): void {
    const audio = createPositionalVoice(graph, source, layer.carry);
    routeToBus(audio, layer.bus, graph);
    audio.setBuffer(buffer);
    audio.setLoop(true);
    // Copies started together must not play in step.
    audio.offset = Math.random() * buffer.duration;
    const rate = source.playbackRate ?? 1;
    audio.setPlaybackRate(rate);
    audio.gain.gain.value = SILENT_GAIN;
    audio.play();
    const gain = clampGain(source.gain, UNITY_GAIN);
    rampGain(audio.gain.gain, gain, FADE_IN_SECONDS, graph.context);
    layer.voices.push({ sourceId: source.id, audio, gain, rate });
    debugLog('loop voice', { url: layer.url, bus: layer.bus, gain, sourceId: source.id });
  }

  function follow(voice: LoopVoice, source: LoopSource): void {
    voice.audio.position.set(source.x, source.y, source.z);
    const gain = clampGain(source.gain, UNITY_GAIN);
    if (Math.abs(gain - voice.gain) >= GAIN_DEADBAND) {
      voice.gain = gain;
      rampGain(voice.audio.gain.gain, gain, FOLLOW_SECONDS, graph.context);
    }
    const rate = source.playbackRate ?? 1;
    if (Math.abs(rate - voice.rate) >= RATE_DEADBAND) {
      voice.rate = rate;
      voice.audio.setPlaybackRate(rate);
    }
  }

  return {
    open: (url, opts) => ({
      url,
      carry: carryOf(opts?.carry),
      bus: opts?.bus ?? 'sfx',
      voices: [],
      buffer: null,
      requested: false,
    }),

    update(layer, sources): void {
      choose(layer, sources);

      for (let index = layer.voices.length - 1; index >= 0; index--) {
        const voice = layer.voices[index]!;
        if (chosen.some((source) => source.id === voice.sourceId)) continue;
        layer.voices.splice(index, 1);
        fadeOut(voice.audio);
      }
      if (chosen.length === 0) return;

      const { buffer } = layer;
      if (buffer === null) {
        if (layer.requested) return;
        layer.requested = true;
        buffers.get(layer.url).then(
          (decoded) => {
            layer.buffer = decoded;
          },
          (error: unknown) => {
            reportAssetFailure(layer.url, error);
          },
        );
        return;
      }
      for (const source of chosen) {
        const voice = layer.voices.find((candidate) => candidate.sourceId === source.id);
        if (voice === undefined) start(layer, buffer, source);
        else follow(voice, source);
      }
    },

    release(layer): void {
      for (const voice of layer.voices) fadeOut(voice.audio);
      layer.voices.length = 0;
    },

    stopAll(): void {
      for (const [audio, timer] of fading) {
        clearTimeout(timer);
        silence(audio);
      }
      fading.clear();
    },
  };
}
