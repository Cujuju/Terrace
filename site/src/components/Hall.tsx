import { For, type JSX } from 'solid-js';
import { HALLS, VOID, type Hall as HallInfo } from '../halls.ts';
import { exhibitsIn } from '../registry.ts';
import { Exhibit } from './Exhibit.tsx';
import { Strata } from './Strata.tsx';

/** Headings thicken with depth, from air to stone. */
const WEIGHT = { top: 200, bottom: 800 } as const;

export function Hall(props: { readonly hall: HallInfo; readonly depth: number }): JSX.Element {
  const wallAbove = (): string => HALLS[props.depth - 1]?.wall ?? VOID;
  const weight = (): number =>
    Math.round(WEIGHT.top + ((WEIGHT.bottom - WEIGHT.top) * props.depth) / (HALLS.length - 1));
  return (
    <section id={props.hall.id} class="hall" style={{ '--wall': props.hall.wall, '--weight': weight() }}>
      <Strata from={wallAbove()} to={props.hall.wall} seed={props.depth + 1} />
      <div class="hall__grid">
        <div class="hall__title">
          <h2>{props.hall.name}</h2>
          <p>{props.hall.line}</p>
        </div>
        <For each={exhibitsIn(props.hall.id)}>{(exhibit) => <Exhibit exhibit={exhibit} />}</For>
      </div>
    </section>
  );
}
