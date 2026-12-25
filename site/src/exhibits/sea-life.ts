import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'deep',
  order: 20,
  title: 'Sea life',
  text: 'Shoals near the surface, and stranger company further down.',
  layout: 'left',
  plugins: ['wildlife'],
  art: specimens(
    specimen('fish', 'Fish', 0.42),
    specimen('angelfish', 'Angelfish', 0.46),
    specimen('shark', 'Shark', 0.54),
    specimen('ray', 'Ray', 0.44),
    specimen('eel', 'Eel', 0.42),
    specimen('deepsea', 'Anglerfish', 0.5),
  ),
};
