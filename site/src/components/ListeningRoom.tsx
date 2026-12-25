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

  const silence = (): void => {
    composer?.stop(FADE_SECONDS);
    composer = null;
  };

  const toggle = async (theme: Theme): Promise<void> => {
    silence();
    if (playing() === theme.id) {
      setPlaying(null);
      return;
    }
    setPlaying(theme.id);
    if (context === null) {
      context = new AudioContext();
      output = new GainNode(context, { gain: VOLUME });
      output.connect(context.destination);
    }
    await context.resume();
    const { createComposer } = await import('../../../plugins/music/client/composer/composer.ts');
    // Another press may have landed while the composer loaded.
    if (playing() !== theme.id || composer !== null) return;
    const seed = Math.floor(Math.random() * SEED_RANGE);
    composer = createComposer(context, output!, seed, theme.tuning, undefined, theme);
    composer.start();
  };

  onCleanup(() => {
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
