import { For, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { HALLS } from '../halls.ts';

/** Counts a hall as current while it crosses the middle of the window. */
const MIDDLE_LINE = '-50% 0px -50% 0px';

export function Rail(): JSX.Element {
  const [current, setCurrent] = createSignal('');

  onMount(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setCurrent(entry.target.id);
          else if (current() === entry.target.id) setCurrent('');
        }
      },
      // Without an explicit root, browsers ignore the margin inside a cross-origin iframe.
      { root: document, rootMargin: MIDDLE_LINE },
    );
    for (const hall of HALLS) observer.observe(document.getElementById(hall.id)!);
    onCleanup(() => observer.disconnect());
  });

  return (
    <nav class="rail" aria-label="Halls">
      <div class="rail__window">
        <For each={HALLS}>
          {(hall) => (
            <a href={`#${hall.id}`} aria-current={current() === hall.id ? 'location' : undefined}>
              {hall.name}
            </a>
          )}
        </For>
      </div>
    </nav>
  );
}
