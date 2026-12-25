import { specimen, specimens } from '../art.ts';
import kraken from '../assets/specimens/kraken.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'deep',
  order: 10,
  title: 'Kraken',
  text: 'It needs a wide, deep ocean. It sinks boats, and enough boats can drive it off.',
  layout: 'right',
  plugins: ['monsters'],
  art: specimens(
    specimen(kraken, '', 1.8),
  ),
};
