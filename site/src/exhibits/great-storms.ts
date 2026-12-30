import { scene } from '../art.ts';
import tornado from '../assets/scenes/tornado.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'sky',
  order: 20,
  title: 'Tornadoes and cyclones',
  text: 'Tornadoes cross the land. Cyclones are big enough to be given names, like Hurricane Ada, and they wear the coast away.',
  layout: 'left',
  plugins: ['tornado', 'cyclone'],
  art: scene(tornado, 'A pale tornado crossing a terraced village'),
};
