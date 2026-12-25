import { scene } from '../art.ts';
import temple from '../assets/scenes/temple.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'meadow',
  order: 30,
  title: 'Temples',
  text: 'Place a temple and settlers set out from it to found new homes.',
  layout: 'left',
  plugins: ['temples'],
  art: scene(temple, 'A temple tower topped by a glowing crystal, at dusk'),
};
