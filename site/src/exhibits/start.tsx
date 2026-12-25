import type { JSX } from 'solid-js';
import { LINKS } from '../links.ts';
import type { Exhibit } from '../types.ts';

const COMMANDS = `git clone ${LINKS.repository}.git
cd Terrace
pnpm install
pnpm --filter @terrace/client build
pnpm --filter @terrace/server start`;

function Start(): JSX.Element {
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

export const exhibit: Exhibit = {
  hall: 'bedrock',
  order: 90,
  title: 'Start a world',
  text: 'Install the desktop app, or run the server yourself with Node 26 and pnpm, then open localhost:2567.',
  layout: 'right',
  art: { kind: 'live', piece: Start },
};
