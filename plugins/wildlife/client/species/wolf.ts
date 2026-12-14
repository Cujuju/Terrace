import { QUADRUPED_RIG, poseAttention, poseSit, poseStand, poseWalk } from './quadruped.ts';
import { TWO_PI, type SpeciesJoints } from './speciesModel.ts';
import {
  assetSpeciesBuilder,
  type SpeciesAssetSpec,
  type SpeciesEnvelope,
} from './assetSpecies.ts';

const GRAZER_CROWN_HEIGHT_WORLD_UNITS = 0.464;

const WOLF_TO_GRAZER_CROWN_RATIO = 0.75;

const WOLF_HEIGHT_WORLD_UNITS = GRAZER_CROWN_HEIGHT_WORLD_UNITS * WOLF_TO_GRAZER_CROWN_RATIO;

const WOLF_ASSET_ENVELOPE: SpeciesEnvelope = {
  length: 0.7208,
  halfLength: 0.3604,
  halfWidth: 0.0691,
  crownY: WOLF_HEIGHT_WORLD_UNITS,
  bellyY: 0,
};

const WOLF_STANCE_FRACTION_OF_HALF_LENGTH = 0.6;

export const WOLF_ENVELOPE = {
  length: WOLF_ASSET_ENVELOPE.length,
  bodyHalfLength: WOLF_ASSET_ENVELOPE.halfLength * WOLF_STANCE_FRACTION_OF_HALF_LENGTH,
  height: WOLF_ASSET_ENVELOPE.crownY,
} as const;

// Give the wolf's paws their own pivots so the toes can turn independently of the lower leg.
const { adopt: paws, ...wolfRig } = QUADRUPED_RIG;

export const WOLF_ASSET: SpeciesAssetSpec = {
  species: 'wolf',
  file: 'wolf.glb',
  ...wolfRig,
  joints: [...wolfRig.joints, ...paws.map(({ node }) => node)],
  parentJoint: {
    ...wolfRig.parentJoint,
    ...Object.fromEntries(paws.map(({ node, under }) => [node, under])),
  },
  envelope: WOLF_ASSET_ENVELOPE,
};

const WOLF_PAW_SPAN_WORLD_UNITS = 0.314;

export const WOLF_STRIDE_WORLD_UNITS = WOLF_PAW_SPAN_WORLD_UNITS;
const LEG_SWING_RADIANS = 0.32;
const WALK_BOB_WORLD_UNITS = 0.012 * WOLF_TO_GRAZER_CROWN_RATIO;
const HEAD_NOD_RADIANS = 0.05 * WOLF_TO_GRAZER_CROWN_RATIO;

// Shoulder and hip swing are relative to the torso. Paw angles are measured against the tread.
const CONTACT = { rise: 0, drop: 0, fore: 0, elbow: 0, wrist: 0, hind: 0, hock: 0, toes: 0 };
const BOUND = [
  { at: 0, ...CONTACT },
  { at: 0.22, rise: 0.38, drop: 0.02, fore: -0.36, elbow: 0.51, wrist: -1.12, hind: -0.54, hock: -0.66, toes: -1.24 },
  { at: 0.46, rise: 0.26, drop: -0.16, fore: 0.13, elbow: 0.38, wrist: -0.65, hind: -0.52, hock: -0.56, toes: -1.16 },
  { at: 0.68, rise: 0.04, drop: -0.32, fore: 0.72, elbow: -0.16, wrist: -0.08, hind: 0.08, hock: 0.26, toes: -0.68 },
  { at: 0.86, rise: -0.1, drop: -0.38, fore: 0.19, elbow: -0.04, wrist: 0, hind: 0.54, hock: 0.32, toes: -0.24 },
  { at: 0.94, rise: -0.05, drop: -0.24, fore: 0.08, elbow: 0, wrist: 0, hind: 0.31, hock: 0.18, toes: -0.14 },
  { at: 1, ...CONTACT },
] as const;

const PAW_LEAD_RADIANS = 0.18;
const NECK_COUNTER_PITCH = 0.65;
const LANDING_GAZE_RADIANS = 0.28;

function poseWolfBound(joints: SpeciesJoints, progress: number, descending: boolean): void {
  let i = 1;
  while (progress > BOUND[i]!.at) i++;
  const a = BOUND[i - 1]!, b = BOUND[i]!;
  const t = (progress - a.at) / (b.at - a.at);
  const ease = t * t * (3 - 2 * t);
  const angle = (key: keyof typeof CONTACT) => a[key] + (b[key] - a[key]) * ease;
  const pitch = angle(descending ? 'drop' : 'rise');
  joints.rig!.rotation.z = pitch;
  joints.rig!.position.y = 0;
  joints.Neck1!.rotation.z = -pitch * NECK_COUNTER_PITCH;
  const flight = Math.sin(progress * Math.PI);
  joints.head!.rotation.z = -flight * LANDING_GAZE_RADIANS;
  const lead = flight * PAW_LEAD_RADIANS;
  const elbow = angle('elbow');
  const hock = angle('hock');
  for (const side of ['L', 'R'] as const) {
    const offset = side === 'L' ? lead : -lead;
    const fore = angle('fore') + offset;
    const hind = angle('hind') - offset;
    joints[side === 'L' ? 'foreLeft' : 'foreRight']!.rotation.z = fore;
    joints[side === 'L' ? 'hindLeft' : 'hindRight']!.rotation.z = hind;
    joints[`FrontLowerLeg${side}`]!.rotation.z = elbow;
    joints[`BackLowerLeg${side}`]!.rotation.z = hock;
    joints[`IKFrontLeg${side}`]!.rotation.z = angle('wrist') - pitch - fore - elbow;
    joints[`IKBackLeg${side}`]!.rotation.z = angle('toes') - pitch - hind - hock;
  }
}

export const buildWolf = assetSpeciesBuilder(
  WOLF_ASSET,
  (joints, seconds, phase, gait) => {
    poseAttention(joints, seconds, phase, gait);
    if (gait === 'stepUp' || gait === 'stepDown') {
      poseWolfBound(joints, phase / TWO_PI, gait === 'stepDown');
      return;
    }
    joints.rig!.rotation.z = 0;
    for (const { node } of paws) joints[node]!.rotation.z = 0;
    if (gait === 'stand' || gait === 'sit') {
      if (gait === 'stand') poseStand(joints, seconds, phase, WALK_BOB_WORLD_UNITS);
      else poseSit(joints, seconds, phase, WALK_BOB_WORLD_UNITS);
      joints.head!.rotation.z = 0;
      return;
    }
    const beat = phase;
    poseWalk(joints, beat, LEG_SWING_RADIANS, WALK_BOB_WORLD_UNITS, true);
    joints.head!.rotation.z = Math.sin(beat * 2) * HEAD_NOD_RADIANS;
  },
  { posesByGait: true },
);
