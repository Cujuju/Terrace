import { scene } from '../art.ts';
import fire from '../assets/scenes/fire.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'meadow',
  order: 60,
  title: 'Fire',
  text: 'It spreads through trees, crops and homes. You can light one yourself.',
  layout: 'right',
  plugins: ['fire'],
  art: scene(fire, 'A field burning in the middle of a village at night'),
};
