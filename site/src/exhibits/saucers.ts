import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'sky',
  order: 30,
  title: 'Saucers',
  text: 'Three factions fight it out overhead with lasers. The losers crash, and a crash can burn.',
  layout: 'right',
  plugins: ['saucers'],
  art: specimens(
    specimen('saucer-a', '', 0.5),
    specimen('saucer-b', '', 0.5),
    specimen('saucer-c', '', 0.5),
  ),
};
