import { specimen, specimens } from '../art.ts';
import yeti from '../assets/specimens/yeti.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'summit',
  order: 10,
  title: 'Yeti',
  text: 'It keeps a lair in the snow and stands twice as tall as a settler.',
  layout: 'left',
  plugins: ['monsters'],
  art: specimens(
    specimen(yeti, '', 1.05),
  ),
};
