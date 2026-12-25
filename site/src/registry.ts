import type { HallId } from './halls.ts';
import type { Exhibit } from './types.ts';

const MODULES = import.meta.glob<{ exhibit: Exhibit }>('./exhibits/*.{ts,tsx}', { eager: true });

const EXHIBITS: readonly Exhibit[] = Object.values(MODULES)
  .map((module) => module.exhibit)
  .sort((a, b) => a.order - b.order);

export const exhibitsIn = (hall: HallId): readonly Exhibit[] => EXHIBITS.filter((exhibit) => exhibit.hall === hall);
