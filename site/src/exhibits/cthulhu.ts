import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'deep',
  order: 40,
  title: 'Cthulhu',
  text: 'No one may reshape the ground around his lair, and nothing can banish him.',
  layout: 'left',
  plugins: ['monsters'],
  art: specimens(
    specimen('cthulhu', '', 1.5),
  ),
};
