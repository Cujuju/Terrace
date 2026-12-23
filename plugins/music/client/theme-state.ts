import { createSignal } from 'solid-js';
import type { ComposerTheme } from './composer/theme.ts';
import { ORIGINAL_THEME, themeById } from './composer/themes.ts';

/** Plays every theme in turn. */
export const ROTATE = 'rotate';

/** ROTATE, or the id of the one theme to stay on. */
export type ThemeChoice = string;

const STORAGE_KEY = 'terrace.musicTheme.v1';

function loadChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored !== null && themeById(stored) !== undefined ? stored : ROTATE;
  } catch {
    return ROTATE;
  }
}

const initialChoice = loadChoice();

const [themeChoice, setChoiceSignal] = createSignal<ThemeChoice>(initialChoice);

/** Survives a silenced score, so the dials always have a theme to edit. */
const [playingTheme, setPlayingTheme] = createSignal<ComposerTheme>(
  themeById(initialChoice) ?? ORIGINAL_THEME,
);

export { themeChoice, playingTheme, setPlayingTheme };

export function setThemeChoice(choice: ThemeChoice): void {
  setChoiceSignal(choice);
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
  }
}
