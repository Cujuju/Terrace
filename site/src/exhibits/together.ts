import { scene } from '../art.ts';
import world from '../assets/scenes/world.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'bedrock',
  order: 10,
  title: 'One world, many hands',
  text: 'Everyone shapes the same land in real time. There are no accounts: send friends your server’s address and they are in.',
  layout: 'full',
  plugins: ['invite'],
  art: scene(world, 'An island world seen whole, floating in space'),
};
