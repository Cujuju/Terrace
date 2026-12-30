import { ToolWall } from '../components/ToolWall.tsx';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'above',
  order: 10,
  title: 'Five tools',
  text: 'Pick a size and shape the land by mouse or touch. Stamp cuts a soft, stepped or hard edge.',
  layout: 'right',
  art: { kind: 'live', piece: ToolWall },
};
