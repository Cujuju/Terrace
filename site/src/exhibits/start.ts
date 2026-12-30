import { QuickStart } from '../components/QuickStart.tsx';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'bedrock',
  order: 90,
  title: 'Start a world',
  text: 'Install the desktop app, or run the server yourself with Node 26 and pnpm, then open localhost:2567.',
  layout: 'right',
  art: { kind: 'live', piece: QuickStart },
};
