import { ListeningRoom } from '../components/ListeningRoom.tsx';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'above',
  order: 50,
  title: 'A score that listens',
  text: 'Six themes, composed live as you play. They follow the hour, the weather and the danger nearby. Let them rotate, or keep one and tune its tempo, pads and melody.',
  layout: 'right',
  plugins: ['music'],
  art: { kind: 'live', piece: ListeningRoom },
};
