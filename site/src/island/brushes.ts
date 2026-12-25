import { BAND_HEIGHT, applySculpt, type Heightmap } from '@terrace/shared';
import type { Component } from 'solid-js';
import { LowerIcon, RaiseIcon, SmoothIcon } from '../../../client/src/ui/BrushIcons.tsx';

export interface BrushMode {
  readonly name: string;
  readonly icon: Component;
  readonly apply: (map: Heightmap, x: number, y: number) => void;
}

export const BRUSH_RADIUS = 14;

const stamp =
  (amount: number) =>
  (map: Heightmap, x: number, y: number): void => {
    applySculpt(map, x, y, BRUSH_RADIUS, amount, { tool: 'stamp', anchor: 'clicked', profile: 'stepped' });
  };

/** The game's own sculpting code, run on the page's copy of the land. */
export const BRUSH_MODES: readonly BrushMode[] = [
  { name: 'Raise', icon: RaiseIcon, apply: stamp(BAND_HEIGHT) },
  { name: 'Lower', icon: LowerIcon, apply: stamp(-BAND_HEIGHT) },
  {
    name: 'Smooth',
    icon: SmoothIcon,
    apply: (map, x, y) => {
      applySculpt(map, x, y, BRUSH_RADIUS, BAND_HEIGHT, { tool: 'smooth', anchor: 'clicked' });
    },
  },
];
