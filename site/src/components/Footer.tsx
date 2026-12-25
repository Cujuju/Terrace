import type { JSX } from 'solid-js';
import { LINKS } from '../links.ts';

export function Footer(): JSX.Element {
  return (
    <footer class="footer">
      <p>
        Free for noncommercial use under the <a href={LINKS.license}>PolyForm Noncommercial License</a>. Commercial use
        needs a separate licence.
      </p>
      <p>
        <a href={LINKS.repository}>Source on GitHub</a>
      </p>
    </footer>
  );
}
