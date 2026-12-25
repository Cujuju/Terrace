import { specimen, specimens } from '../art.ts';
import saucerA from '../assets/specimens/saucer-a.webp?sized';
import saucerB from '../assets/specimens/saucer-b.webp?sized';
import saucerC from '../assets/specimens/saucer-c.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'sky',
  order: 30,
  title: 'Saucers',
  text: 'Two or three factions fight it out overhead with lasers. The losers crash, and a crash can burn.',
  layout: 'right',
  plugins: ['saucers'],
  art: specimens(
    specimen(saucerA, '', 0.5),
    specimen(saucerB, '', 0.5),
    specimen(saucerC, '', 0.5),
  ),
};
