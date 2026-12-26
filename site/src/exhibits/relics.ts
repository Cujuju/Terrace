import { RelicWall } from '../components/RelicWall.tsx';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'above',
  order: 40,
  title: 'Relics',
  text: 'Seven powers lie out in the world, each under a beam of light. Reach one and it is yours.',
  layout: 'left',
  plugins: ['relics'],
  art: { kind: 'live', piece: RelicWall },
};
