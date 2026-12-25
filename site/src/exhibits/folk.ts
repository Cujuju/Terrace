import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'meadow',
  order: 20,
  title: 'Rudys and Unos',
  text: 'Two peoples share the land. The Rudys are dogs and the Unos are cats.',
  layout: 'right',
  plugins: ['pilgrims'],
  art: specimens(
    specimen('rudy', 'Rudy', 0.48),
    specimen('uno', 'Uno', 0.48),
  ),
};
