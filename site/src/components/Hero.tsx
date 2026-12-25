import type { JSX } from 'solid-js';
import { scenePicture } from '../art.ts';
import { LINKS } from '../links.ts';
import { Island } from './Island.tsx';

export function Hero(): JSX.Element {
  return (
    <header class="hero" style={{ '--sky': `url("${scenePicture('void').src}")` }}>
      <Island />
      <div class="hero__words">
        <h1>Terrace</h1>
        <p>A living world you sculpt by hand, with friends, on a server you own.</p>
        <p class="hero__links">
          <a class="button" href={LINKS.download}>
            Download
          </a>
          <a href={LINKS.repository}>GitHub</a>
        </p>
      </div>
      <p class="hero__hint">Go on, shape it. This island runs the game’s own terrain code.</p>
    </header>
  );
}
