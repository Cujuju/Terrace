import { specimen, specimens } from '../art.ts';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'shore',
  order: 20,
  title: 'War boats',
  text: 'Coastal villages launch three each. They sail in squadrons and fight the Kraken.',
  layout: 'left',
  plugins: ['boats'],
  art: specimens(
    specimen('boat', '', 1.3),
  ),
};
