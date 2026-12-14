import { QUADRUPED_RIG, poseAttention, poseSit, poseStand } from './quadruped.ts';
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
const WALK_BOB_WORLD_UNITS = 0.012 * WOLF_TO_GRAZER_CROWN_RATIO;
const HEAD_NOD_RADIANS = 0.05 * WOLF_TO_GRAZER_CROWN_RATIO;
const STRIDE_QUARTER = WOLF_STRIDE_WORLD_UNITS / 4;
const STANCE_DROP = 0.023;
const SWING_HEIGHT = 0.038;
const SWING_TOE_RADIANS = 0.48;
const HIND_SETBACK = 0.03;

// Each diagonal pair shares a stance. Positive lead marks the first forepaw over the lip.
const LEGS = [
  { hip: 'foreLeft', knee: 'FrontLowerLegL', paw: 'IKFrontLegL', fore: true, lead: 1 },
  { hip: 'foreRight', knee: 'FrontLowerLegR', paw: 'IKFrontLegR', fore: true, lead: -1 },
  { hip: 'hindLeft', knee: 'BackLowerLegL', paw: 'IKBackLegL', fore: false, lead: -1 },
  { hip: 'hindRight', knee: 'BackLowerLegR', paw: 'IKBackLegR', fore: false, lead: 1 },
] as const;

// Solve in the model's side plane. Both elbows and hocks lie behind the shoulder-to-paw line.
function placePaw(
  joints: SpeciesJoints, leg: typeof LEGS[number], x: number, lift: number, toes: number, airborne = 0,
): void {
  const rig = joints.rig!, hip = joints[leg.hip]!, knee = joints[leg.knee]!, paw = joints[leg.paw]!;
  const upper = knee.position, lower = paw.position;
  const a = Math.hypot(upper.x, upper.y), b = Math.hypot(lower.x, lower.y);
  const ankleHeight = hip.position.y + upper.y + lower.y;
  const y = ankleHeight + lift - rig.position.y;
  const pitch = rig.rotation.z * (1 - airborne);
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const dx = c * x + s * y - hip.position.x;
  const dy = c * y - s * x - hip.position.y;
  const cosine = (dx * dx + dy * dy - a * a - b * b) / (2 * a * b);
  const bend = Math.acos(Math.max(-1, Math.min(1, cosine)));
  const swing = Math.atan2(dx, -dy) - Math.atan2(b * Math.sin(bend), a + b * Math.cos(bend));
  const upperRest = Math.atan2(upper.x, -upper.y);
  hip.rotation.z = swing - upperRest;
  knee.rotation.z = bend + upperRest - Math.atan2(lower.x, -lower.y);
  paw.rotation.z = toes - rig.rotation.z - hip.rotation.z - knee.rotation.z;
}

function poseTrot(joints: SpeciesJoints, phase: number): void {
  joints.rig!.position.y = WALK_BOB_WORLD_UNITS * Math.sin(phase) ** 2 - STANCE_DROP;
  joints.head!.rotation.z = Math.sin(phase * 2) * HEAD_NOD_RADIANS;
  for (const leg of LEGS) {
    const cycle = (phase / TWO_PI + (leg.lead > 0 ? 0 : 0.5)) % 1;
    const swing = Math.max(0, cycle * 2 - 1);
    // Move back at ground speed during stance. Ease through a full stride on recovery.
    const recovery = swing * swing * (3 - 2 * swing);
    const reach = STRIDE_QUARTER + (recovery - cycle) * WOLF_STRIDE_WORLD_UNITS;
    const centre = joints[leg.hip]!.position.x - (leg.fore ? 0 : HIND_SETBACK);
    const lift = Math.sin(swing * Math.PI) ** 2;
    placePaw(joints, leg, centre + reach, lift * SWING_HEIGHT, -lift * SWING_TOE_RADIANS);
  }
}

// The wolf gathers on the low side and absorbs the landing on the high side, reversed on descent.
export const WOLF_CONTACT_FRACTION = 1 / 8;
export const WOLF_EXIT_PHASE = TWO_PI / 4;
const TOUCHDOWN = 1 - WOLF_CONTACT_FRACTION;
const TORSO_COUNTER_PITCH = 0.5;
const LANDING_GAZE_RADIANS = 0.34;
const TAIL_LIFT_RADIANS = 0.35;

// Paw targets are [forward, lift, toe pitch, half separation] in the unpitched model frame.
type PawTarget = readonly [number, number, number, number];
interface BoundKey {
  at: number;
  rise: number;
  drop: number;
  bodyY: number;
  fore: PawTarget;
  hind: PawTarget;
}

const BOUND: readonly BoundKey[] = [
  { at: 0, rise: 0, drop: 0, bodyY: -STANCE_DROP, fore: [0.165, 0, 0, 0.057], hind: [-0.058, 0.019, -0.17, 0.057] },
  { at: 0.06, rise: 0.04, drop: -0.03, bodyY: -0.04, fore: [0.105, 0, 0, 0.05], hind: [-0.012, 0, 0, 0.02] },
  { at: WOLF_CONTACT_FRACTION, rise: 0.22, drop: 0, bodyY: -0.014, fore: [0.118, 0.046, -0.72, 0.03], hind: [-0.08, 0, 0, 0.02] },
  { at: 0.28, rise: 0.4, drop: -0.04, bodyY: 0, fore: [0.161, 0.033, -1.05, 0.035], hind: [-0.248, 0.086, -1.44, 0.022] },
  { at: 0.47, rise: 0.21, drop: -0.21, bodyY: 0, fore: [0.241, 0.032, -0.42, 0.049], hind: [-0.226, 0.071, -1.28, 0.038] },
  { at: 0.66, rise: 0.02, drop: -0.37, bodyY: 0, fore: [0.256, 0.032, -0.1, 0.044], hind: [-0.105, 0.047, -0.86, 0.034] },
  { at: TOUCHDOWN, rise: -0.16, drop: -0.27, bodyY: 0, fore: [0.238, 0, 0, 0.035], hind: [-0.032, 0.041, -0.42, 0.025] },
  { at: 0.94, rise: -0.06, drop: -0.08, bodyY: -0.037, fore: [0.173, 0, 0, 0.035], hind: [-0.04, 0, 0, 0.021] },
  { at: 1, rise: 0, drop: 0, bodyY: WALK_BOB_WORLD_UNITS - STANCE_DROP, fore: [0.15, 0, 0, 0], hind: [-0.081, 0, 0, 0] },
];

function followsTorso(key: BoundKey): number {
  return key.at > WOLF_CONTACT_FRACTION && key.at < TOUCHDOWN ? 1 : 0;
}

function poseWolfBound(joints: SpeciesJoints, progress: number, descending: boolean): void {
  let i = 1;
  while (progress > BOUND[i]!.at) i++;
  const a = BOUND[i - 1]!, b = BOUND[i]!;
  const t = (progress - a.at) / (b.at - a.at);
  const ease = t * t * (3 - 2 * t);
  const mix = (from: number, to: number) => from + (to - from) * ease;
  const airborne = mix(followsTorso(a), followsTorso(b));
  const pitch = descending ? mix(a.drop, b.drop) : mix(a.rise, b.rise);
  joints.rig!.rotation.z = pitch;
  joints.rig!.position.y = mix(a.bodyY, b.bodyY);
  joints.Neck1!.rotation.z = -pitch * TORSO_COUNTER_PITCH;
  const flight = Math.sin(progress * Math.PI);
  joints.head!.rotation.z = -flight * LANDING_GAZE_RADIANS;
  joints.Tail1!.rotation.z = -flight * TAIL_LIFT_RADIANS - pitch * TORSO_COUNTER_PITCH;
  for (const leg of LEGS) {
    const from = leg.fore ? a.fore : a.hind, to = leg.fore ? b.fore : b.hind;
    const x = mix(from[0], to[0]) + leg.lead * mix(from[3], to[3]);
    const recovery = leg.lead < 0 && b.at === 1 ? ease : 0;
    placePaw(joints, leg, x, mix(from[1], to[1]) + recovery * SWING_HEIGHT,
      mix(from[2], to[2]) - recovery * SWING_TOE_RADIANS, airborne);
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
    joints.Tail1!.rotation.z = 0;
    if (gait === 'stand' || gait === 'sit') {
      for (const { node } of paws) joints[node]!.rotation.z = 0;
      if (gait === 'stand') poseStand(joints, seconds, phase, WALK_BOB_WORLD_UNITS);
      else poseSit(joints, seconds, phase, WALK_BOB_WORLD_UNITS);
      joints.head!.rotation.z = 0;
      return;
    }
    poseTrot(joints, phase);
  },
  { posesByGait: true },
);
