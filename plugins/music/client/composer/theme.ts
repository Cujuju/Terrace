import type { ComposerTuning } from './tuning.ts';

/** Semitones above the theme's root. */
export interface Harmony {
  /** One entry per chord, looped. */
  readonly progression: readonly (readonly number[])[];
  /** Notes the melody picks from. */
  readonly scale: readonly number[];
}

/** Rises from silence and returns to it over this many chords, so a layer comes and goes. */
export interface Swell {
  readonly chords: number;
  /** Chords into the swell the theme starts at. */
  readonly offset: number;
}

export interface Arpeggio {
  /** Steps through the chord's notes; past the last note it climbs an octave. */
  readonly pattern: readonly number[];
  readonly stepsPerBeat: number;
  readonly octave: number;
  /** Share of the melody level. */
  readonly level: number;
  readonly noteSeconds: number;
  readonly waveform: OscillatorType;
  readonly swell: Swell;
}

/** A soft low beat on the chord's bass note. */
export interface Pulse {
  /** Which beats of the bar it falls on. */
  readonly beats: readonly number[];
  /** Share of the pad level. */
  readonly level: number;
  readonly noteSeconds: number;
  readonly swell: Swell;
}

export interface Echo {
  readonly beats: number;
  /** Share of each repeat fed into the next, below 1. */
  readonly feedback: number;
  readonly level: number;
}

/** An extra sine over each melody note; an uneven ratio makes it a bell. */
export interface BellPartial {
  readonly ratio: number;
  readonly level: number;
}

export interface ComposerTheme {
  readonly id: string;
  readonly name: string;
  readonly rootMidiNote: number;
  readonly bright: Harmony;
  /** Played while rain or storm hangs overhead. */
  readonly overcast: Harmony;
  readonly tuning: ComposerTuning;
  readonly padWaveform: OscillatorType;
  readonly bell?: readonly BellPartial[];
  readonly arpeggio?: Arpeggio;
  readonly pulse?: Pulse;
  readonly echo?: Echo;
}
