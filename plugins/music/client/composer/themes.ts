import type { ComposerTheme } from './theme.ts';
import { DEFAULT_TUNING } from './tuning.ts';

/** A major, open fifths, bare sine melody: the first score. */
export const ORIGINAL_THEME: ComposerTheme = {
  id: 'original',
  name: 'Original',
  rootMidiNote: 45,
  padWaveform: 'sawtooth',
  bright: {
    progression: [[0, 7, 16], [-3, 4, 12], [5, 12, 21], [-5, 2, 11]],
    scale: [0, 2, 4, 7, 9],
  },
  overcast: {
    progression: [[0, 7, 15], [-4, 3, 12], [3, 10, 19], [-2, 5, 14]],
    scale: [0, 3, 5, 7, 10],
  },
  tuning: DEFAULT_TUNING,
};

/** G Lydian: the raised fourth never settles. Glass bells over long echoes. */
const AURORA: ComposerTheme = {
  id: 'aurora',
  name: 'Aurora',
  rootMidiNote: 43,
  padWaveform: 'sawtooth',
  bright: {
    progression: [[0, 7, 16], [2, 9, 18], [-3, 4, 14], [4, 11, 19]],
    scale: [0, 2, 4, 6, 7, 11],
  },
  overcast: {
    progression: [[0, 7, 15], [-4, 3, 14], [5, 12, 20], [-2, 5, 15]],
    scale: [0, 2, 3, 7, 8, 10],
  },
  tuning: {
    ...DEFAULT_TUNING,
    tempoBpm: 56,
    padAttackSeconds: 4,
    padReleaseSeconds: 5,
    shimmerGainFraction: 0.45,
    pluckPeakGain: 0.13,
    pluckDurationSeconds: 4.5,
  },
  bell: [{ ratio: 2.76, level: 0.22 }, { ratio: 5.4, level: 0.07 }],
  echo: { beats: 1.5, feedback: 0.55, level: 0.45 },
};

/** E Dorian: a slow heartbeat below a soft climbing arpeggio. */
const UNDERTOW: ComposerTheme = {
  id: 'undertow',
  name: 'Undertow',
  rootMidiNote: 40,
  padWaveform: 'sawtooth',
  bright: {
    progression: [[0, 7, 15], [5, 12, 21], [-2, 5, 14], [3, 10, 19]],
    scale: [0, 2, 3, 7, 9, 10],
  },
  overcast: {
    progression: [[0, 7, 15], [-4, 3, 12], [5, 12, 20], [-5, 2, 10]],
    scale: [0, 3, 5, 7, 10],
  },
  tuning: {
    ...DEFAULT_TUNING,
    tempoBpm: 72,
    padToneGain: 0.042,
    padDetuneCents: 9,
    pluckPeakGain: 0.13,
    melodyDensityScale: 0.7,
    filterDayCutoffHz: 2400,
  },
  arpeggio: {
    pattern: [0, 1, 2, 3, 2, 1],
    stepsPerBeat: 2,
    octave: 1,
    level: 0.5,
    noteSeconds: 0.9,
    waveform: 'triangle',
    swell: { chords: 12, offset: 2 },
  },
  pulse: { beats: [0, 2], level: 2.4, noteSeconds: 1.1, swell: { chords: 16, offset: 3 } },
  echo: { beats: 0.75, feedback: 0.4, level: 0.35 },
};

/** C-sharp Phrygian: heavy, hollow pads and far-off low bells. */
const MONOLITH: ComposerTheme = {
  id: 'monolith',
  name: 'Monolith',
  rootMidiNote: 37,
  padWaveform: 'square',
  bright: {
    progression: [[0, 7, 19], [1, 8, 17], [3, 10, 19], [-2, 5, 13]],
    scale: [0, 1, 5, 7, 8],
  },
  overcast: {
    progression: [[0, 7, 15], [1, 8, 13], [-4, 3, 12], [0, 6, 13]],
    scale: [0, 1, 3, 7, 8],
  },
  tuning: {
    ...DEFAULT_TUNING,
    tempoBpm: 50,
    padToneGain: 0.03,
    padDetuneCents: 11,
    padAttackSeconds: 4.5,
    padReleaseSeconds: 5.5,
    shimmerGainFraction: 0.35,
    pluckPeakGain: 0.16,
    pluckDurationSeconds: 5.5,
    melodyDensityScale: 0.8,
    filterDayCutoffHz: 1500,
    filterNightCutoffHz: 320,
  },
  bell: [{ ratio: 0.5, level: 0.5 }, { ratio: 2.4, level: 0.3 }, { ratio: 3.9, level: 0.12 }],
  echo: { beats: 2, feedback: 0.5, level: 0.4 },
};

/** B Mixolydian: a field of quick, faint stars drifting against the bar. */
const STARFIELD: ComposerTheme = {
  id: 'starfield',
  name: 'Starfield',
  rootMidiNote: 47,
  padWaveform: 'triangle',
  bright: {
    progression: [[0, 7, 16], [-2, 5, 14], [5, 12, 21], [-5, 2, 10]],
    scale: [0, 2, 4, 7, 10],
  },
  overcast: {
    progression: [[0, 7, 15], [-2, 5, 14], [-4, 3, 12], [-5, 2, 10]],
    scale: [0, 2, 3, 7, 10],
  },
  tuning: {
    ...DEFAULT_TUNING,
    tempoBpm: 66,
    padToneGain: 0.045,
    shimmerGainFraction: 0.35,
    pluckPeakGain: 0.12,
    melodyDensityScale: 0.6,
    filterDayCutoffHz: 4200,
    filterNightCutoffHz: 600,
  },
  // Five steps against four to the beat: the figure never lands the same way twice running.
  arpeggio: {
    pattern: [0, 2, 1, 4, 3],
    stepsPerBeat: 4,
    octave: 2,
    level: 0.32,
    noteSeconds: 0.7,
    waveform: 'sine',
    swell: { chords: 10, offset: 2 },
  },
  echo: { beats: 0.75, feedback: 0.5, level: 0.4 },
};

/** F-sharp minor with its thirds left out: wide, weightless, a triplet orbiting underneath. */
const LONG_ORBIT: ComposerTheme = {
  id: 'long-orbit',
  name: 'Long Orbit',
  rootMidiNote: 42,
  padWaveform: 'sawtooth',
  bright: {
    progression: [[0, 7, 14], [-4, 3, 10], [3, 10, 17], [-2, 5, 12], [0, 7, 17], [5, 12, 19]],
    scale: [0, 2, 3, 7, 10],
  },
  overcast: {
    progression: [[0, 7, 15], [-4, 3, 11], [1, 8, 17], [-2, 5, 13]],
    scale: [0, 3, 5, 7, 8],
  },
  tuning: {
    ...DEFAULT_TUNING,
    tempoBpm: 60,
    padDetuneCents: 8,
    padAttackSeconds: 3.6,
    padReleaseSeconds: 4.5,
    shimmerGainFraction: 0.4,
    pluckPeakGain: 0.15,
    pluckDurationSeconds: 3.8,
    melodyDensityScale: 0.85,
  },
  arpeggio: {
    pattern: [0, 1, 2, 1],
    stepsPerBeat: 3,
    octave: 1,
    level: 0.3,
    noteSeconds: 1.2,
    waveform: 'sine',
    swell: { chords: 14, offset: 0 },
  },
  pulse: { beats: [0], level: 2, noteSeconds: 1.8, swell: { chords: 18, offset: 4 } },
  echo: { beats: 4 / 3, feedback: 0.45, level: 0.35 },
};

/** Play order while rotating. */
export const COMPOSER_THEMES: readonly ComposerTheme[] = [
  ORIGINAL_THEME,
  AURORA,
  UNDERTOW,
  STARFIELD,
  MONOLITH,
  LONG_ORBIT,
];

export function themeById(id: string): ComposerTheme | undefined {
  return COMPOSER_THEMES.find((theme) => theme.id === id);
}
