import { pluginRandom } from '../../../server/src/plugins/kit/random.ts';
import {
  randomSigned as sharedRandomSigned,
  rollEvent as sharedRollEvent,
} from '@terrace/shared';

export const wildlifeRandom = pluginRandom('wildlife');

export function randomSigned(magnitude: number): number {
  return sharedRandomSigned(wildlifeRandom, magnitude);
}

export function rollEvent(ratePerSecond: number, dt: number): boolean {
  return sharedRollEvent(wildlifeRandom, ratePerSecond, dt);
}
