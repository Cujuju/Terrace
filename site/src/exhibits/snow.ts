import { scene } from '../art.ts';
import snow from '../assets/scenes/snow.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'summit',
  order: 20,
  title: 'Snow',
  text: 'Snowfall drifts in with the weather. The highest terraces stay white.',
  layout: 'right',
  plugins: ['snow'],
  art: scene(snow, 'Snow falling from pale clouds over green terraces'),
};
