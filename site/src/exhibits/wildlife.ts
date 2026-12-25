import { specimen, specimens } from '../art.ts';
import bison from '../assets/specimens/bison.webp?sized';
import grazer from '../assets/specimens/grazer.webp?sized';
import ibex from '../assets/specimens/ibex.webp?sized';
import wolf from '../assets/specimens/wolf.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'meadow',
  order: 50,
  title: 'Wildlife',
  text: 'Herds graze the meadows, birds flock above them and wolves hunt.',
  layout: 'left',
  plugins: ['wildlife'],
  art: specimens(
    specimen(grazer, 'Deer', 0.8),
    specimen(ibex, 'Ibex', 0.8),
    specimen(bison, 'Bison', 0.9),
    specimen(wolf, 'Wolf', 0.62),
  ),
};
