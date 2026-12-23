import type { Composer } from './composer/composer.ts';
import { DEFAULT_DAY_PHASE } from './composer/theory.ts';
import { createJukebox, type Jukebox } from './jukebox.ts';
import { MusicTuningPanel } from './MusicTuningPanel.tsx';
import { playingTheme } from './theme-state.ts';
import { musicTuning } from './tuning-state.ts';
import type {
  ClientPluginCtx,
  PluginAudio,
  TerraceClientPlugin,
} from '../../../client/src/plugins/types.ts';
import { AUDIO_DEBUG } from '../../../client/src/audio/audioDebug.ts';

export const MUSIC_PLUGIN_NAME = 'music';

const MUSIC_DRAW_OBJECTS = 0;

const MOOD_SAMPLE_MS = 1000;

const MOOD_GAUGES = {
  dayPhase: { plugin: 'daynight', key: 'phase' },
  rain: { plugin: 'rain', key: 'weightUnderCamera' },
  thunderstorm: { plugin: 'thunderstorm', key: 'weightUnderCamera' },
} as const;

const TENSION_GAUGE = { plugin: 'monsters', key: 'tension' } as const;

const FALLBACK_WEATHER = 0;
const FALLBACK_TENSION = 0;

const MOOD_LOG_STEP = 0.05;

let jukebox: Jukebox | null = null;
let cancelMoodTimer: (() => void) | null = null;
let lastLoggedMood: { dayPhase: number; weather: number; tension: number } | null = null;

let lastLoggedTempoAnchor: number | null = null;

let audio: PluginAudio | null = null;

function readGauge(ctx: ClientPluginCtx, gauge: { plugin: string; key: string }): number | null {
  return ctx.gauge(gauge.plugin, gauge.key);
}

function logTempoAnchor(running: Composer): void {
  const stats = running.stats();
  if (stats.tempoAnchorTime === lastLoggedTempoAnchor) return;
  lastLoggedTempoAnchor = stats.tempoAnchorTime;
  console.log('[terrace audio] music tempo anchor', {
    activeTempoBpm: stats.activeTempoBpm,
    tempoAnchorTime: stats.tempoAnchorTime,
    pendingTempoBpm: stats.pendingTempoBpm,
  });
}

function sampleMood(ctx: ClientPluginCtx): void {
  const running = jukebox;
  if (running === null) return;
  const dayPhase = readGauge(ctx, MOOD_GAUGES.dayPhase) ?? DEFAULT_DAY_PHASE;
  const weather = Math.max(
    readGauge(ctx, MOOD_GAUGES.rain) ?? FALLBACK_WEATHER,
    readGauge(ctx, MOOD_GAUGES.thunderstorm) ?? FALLBACK_WEATHER,
  );
  const tension = readGauge(ctx, TENSION_GAUGE) ?? FALLBACK_TENSION;
  running.setMood({ dayPhase, weather, tension });

  if (!AUDIO_DEBUG) return;
  logTempoAnchor(running.playing());
  const previous = lastLoggedMood;
  const moved =
    previous === null ||
    Math.abs(dayPhase - previous.dayPhase) >= MOOD_LOG_STEP ||
    Math.abs(weather - previous.weather) >= MOOD_LOG_STEP ||
    Math.abs(tension - previous.tension) >= MOOD_LOG_STEP;
  if (!moved) return;
  lastLoggedMood = { dayPhase, weather, tension };
  const stats = running.playing().stats();
  console.log('[terrace audio] music mood', {
    theme: playingTheme().id,
    dayPhase,
    weather,
    tension,
    tempoBpm: stats.activeTempoBpm,
    padToneGain: musicTuning().padToneGain,
    liveNodeCount: stats.liveNodeCount,
    lastTickMilliseconds: stats.lastTickMilliseconds,
  });
}

export const clientPlugin: TerraceClientPlugin = {
  name: MUSIC_PLUGIN_NAME,

  drawBudget: MUSIC_DRAW_OBJECTS,

  clientOnly: true,

  attach(ctx: ClientPluginCtx): void {
    audio = ctx.audio;
    ctx.audio.setMusicGenerator((outlet) => {
      const running = createJukebox(outlet, ctx);
      jukebox = running;
      lastLoggedMood = null;
      lastLoggedTempoAnchor = null;
      sampleMood(ctx);
      cancelMoodTimer = ctx.setInterval(() => {
        sampleMood(ctx);
      }, MOOD_SAMPLE_MS);
      return {
        stop: (fadeSeconds: number): void => {
          if (cancelMoodTimer !== null) cancelMoodTimer();
          cancelMoodTimer = null;
          jukebox = null;
          running.stop(fadeSeconds);
        },
      };
    });
    ctx.registerHudPanel(MusicTuningPanel, { placement: 'settings' });
  },

  dispose(): void {
    audio?.setMusicGenerator(null);
    audio = null;
  },
};
