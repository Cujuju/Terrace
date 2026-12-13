import { createPluginRandomSource } from '../../../server/src/plugins/kit/random.ts';
import { rollEvent } from '@terrace/shared';

const source = createPluginRandomSource('fire');

export const fireRandom = source.random;

export const setFireRandomSource = source.setSource;

export function happensWithin(perSecond: number, dt: number): boolean {
  return rollEvent(fireRandom, perSecond, dt);
}
