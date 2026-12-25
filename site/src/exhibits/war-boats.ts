import { specimen, specimens } from '../art.ts';
import boat from '../assets/specimens/boat.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'shore',
  order: 20,
  title: 'War boats',
  text: 'Launched by coastal villages. They gather in squadrons and fight the Kraken.',
  layout: 'left',
  plugins: ['boats'],
  art: specimens(
    specimen(boat, '', 1.3),
  ),
};
