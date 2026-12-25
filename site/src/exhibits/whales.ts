import { specimen, specimens } from '../art.ts';
import whaleBlue from '../assets/specimens/whale-blue.webp?sized';
import whaleHumpback from '../assets/specimens/whale-humpback.webp?sized';
import whaleSperm from '../assets/specimens/whale-sperm.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'deep',
  order: 30,
  title: 'Whales',
  text: 'Three kinds, each with the run of the open ocean.',
  layout: 'right',
  plugins: ['wildlife'],
  art: specimens(
    specimen(whaleHumpback, 'Humpback', 0.54),
    specimen(whaleBlue, 'Blue', 0.54),
    specimen(whaleSperm, 'Sperm', 0.5),
  ),
};
