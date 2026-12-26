import { scene } from '../art.ts';
import town from '../assets/scenes/town.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'meadow',
  order: 10,
  title: 'Settlements',
  text: 'Villages build themselves, from a first camp to great landmarks, and moor skiffs where they meet the sea. Pick the classic growth model or one in the spirit of Populous.',
  layout: 'full',
  plugins: ['structures', 'populous'],
  art: scene(town, 'A village of thatched and timber houses spread over terraces beside the sea'),
};
