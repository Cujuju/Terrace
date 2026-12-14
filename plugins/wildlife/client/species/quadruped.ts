import { TWO_PI, type SpeciesJoints, type WildlifeGait } from './speciesModel.ts';

export const QUADRUPED_RIG = {
  rigidified: true,
  joints: [
    'rig', 'foreLeft', 'foreRight', 'hindLeft', 'hindRight', 'Neck1', 'head', 'Tail1',
    'FrontLowerLegL', 'FrontLowerLegR', 'BackLowerLegL', 'BackLowerLegR',
  ],
  parentJoint: {
    head: 'Neck1', FrontLowerLegL: 'foreLeft', FrontLowerLegR: 'foreRight',
    BackLowerLegL: 'hindLeft', BackLowerLegR: 'hindRight',
  },
  adopt: [
    { node: 'IKFrontLegL', under: 'FrontLowerLegL' },
    { node: 'IKFrontLegR', under: 'FrontLowerLegR' },
    { node: 'IKBackLegL', under: 'BackLowerLegL' },
    { node: 'IKBackLegR', under: 'BackLowerLegR' },
  ],
} as const;

const FORE_FLEX = -0.55;
const HOCK_FLEX = 0.38;
const SWING_CLEARANCE = 0.10;
const SCAN_HZ = 0.18;
const SCAN_RADIANS = 0.28;
const TAIL_SWEEP = 0.25;
const TAIL_FLICK_HZ = 0.7;

export function poseAttention(joints: SpeciesJoints, seconds: number, phase: number, gait: WildlifeGait): void {
  const resting = gait === 'stand' || gait === 'sit';
  const glance = seconds * SCAN_HZ * TWO_PI + phase;
  joints.head!.rotation.y = resting ? SCAN_RADIANS * Math.sin(glance) : 0;
  if (joints.Tail1) {
    joints.Tail1.rotation.y = TAIL_SWEEP * Math.sin(seconds * TAIL_FLICK_HZ * TWO_PI + phase);
    joints.Neck1!.rotation.z = resting ? -SCAN_RADIANS * (1 - Math.cos(glance)) : 0;
  }
  if (gait === 'walk') return;
  for (const leg of LEGS) {
    joints[leg.hip]!.scale.y = 1;
    joints[leg.knee]!.rotation.z = 0;
  }
}

const LEGS = [
  { hip: 'foreLeft', knee: 'FrontLowerLegL', fore: true, side: 1 },
  { hip: 'foreRight', knee: 'FrontLowerLegR', fore: true, side: -1 },
  { hip: 'hindLeft', knee: 'BackLowerLegL', fore: false, side: 1 },
  { hip: 'hindRight', knee: 'BackLowerLegR', fore: false, side: -1 },
] as const;

export function poseWalk(
  joints: SpeciesJoints, beat: number, swingRadians: number, bobAmplitude: number, trot = false,
): void {
  const rig = joints.rig!;
  const sin = Math.sin(beat);
  const cos = Math.cos(beat);
  const rise = sin * sin * bobAmplitude;
  rig.position.y = rise;
  // The hind foot leads its forefoot by a quarter cycle in a walk, half in a trot.
  const hindSwing = trot ? -sin : cos;
  const hindLift = trot ? -cos : -sin;
  for (const leg of LEGS) {
    const hip = joints[leg.hip]!;
    const knee = joints[leg.knee]!;
    const swing = leg.side * (leg.fore ? sin : hindSwing) * swingRadians;
    const lift = Math.max(0, leg.side * (leg.fore ? cos : hindLift)) ** 2;
    const flex = lift * (leg.fore ? FORE_FLEX : HOCK_FLEX);
    // Flex only on recovery. Compensate the stance leg for the rising shoulder.
    knee.rotation.z = flex;
    hip.rotation.z = swing - flex / 2;
    hip.scale.y = (1 + rise / (hip.position.y * rig.scale.y) - SWING_CLEARANCE * lift) / Math.cos(swing);
  }
}

const REST_BREATH_HZ = 0.25;

const BREATH_TO_BOB_RATIO = 1 / 3;

const SIT_TUCK_RADIANS = 1.2;

function breath(seconds: number, phase: number, bobAmplitude: number): number {
  const cycle = (1 - Math.cos(seconds * REST_BREATH_HZ * TWO_PI + phase)) / 2;
  return cycle * bobAmplitude * BREATH_TO_BOB_RATIO;
}

export function poseStand(
  joints: SpeciesJoints,
  seconds: number,
  phase: number,
  bobAmplitude: number,
): void {
  joints.foreLeft!.rotation.z = 0;
  joints.foreRight!.rotation.z = 0;
  joints.hindLeft!.rotation.z = 0;
  joints.hindRight!.rotation.z = 0;
  joints.rig!.position.y = breath(seconds, phase, bobAmplitude);
}

export function poseSit(
  joints: SpeciesJoints,
  seconds: number,
  phase: number,
  bobAmplitude: number,
): void {
  joints.foreLeft!.rotation.z = SIT_TUCK_RADIANS;
  joints.foreRight!.rotation.z = SIT_TUCK_RADIANS;
  joints.hindLeft!.rotation.z = SIT_TUCK_RADIANS;
  joints.hindRight!.rotation.z = SIT_TUCK_RADIANS;
  const hipY = Math.min(joints.foreLeft!.position.y, joints.hindLeft!.position.y);
  const drop = hipY * (1 - Math.cos(SIT_TUCK_RADIANS)) * joints.rig!.scale.y;
  joints.rig!.position.y = -drop + breath(seconds, phase, bobAmplitude);
}

interface LeapKey {
  readonly at: number;
  readonly fore: number;
  readonly knee: number;
  readonly hind: number;
  readonly hock: number;
  readonly lift: number;
  readonly risePitch: number;
  readonly dropPitch: number;
}

// +X is forward. Knees fold the forefeet back, hocks draw the hind feet forward.
// The flight path supplies all lift. Only compress on contact, including when the pose slots wrap.
const GATHER = { fore: 0.22, knee: -0.45, hind: 0.3, hock: 0.06, lift: -0.7, risePitch: 0, dropPitch: 0 };
const BOUND_KEYS: readonly LeapKey[] = [
  { at: 0, ...GATHER },
  { at: 0.18, fore: 0.87, knee: -1.88, hind: -0.36, hock: 0.1, lift: 0, risePitch: 0.4, dropPitch: 0.06 },
  { at: 0.5, fore: 0.85, knee: -1.51, hind: 0.43, hock: 0.55, lift: 0, risePitch: 0.21, dropPitch: -0.14 },
  { at: 0.68, fore: 0.69, knee: -0.65, hind: 0.92, hock: 0.26, lift: 0, risePitch: 0.08, dropPitch: -0.25 },
  { at: 0.86, fore: 0.46, knee: -0.18, hind: 0.84, hock: 0.16, lift: 0, risePitch: -0.06, dropPitch: -0.3 },
  { at: 1, ...GATHER },
];

/** Walked steps use travel progress. A server climb keeps its own timing. */
export function poseStep(
  joints: SpeciesJoints, phase: number, gait: WildlifeGait, bob: number, headPitch = 0, flexScale = 1,
): boolean {
  joints.rig!.rotation.z = 0;
  if (gait !== 'stepUp' && gait !== 'stepDown') return false;
  joints.head!.rotation.z = headPitch;
  poseBound(joints, phase / TWO_PI, bob, gait === 'stepUp' ? 'climb' : 'descend', flexScale);
  return true;
}

export function poseBound(
  joints: SpeciesJoints,
  progress: number,
  bobAmplitude: number,
  pitchGait?: 'climb' | 'descend',
  flexScale = 1,
): void {
  const u = Math.min(1, Math.max(0, progress));
  let index = 1;
  while (u > BOUND_KEYS[index]!.at) index++;
  const previous = BOUND_KEYS[index - 1]!;
  const next = BOUND_KEYS[index]!;
  const t = (u - previous.at) / (next.at - previous.at);
  const eased = t * t * (3 - 2 * t);
  const mix = (from: number, to: number): number => from + (to - from) * eased;

  const fore = mix(previous.fore, next.fore);
  const knee = mix(previous.knee, next.knee);
  const hind = mix(previous.hind, next.hind);
  const hock = mix(previous.hock, next.hock);
  for (const leg of LEGS) {
    joints[leg.hip]!.rotation.z = (leg.fore ? fore : hind) * flexScale;
    joints[leg.knee]!.rotation.z = (leg.fore ? knee : hock) * flexScale;
  }
  joints.rig!.position.y = mix(previous.lift, next.lift) * bobAmplitude;
  const pitch = pitchGait === 'descend' ? 'dropPitch' : 'risePitch';
  joints.rig!.rotation.z = pitchGait === undefined ? 0 : mix(previous[pitch], next[pitch]) * flexScale;
}

const FALL_FLAIL_HZ = 4;
const FALL_LEG_SPLAY_RADIANS = 0.7;
const FALL_FLAIL_RADIANS = 0.35;

export function poseFall(joints: SpeciesJoints, seconds: number, phase: number): void {
  const flail = Math.sin(seconds * FALL_FLAIL_HZ * TWO_PI + phase) * FALL_FLAIL_RADIANS;
  joints.foreLeft!.rotation.z = FALL_LEG_SPLAY_RADIANS + flail;
  joints.foreRight!.rotation.z = FALL_LEG_SPLAY_RADIANS - flail;
  joints.hindLeft!.rotation.z = -FALL_LEG_SPLAY_RADIANS - flail;
  joints.hindRight!.rotation.z = -FALL_LEG_SPLAY_RADIANS + flail;
  joints.rig!.position.y = 0;
}
