import { scene } from '../art.ts';
import chart from '../assets/scenes/chart.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'bedrock',
  order: 20,
  title: 'The Cartographer',
  text: 'Draws the land you have revealed as a parchment chart, ready to save as a picture.',
  layout: 'left',
  art: scene(chart, 'A parchment chart of a world, with coastlines, contours and a compass'),
};
