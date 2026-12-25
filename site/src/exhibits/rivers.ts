import { scene } from '../art.ts';
import atlas from '../assets/scenes/atlas.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'shore',
  order: 10,
  title: 'Rivers and waterfalls',
  text: 'Water finds its own way down. Move the ground and the river moves with it. Pour some yourself to douse a fire, or to bring a hillside down.',
  layout: 'full',
  plugins: ['hydro'],
  art: scene(atlas, 'A whole world floating in space, with waterfalls dropping from its plateaus into the sea'),
};
