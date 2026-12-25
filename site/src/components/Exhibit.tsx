import { For, Match, Show, Switch, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { Art, Exhibit as ExhibitInfo } from '../types.ts';

type ArtOf<Kind extends Art['kind']> = Extract<Art, { kind: Kind }>;

function ArtView(props: { readonly art: Art }): JSX.Element {
  const as = <Kind extends Art['kind']>(kind: Kind): ArtOf<Kind> | false =>
    props.art.kind === kind && (props.art as ArtOf<Kind>);
  return (
    <Switch>
      <Match when={as('scene')}>
        {(art) => <img class="scene" {...art().picture} alt={art().alt} loading="lazy" decoding="async" />}
      </Match>
      <Match when={as('specimens')}>
        {(art) => (
          <ul class="specimens">
            <For each={art().items}>
              {(item) => (
                <li style={{ '--scale': item.scale }}>
                  <img {...item.picture} alt="" loading="lazy" decoding="async" />
                  <Show when={item.name}>
                    <span>{item.name}</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        )}
      </Match>
      <Match when={as('live')}>{(art) => <Dynamic component={art().piece} />}</Match>
    </Switch>
  );
}

export function Exhibit(props: { readonly exhibit: ExhibitInfo }): JSX.Element {
  return (
    <article class={`exhibit exhibit--${props.exhibit.layout}`} data-art={props.exhibit.art?.kind}>
      <Show when={props.exhibit.art}>
        {(art) => (
          <div class="exhibit__art">
            <ArtView art={art()} />
          </div>
        )}
      </Show>
      <div class="exhibit__label">
        <h3>{props.exhibit.title}</h3>
        <p>{props.exhibit.text}</p>
      </div>
    </article>
  );
}
