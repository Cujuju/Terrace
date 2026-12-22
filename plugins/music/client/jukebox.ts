import { createEffect, createRoot, on } from 'solid-js';
import type { ClientPluginCtx, MusicOutlet } from '../../../client/src/plugins/types.ts';
import { createComposer, type Composer, type ComposerMood } from './composer/composer.ts';
import type { ComposerTheme } from './composer/theme.ts';
import { COMPOSER_THEMES, themeById } from './composer/themes.ts';
import { ROTATE, playingTheme, setPlayingTheme, themeChoice } from './theme-state.ts';
import { musicTuning, tuningOf } from './tuning-state.ts';

const MUSIC_SEED = 1;

/** Playing time, not wall time: a paused score does not use up its turn. */
const THEME_TURN_SECONDS = 5 * 60;

const THEME_CROSSFADE_SECONDS = 8;

export interface Jukebox {
  readonly playing: () => Composer;
  /** Also moves on to the next theme once this one has had its turn. */
  setMood(mood: ComposerMood): void;
  stop(fadeSeconds: number): void;
}

function themeAfter(theme: ComposerTheme): ComposerTheme {
  return COMPOSER_THEMES[(COMPOSER_THEMES.indexOf(theme) + 1) % COMPOSER_THEMES.length]!;
}

export function createJukebox(outlet: MusicOutlet, ctx: ClientPluginCtx): Jukebox {
  const { context, destination } = outlet;
  let mood: ComposerMood | null = null;
  let startedAt = context.currentTime;

  function compose(theme: ComposerTheme, fadeSeconds?: number): Composer {
    const composer = createComposer(context, destination, MUSIC_SEED, tuningOf(theme), ctx, theme);
    if (mood !== null) composer.setMood(mood);
    composer.start(fadeSeconds);
    startedAt = context.currentTime;
    return composer;
  }

  let theme = playingTheme();
  let composer = compose(theme);

  function change(next: ComposerTheme): void {
    if (next === theme) return;
    composer.stop(THEME_CROSSFADE_SECONDS);
    theme = next;
    composer = compose(next, THEME_CROSSFADE_SECONDS);
    setPlayingTheme(next);
  }

  const disposeEffects = createRoot((dispose) => {
    createEffect(on(themeChoice, (choice) => {
      const chosen = themeById(choice);
      if (chosen !== undefined) change(chosen);
    }));
    createEffect(on(musicTuning, (tuning) => composer.setTuning(tuning)));
    return dispose;
  });

  return {
    playing: () => composer,
    setMood(next): void {
      mood = next;
      composer.setMood(next);
      if (themeChoice() !== ROTATE) return;
      if (context.currentTime - startedAt >= THEME_TURN_SECONDS) change(themeAfter(theme));
    },
    stop(fadeSeconds): void {
      disposeEffects();
      composer.stop(fadeSeconds);
    },
  };
}
