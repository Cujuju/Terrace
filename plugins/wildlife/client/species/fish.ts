import { swim } from './swimming.ts';
import { SWIM_PACE_SCALE } from '../../protocol.ts';
import {
  SWIMMER_JOINTS,
  assetSpeciesBuilder,
  type SpeciesAssetSpec,
} from './assetSpecies.ts';

export const FISH_TAIL_HZ = 3.2 * SWIM_PACE_SCALE;
export const FISH_TAIL_SWING_RADIANS = 0.45;
const BODY_COUNTER_YAW_FRACTION = 0.18;

const FISH_NOSE_X = 0.30;
const FISH_TAIL_TIP_X = -0.42;
const FISH_LENGTH = FISH_NOSE_X - FISH_TAIL_TIP_X;

export const FISH_ENVELOPE = {
  length: FISH_LENGTH,
  halfLength: FISH_LENGTH / 2,
  halfWidth: 0.08,
  crownY: 0.17,
  bellyY: -0.17,
} as const;

export const FISH_ASSET: SpeciesAssetSpec = {
  species: 'fish',
  file: 'fish.glb',
  joints: SWIMMER_JOINTS,
  envelope: FISH_ENVELOPE,
};

export const buildFish = assetSpeciesBuilder(FISH_ASSET, (joints, seconds, phase) => {
  swim(joints, seconds, phase, FISH_TAIL_HZ, FISH_TAIL_SWING_RADIANS, BODY_COUNTER_YAW_FRACTION);
});
