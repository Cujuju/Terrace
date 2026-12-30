import type { JSX } from 'solid-js';
import { LINKS } from '../links.ts';

const COMMANDS = `git clone ${LINKS.repository}.git
cd Terrace
pnpm install
pnpm --filter @terrace/client build
pnpm --filter @terrace/server start`;

export function QuickStart(): JSX.Element {
  return (
    <div class="start">
      <pre tabindex="0">
        <code>{COMMANDS}</code>
      </pre>
      <p>
        <a class="button" href={LINKS.download}>
          Download the app
        </a>
        <a href={LINKS.pluginGuide}>Write a plugin</a>
      </p>
    </div>
  );
}
