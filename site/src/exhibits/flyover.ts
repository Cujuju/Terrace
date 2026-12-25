import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'sky',
  order: 50,
  title: 'The flyover',
  text: 'Now and then an Apache makes one low pass over a settlement. It never fires.',
  layout: 'left',
  plugins: ['apache'],
  art: specimens(
    specimen('apache', '', 0.9),
  ),
};
