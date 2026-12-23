import type { ComposerTheme, Echo, Swell } from './theme.ts';
import { BEATS_PER_BAR, BEATS_PER_CHORD, OCTAVE_SEMITONES, secondsPerBeat } from './theory.ts';
import type { ComposerTuning } from './tuning.ts';
import { schedulePluck, SILENT_GAIN, type VoicePool } from './voices.ts';

/** A swell quieter than this schedules nothing. */
const SWELL_FLOOR = 0.03;

/** Long enough to lose the click: the pulse is felt, not struck. */
const PULSE_ATTACK_SECONDS = 0.07;

const MAX_ECHO_SECONDS = 4;

/** Repeats land alternately on either side. */
const ECHO_PAN = 0.65;

/** Repeats darken as they fade, so they sit behind the notes. */
const ECHO_CUTOFF_HZ = 2200;

interface EchoLine {
  setBeat(seconds: number, atTime: number): void;
  dispose(): void;
}

function createEcho(
  context: BaseAudioContext,
  source: AudioNode,
  destination: AudioNode,
  echo: Echo,
): EchoLine {
  const send = context.createGain();
  send.gain.value = echo.level;
  const damping = context.createBiquadFilter();
  damping.type = 'lowpass';
  damping.frequency.value = ECHO_CUTOFF_HZ;
  source.connect(send).connect(damping);

  const taps = [-ECHO_PAN, ECHO_PAN].map((pan) => {
    const delay = context.createDelay(MAX_ECHO_SECONDS);
    const feedback = context.createGain();
    feedback.gain.value = echo.feedback;
    const side = context.createStereoPanner();
    side.pan.value = pan;
    delay.connect(side).connect(destination);
    delay.connect(feedback);
    return { delay, feedback, side };
  });
  damping.connect(taps[0]!.delay);
  taps[0]!.feedback.connect(taps[1]!.delay);
  taps[1]!.feedback.connect(taps[0]!.delay);

  return {
    setBeat(seconds, atTime): void {
      const delaySeconds = Math.min(MAX_ECHO_SECONDS, seconds * echo.beats);
      for (const tap of taps) tap.delay.delayTime.setValueAtTime(delaySeconds, atTime);
    },
    dispose(): void {
      for (const node of [send, damping, ...taps.flatMap((tap) => [tap.delay, tap.feedback, tap.side])]) {
        node.disconnect();
      }
    },
  };
}

function swellLevel(swell: Swell, chordPosition: number): number {
  const turn = ((chordPosition + swell.offset) % swell.chords) / swell.chords;
  const level = Math.sin(Math.PI * turn) ** 2;
  return level < SWELL_FLOOR ? 0 : level;
}

/** What a theme adds to the pad and melody every theme has. Uses no random draws. */
export interface ThemeLayers {
  setLevels(tuning: ComposerTuning, set: (bus: GainNode, level: number) => void): void;
  setTempo(tempoBpm: number, atTime: number): void;
  scheduleBeat(beat: {
    readonly chordIndex: number;
    readonly beatInChord: number;
    readonly chord: readonly number[];
    readonly beatTime: number;
    readonly beatSeconds: number;
    readonly earliestTime: number;
  }): void;
  dispose(): void;
}

export function createThemeLayers(
  context: BaseAudioContext,
  pool: VoicePool,
  theme: ComposerTheme,
  melodyBus: GainNode,
  destination: AudioNode,
): ThemeLayers {
  const { arpeggio, pulse } = theme;

  const createBus = (): GainNode => {
    const bus = context.createGain();
    bus.connect(destination);
    return bus;
  };
  const arpeggioBus = arpeggio === undefined ? null : createBus();
  const pulseBus = pulse === undefined ? null : createBus();

  const echoes: EchoLine[] = [];
  if (theme.echo !== undefined) {
    echoes.push(createEcho(context, melodyBus, destination, theme.echo));
    if (arpeggioBus !== null) echoes.push(createEcho(context, arpeggioBus, destination, theme.echo));
  }

  return {
    setLevels(tuning, set): void {
      if (arpeggioBus !== null) set(arpeggioBus, arpeggio!.level * tuning.pluckPeakGain);
      if (pulseBus !== null) set(pulseBus, pulse!.level * tuning.padToneGain);
    },

    setTempo(tempoBpm, atTime): void {
      for (const echo of echoes) echo.setBeat(secondsPerBeat(tempoBpm), atTime);
    },

    scheduleBeat({ chordIndex, beatInChord, chord, beatTime, beatSeconds, earliestTime }): void {
      if (chord.length === 0) return;
      const chordPosition = chordIndex + beatInChord / BEATS_PER_CHORD;

      if (pulse !== undefined && pulseBus !== null && pulse.beats.includes(beatInChord % BEATS_PER_BAR)) {
        const velocity = swellLevel(pulse.swell, chordPosition);
        if (velocity > 0 && beatTime + pulse.noteSeconds > earliestTime) {
          schedulePluck(context, pool, pulseBus, chord[0]!, velocity, beatTime, {
            durationSeconds: pulse.noteSeconds,
            silentFloorGain: SILENT_GAIN,
            attackSeconds: PULSE_ATTACK_SECONDS,
          });
        }
      }

      if (arpeggio === undefined || arpeggioBus === null) return;
      const velocity = swellLevel(arpeggio.swell, chordPosition);
      if (velocity === 0) return;
      const firstStep = (chordIndex * BEATS_PER_CHORD + beatInChord) * arpeggio.stepsPerBeat;
      for (let step = 0; step < arpeggio.stepsPerBeat; step += 1) {
        const noteTime = beatTime + (step * beatSeconds) / arpeggio.stepsPerBeat;
        if (noteTime + arpeggio.noteSeconds <= earliestTime) continue;
        const degree = arpeggio.pattern[(firstStep + step) % arpeggio.pattern.length]!;
        const octave = arpeggio.octave + Math.floor(degree / chord.length);
        const note = chord[degree % chord.length]! + octave * OCTAVE_SEMITONES;
        schedulePluck(context, pool, arpeggioBus, note, velocity, noteTime, {
          durationSeconds: arpeggio.noteSeconds,
          silentFloorGain: SILENT_GAIN,
          waveform: arpeggio.waveform,
        });
      }
    },

    dispose(): void {
      for (const echo of echoes) echo.dispose();
      arpeggioBus?.disconnect();
      pulseBus?.disconnect();
    },
  };
}
