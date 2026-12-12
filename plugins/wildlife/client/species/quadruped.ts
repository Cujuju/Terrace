import type { MoverGait } from '../../../../client/src/plugins/kit/moverGait.ts';
import { TWO_PI, type SpeciesJoints } from './speciesModel.ts';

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

export function poseAttention(joints: SpeciesJoints, seconds: number, phase: number, gait: MoverGait): void {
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
  readonly hind: number;
  readonly lift: number;
}

const LEAP_CYCLE: readonly LeapKey[] = [
  { at: 0, fore: 0.35, hind: -0.25, lift: 0 },
  { at: 0.2, fore: 0.15, hind: -0.1, lift: -1 },
  { at: 0.42, fore: 1.5, hind: -0.95, lift: 2.4 },
  { at: 0.7, fore: 1, hind: -0.35, lift: 3 },
  { at: 1, fore: 0.35, hind: -0.25, lift: 0 },
];

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

interface BoundKey {
  readonly at: number;
  readonly fore: number;
  readonly hind: number;
  readonly lift: number;
  /** Body pitch, nose up positive: rising bound, then falling bound. */
  readonly risePitch: number;
  readonly dropPitch: number;
}

// Gather, drive off the hind legs, tuck, reach, absorb. Pitch follows the arc, capped.
// Matching start and end keys make progress 1 wrapping to 0 seamless.
const BOUND_KEYS: readonly BoundKey[] = [
  { at: 0, fore: 0.25, hind: 0.3, lift: -2, risePitch: 0, dropPitch: 0 },
  { at: 0.14, fore: 1.3, hind: -1.0, lift: 0.5, risePitch: 0.6, dropPitch: 0.15 },
  { at: 0.5, fore: 1.45, hind: 0.55, lift: 1, risePitch: 0.2, dropPitch: -0.2 },
  { at: 0.84, fore: 0.35, hind: -0.35, lift: 0.5, risePitch: -0.15, dropPitch: -0.55 },
  { at: 1, fore: 0.25, hind: 0.3, lift: -2, risePitch: 0, dropPitch: 0 },
];

/** Pose one leap at `progress` (0 take-off, 1 landing). The rig joint carries the arc's pitch. */
export function poseBound(
  joints: SpeciesJoints,
  progress: number,
  descending: boolean,
  bobAmplitude: number,
): void {
  const u = Math.min(1, Math.max(0, progress));
  let previous = BOUND_KEYS[0]!;
  let next = BOUND_KEYS[BOUND_KEYS.length - 1]!;
  for (let i = 1; i < BOUND_KEYS.length; i++) {
    if (u <= BOUND_KEYS[i]!.at) {
      previous = BOUND_KEYS[i - 1]!;
      next = BOUND_KEYS[i]!;
      break;
    }
  }
  const span = next.at - previous.at;
  const t = span <= 0 ? 0 : smoothstep((u - previous.at) / span);
  const mix = (from: number, to: number): number => from + (to - from) * t;
  const fore = mix(previous.fore, next.fore);
  const hind = mix(previous.hind, next.hind);
  joints.foreLeft!.rotation.z = fore;
  joints.foreRight!.rotation.z = fore;
  joints.hindLeft!.rotation.z = hind;
  joints.hindRight!.rotation.z = hind;
  joints.rig!.position.y = mix(previous.lift, next.lift) * bobAmplitude;
  joints.rig!.rotation.z = descending
    ? mix(previous.dropPitch, next.dropPitch)
    : mix(previous.risePitch, next.risePitch);
}

const FALL_FLAIL_HZ = 4;
const FALL_LEG_SPLAY_RADIANS = 0.7;
const FALL_FLAIL_RADIANS = 0.35;

export function poseLeap(
  joints: SpeciesJoints,
  seconds: number,
  phase: number,
  bobAmplitude: number,
  secondsPerLeap: number,
): void {
  const cycles = seconds / secondsPerLeap + phase / TWO_PI;
  const u = cycles - Math.floor(cycles);

  let previous = LEAP_CYCLE[0]!;
  let next = LEAP_CYCLE[LEAP_CYCLE.length - 1]!;
  for (let i = 1; i < LEAP_CYCLE.length; i++) {
    if (u <= LEAP_CYCLE[i]!.at) {
      previous = LEAP_CYCLE[i - 1]!;
      next = LEAP_CYCLE[i]!;
      break;
    }
  }
  const span = next.at - previous.at;
  const t = span <= 0 ? 0 : smoothstep((u - previous.at) / span);
  const fore = previous.fore + (next.fore - previous.fore) * t;
  const hind = previous.hind + (next.hind - previous.hind) * t;
  const lift = previous.lift + (next.lift - previous.lift) * t;

  joints.foreLeft!.rotation.z = fore;
  joints.foreRight!.rotation.z = fore;
  joints.hindLeft!.rotation.z = hind;
  joints.hindRight!.rotation.z = hind;
  joints.rig!.position.y = lift * bobAmplitude;
}

export function poseFall(joints: SpeciesJoints, seconds: number, phase: number): void {
  const flail = Math.sin(seconds * FALL_FLAIL_HZ * TWO_PI + phase) * FALL_FLAIL_RADIANS;
  joints.foreLeft!.rotation.z = FALL_LEG_SPLAY_RADIANS + flail;
  joints.foreRight!.rotation.z = FALL_LEG_SPLAY_RADIANS - flail;
  joints.hindLeft!.rotation.z = -FALL_LEG_SPLAY_RADIANS - flail;
  joints.hindRight!.rotation.z = -FALL_LEG_SPLAY_RADIANS + flail;
  joints.rig!.position.y = 0;
}
