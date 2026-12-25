import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'deep',
  order: 30,
  title: 'Whales',
  text: 'Three kinds, each with the run of the open ocean.',
  layout: 'right',
  plugins: ['wildlife'],
  art: specimens(
    specimen('whale-humpback', 'Humpback', 0.54),
    specimen('whale-blue', 'Blue', 0.54),
    specimen('whale-sperm', 'Sperm', 0.5),
  ),
};
