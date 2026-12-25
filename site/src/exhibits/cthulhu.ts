import { specimen, specimens } from '../art.ts';
import cthulhu from '../assets/specimens/cthulhu.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'deep',
  order: 40,
  title: 'Cthulhu',
  text: 'No one may raise the ground around him, and nothing can banish him.',
  layout: 'left',
  plugins: ['monsters'],
  art: specimens(
    specimen(cthulhu, '', 1.5),
  ),
};
