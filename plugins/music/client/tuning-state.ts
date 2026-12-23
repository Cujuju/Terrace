import { createSignal } from "solid-js";
import type { ComposerTheme } from "./composer/theme.ts";
import { COMPOSER_THEMES, ORIGINAL_THEME } from "./composer/themes.ts";
import type { ComposerTuning } from "./composer/tuning.ts";
import { playingTheme } from "./theme-state.ts";

export type MusicTuningField = keyof ComposerTuning;

export const MUSIC_TUNING_FIELDS: readonly MusicTuningField[] = [
  "tempoBpm",
  "padToneGain",
  "padDetuneCents",
  "padAttackSeconds",
  "padReleaseSeconds",
  "shimmerGainFraction",
  "pluckPeakGain",
  "pluckDurationSeconds",
  "melodyDensityScale",
  "offbeatDensityFactor",
  "filterNightCutoffHz",
  "filterDayCutoffHz",
];

export type DialUnit = "bpm" | "¢" | "s" | "Hz" | "×" | "%";

export interface Dial {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: DialUnit;
  readonly title: string;
}

export const DIALS: Readonly<Record<MusicTuningField, Dial>> = {
  tempoBpm: {
    label: "Tempo",
    min: 40,
    max: 96,
    step: 1,
    unit: "bpm",
    title: "How fast the score moves. Chords change every eight beats.",
  },

  padToneGain: {
    label: "Pad",
    min: 0,
    max: 0.12,
    step: 0.001,
    unit: "%",
    title: "How loud the sustained synth chords are under everything.",
  },

  padDetuneCents: {
    label: "Pad detune",
    min: 0,
    max: 20,
    step: 0.5,
    unit: "¢",
    title:
      "How far the pad's voices spread apart. More is warmer and wobblier.",
  },

  padAttackSeconds: {
    label: "Pad attack",
    min: 0.2,
    max: 6,
    step: 0.1,
    unit: "s",
    title: "How slowly each chord swells in, up to one chord's length.",
  },

  padReleaseSeconds: {
    label: "Pad release",
    min: 0.2,
    max: 8,
    step: 0.1,
    unit: "s",
    title: "How long each chord lingers after the next one begins.",
  },

  shimmerGainFraction: {
    label: "Shimmer",
    min: 0,
    max: 1,
    step: 0.01,
    unit: "%",
    title: "How much high, glassy halo rides on top of each chord.",
  },

  pluckPeakGain: {
    label: "Melody",
    min: 0,
    max: 0.4,
    step: 0.005,
    unit: "%",
    title: "How loud the single melody notes are.",
  },

  pluckDurationSeconds: {
    label: "Melody tail",
    min: 0.5,
    max: 6,
    step: 0.1,
    unit: "s",
    title: "How long each melody note rings before fading out.",
  },

  melodyDensityScale: {
    label: "Melody density",
    min: 0,
    max: 2,
    step: 0.05,
    unit: "×",
    title: "How often melody notes play. Time of day still shapes it.",
  },

  offbeatDensityFactor: {
    label: "Off-beat",
    min: 0,
    max: 1,
    step: 0.05,
    unit: "×",
    title: "How often notes fall between beats. Low is steady, high is loose.",
  },

  filterNightCutoffHz: {
    label: "Night cutoff",
    min: 100,
    max: 1500,
    step: 10,
    unit: "Hz",
    title: "How dark the tone gets at midnight. Lower is more muffled.",
  },

  filterDayCutoffHz: {
    label: "Day cutoff",
    min: 500,
    max: 6000,
    step: 50,
    unit: "Hz",
    title: "How bright the tone gets at noon. Higher is more open.",
  },
};

const STORAGE_KEY = "terrace.musicTuning.v2";

/** Written before there were themes, as one tuning; it is the original's. */
const SINGLE_THEME_STORAGE_KEY = "terrace.musicTuning.v1";

/** Only the themes whose dials have been moved. */
type EditedTunings = Readonly<Record<string, ComposerTuning>>;

function clampField(
  field: MusicTuningField,
  value: unknown,
  shipped: ComposerTuning,
): number {
  const dial = DIALS[field];
  if (typeof value !== "number" || !Number.isFinite(value))
    return shipped[field];
  return Math.min(dial.max, Math.max(dial.min, value));
}

function readObject(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function loadTunings(): EditedTunings {
  const stored = readObject(STORAGE_KEY) ?? {
    [ORIGINAL_THEME.id]: readObject(SINGLE_THEME_STORAGE_KEY),
  };
  const loaded: Record<string, ComposerTuning> = {};
  for (const theme of COMPOSER_THEMES) {
    const saved = stored[theme.id];
    if (typeof saved !== "object" || saved === null) continue;
    let tuning = theme.tuning;
    for (const field of MUSIC_TUNING_FIELDS) {
      const value = (saved as Record<string, unknown>)[field];
      tuning = { ...tuning, [field]: clampField(field, value, theme.tuning) };
    }
    loaded[theme.id] = tuning;
  }
  return loaded;
}

const [tunings, setTunings] = createSignal<EditedTunings>(loadTunings());

export function tuningOf(theme: ComposerTheme): ComposerTuning {
  return tunings()[theme.id] ?? theme.tuning;
}

/** The dials always show and turn the theme now playing. */
export function musicTuning(): ComposerTuning {
  return tuningOf(playingTheme());
}

function store(next: EditedTunings): void {
  setTunings(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
  }
}

export function setMusicTuningField(
  field: MusicTuningField,
  value: number,
): void {
  const theme = playingTheme();
  store({
    ...tunings(),
    [theme.id]: {
      ...tuningOf(theme),
      [field]: clampField(field, value, theme.tuning),
    },
  });
}

export function resetMusicTuning(): void {
  const { [playingTheme().id]: _reset, ...others } = tunings();
  store(others);
}
