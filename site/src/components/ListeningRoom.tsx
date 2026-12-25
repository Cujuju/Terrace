import { For, createSignal, onCleanup, type JSX } from 'solid-js';
import type { Composer } from '../../../plugins/music/client/composer/composer.ts';
import { COMPOSER_THEMES } from '../../../plugins/music/client/composer/themes.ts';

const VOLUME = 0.6;
const FADE_SECONDS = 1.5;
const SEED_RANGE = 2 ** 31;

type Theme = (typeof COMPOSER_THEMES)[number];

/** Plays the game's own composer. Nothing loads or sounds until a theme is pressed. */
export function ListeningRoom(): JSX.Element {
  const [playing, setPlaying] = createSignal<string | null>(null);
  let context: AudioContext | null = null;
  let output: GainNode | null = null;
  let composer: Composer | null = null;
  /** Counts presses, so a slow load can tell it has been overtaken. */
  let press = 0;

  const silence = (): void => {
    composer?.stop(FADE_SECONDS);
    composer = null;
  };

  const toggle = async (theme: Theme): Promise<void> => {
    const thisPress = ++press;
    silence();
    if (playing() === theme.id) {
      setPlaying(null);
      return;
    }
    setPlaying(theme.id);
    try {
      if (context === null) {
        context = new AudioContext();
        output = new GainNode(context, { gain: VOLUME });
        output.connect(context.destination);
      }
      const [{ createComposer }] = await Promise.all([
        import('../../../plugins/music/client/composer/composer.ts'),
        context.resume(),
      ]);
      if (thisPress !== press) return;
      const seed = Math.floor(Math.random() * SEED_RANGE);
      composer = createComposer(context, output!, seed, theme.tuning, undefined, theme);
      composer.start();
    } catch {
      if (thisPress === press) setPlaying(null);
    }
  };

  onCleanup(() => {
    press++;
    silence();
    void context?.close();
  });

  return (
    <ul class="themes">
      <For each={COMPOSER_THEMES}>
        {(theme) => (
          <li>
            <button type="button" aria-pressed={playing() === theme.id} onClick={() => void toggle(theme)}>
              {theme.name}
              <span aria-hidden="true">{playing() === theme.id ? 'Stop' : 'Play'}</span>
            </button>
          </li>
        )}
      </For>
    </ul>
  );
}
