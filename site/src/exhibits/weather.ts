import { scene } from '../art.ts';
import storm from '../assets/scenes/storm.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'sky',
  order: 10,
  title: 'Weather',
  text: 'Rain, snow, fog and thunderstorms drift over the land. Lightning can start a fire, and rain can put one out.',
  layout: 'full',
  plugins: ['weather', 'rain', 'fog', 'thunderstorm'],
  art: scene(storm, 'Rain falling from a dark cloud over a village at dusk, with one house lit'),
};
