import {
  KRAKEN_ARM_CREST_HEIGHT,
  KRAKEN_ARM_CREST_REACH,
  KRAKEN_ARM_DRIFT,
  KRAKEN_ARM_LENGTH_VARIATION,
  KRAKEN_ARM_PHASE_STEP,
  KRAKEN_ARM_ROOT_HEIGHT,
  KRAKEN_ARM_ROOT_REACH,
  KRAKEN_ARM_WAVE_HZ,
  KRAKEN_ARM_WAVE_RADIANS,
  KRAKEN_EYE_BULGE,
  KRAKEN_EYE_COLOR,
  KRAKEN_EYE_EMISSIVE,
  KRAKEN_EYE_FORWARD,
  KRAKEN_EYE_HEIGHT,
  KRAKEN_EYE_OFFSET,
  KRAKEN_EYE_RADIUS,
  KRAKEN_HEAD_CENTER_HEIGHT,
  KRAKEN_HEAD_HEIGHT,
  KRAKEN_HEAD_LENGTH,
  KRAKEN_HEAD_WIDTH,
  KRAKEN_LIMB_COUNT,
  KRAKEN_LIMB_STEP_RADIANS,
  KRAKEN_PULSE_HZ,
  KRAKEN_PULSE_RISE,
  KRAKEN_PULSE_SWELL,
  KRAKEN_TENTACLE_COUNT,
  KRAKEN_TENTACLE_CREST_HEIGHT,
  KRAKEN_TENTACLE_CREST_REACH,
} from './kraken-anatomy.ts';
import { finishRigidParts } from '../../../client/src/render/rigFinish.ts';
import { irisFinish } from './seaEyes.ts';
import { bakeRig, instantiateRig } from '../../../client/src/render/rigSkin.ts';
import {
  Color,
  Group,
  Mesh,
  SphereGeometry,
  Vector3,
  Float32BufferAttribute,
  type BufferGeometry,
} from 'three';
import {
  NOISE_CHANNEL_TENTACLE,
  TWO_PI,
  organicNoise,
  type ModelWorkshop,
  type MonsterModel,
} from './geometry.ts';
import { headSkin, limbSkin, mantleSkin } from './krakenSkin.ts';
const EYE_SPHERE_SEGMENTS_BASE = 4;
const EYE_SPHERE_RINGS_BASE = 3;
const WRIST_LAG = Math.PI / 2;
const WRIST_CURL_RADIANS = 0.56;
const ARM_LIFT_RADIANS = 0.18;
function isTentacleIndex(index: number): boolean {
  const half = KRAKEN_TENTACLE_COUNT / 2;
  return index < half || index >= KRAKEN_LIMB_COUNT - half;
}

export function createKrakenFactory(workshop: ModelWorkshop): () => MonsterModel {
  const { segments, keepGeometry, lambert, templateSurface } = workshop;
  const skinMaterial = lambert(0xffffff);
  const eyeMaterial = lambert(KRAKEN_EYE_COLOR, {
    emissive: KRAKEN_EYE_EMISSIVE,
    shaded: false,
  });
  const headHalfLength = KRAKEN_HEAD_LENGTH / 2;
  const headHalfHeight = KRAKEN_HEAD_HEIGHT / 2;
  const headHalfWidth = KRAKEN_HEAD_WIDTH / 2;
  const headCenter = new Vector3(0, KRAKEN_HEAD_CENTER_HEIGHT, 0);

  function eyePosition(side: number): Vector3 {
    const direction = new Vector3(
      (KRAKEN_EYE_FORWARD - headCenter.x) / headHalfLength,
      (KRAKEN_EYE_HEIGHT - headCenter.y) / headHalfHeight,
      (side * KRAKEN_EYE_OFFSET) / headHalfWidth,
    ).normalize();
    const surface = new Vector3(
      direction.x * headHalfLength,
      direction.y * headHalfHeight,
      direction.z * headHalfWidth,
    );
    const outward = new Vector3(
      surface.x / (headHalfLength * headHalfLength),
      surface.y / (headHalfHeight * headHalfHeight),
      surface.z / (headHalfWidth * headHalfWidth),
    ).normalize();
    return surface.add(headCenter).addScaledVector(outward, KRAKEN_EYE_RADIUS * KRAKEN_EYE_BULGE);
  }

  const eyeGeometry = keepGeometry(
    new SphereGeometry(
      KRAKEN_EYE_RADIUS,
      segments(EYE_SPHERE_SEGMENTS_BASE),
      segments(EYE_SPHERE_RINGS_BASE),
    ),
  );

  function createLimb(index: number) {
    const tentacle = isTentacleIndex(index);
    const bearing = new Group();
    bearing.rotation.y = (index + 0.5) * KRAKEN_LIMB_STEP_RADIANS;
    const joint = new Group();
    joint.position.set(KRAKEN_ARM_ROOT_REACH, KRAKEN_ARM_ROOT_HEIGHT, 0);
    const wrist = new Group();
    const wobble = 0.5 + 0.5 * organicNoise(index, 0, 0, NOISE_CHANNEL_TENTACLE);
    const scale = 1 - wobble * KRAKEN_ARM_LENGTH_VARIATION;
    const drift = KRAKEN_ARM_DRIFT * organicNoise(0, index, 0, NOISE_CHANNEL_TENTACLE);

    wrist.position.set(
      ((tentacle ? KRAKEN_TENTACLE_CREST_REACH : KRAKEN_ARM_CREST_REACH) - KRAKEN_ARM_ROOT_REACH) * scale,
      ((tentacle ? KRAKEN_TENTACLE_CREST_HEIGHT : KRAKEN_ARM_CREST_HEIGHT) - KRAKEN_ARM_ROOT_HEIGHT) * scale,
      drift,
    );

    const geometry = templateSurface('kraken/limb/' + index, () => limbSkin(index, tentacle));
    const skin = new Mesh(geometry, skinMaterial);
    bearing.add(joint);
    joint.add(skin, wrist);
    // Author all paths in one frame, then rotate each about its radial hinge.
    joint.updateWorldMatrix(true, false);
    skin.applyMatrix4(joint.matrixWorld.clone().invert());
    return { bearing, joint, wrist, skin };
  }
  const root = new Group(),
    body = new Group();
  function rigidSkin(key: string, build: () => BufferGeometry) {
    const geometry = templateSurface(key, build);
    geometry.setAttribute(
      'wrist',
      new Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count), 1),
    );
    return new Mesh(geometry, skinMaterial);
  }
  const hood = rigidSkin('kraken/mantle', mantleSkin);
  root.add(body);
  body.add(hood, rigidSkin('kraken/head', headSkin));
  for (const side of [-1, 1]) {
    const eye = new Mesh(eyeGeometry, eyeMaterial);
    eye.position.copy(eyePosition(side));
    body.add(eye);
  }
  const limbJoints = Array.from({ length: KRAKEN_LIMB_COUNT }, (_, index) => createLimb(index));
  for (const limb of limbJoints) body.add(limb.bearing);
  const eyeCenter = eyePosition(1).sub(headCenter);
  const iris = irisFinish(eyeMaterial, new Color(0xffac24), Math.atan2(eyeCenter.z, eyeCenter.x));
  const blueprint = workshop.keepRig(bakeRig(root));
  finishRigidParts(root, blueprint, ({ material }) => {
    if (material === eyeMaterial) return iris;
  });
  const rigJoint = blueprint.jointIndex(body);
  const mantleJoint = blueprint.jointIndex(hood);
  const limbJointIndices = limbJoints.map(({ joint, wrist }) => ({
    arm: blueprint.jointIndex(joint),
    wrist: blueprint.jointIndex(wrist),
  }));

  // Carry arc-length weights through batching so curled tips and their suckers stay together.
  const wrists = new Map(
    limbJoints.map(({ skin, wrist }) => [blueprint.jointIndex(skin), blueprint.jointIndex(wrist)]),
  );
  for (const { geometry } of blueprint.surfaces) {
    const blend = geometry.getAttribute('wrist');
    if (!blend) continue;
    const indices = geometry.getAttribute('skinIndex');
    const weights = geometry.getAttribute('skinWeight');
    for (let i = 0; i < blend.count; i++) {
      const wrist = wrists.get(indices.getX(i));
      if (wrist === undefined) continue;
      const weight = blend.getX(i);
      indices.setY(i, wrist);
      weights.setXY(i, 1 - weight, weight);
    }
    geometry.deleteAttribute('wrist');
  }

  return function createKraken(): MonsterModel {
    const instance = instantiateRig(blueprint);
    const rig = instance.joints[rigJoint]!;
    const mantle = instance.joints[mantleJoint]!;
    const limbs = limbJointIndices.map((index, ordinal) => ({
      joint: instance.joints[index.arm]!,
      wrist: instance.joints[index.wrist]!,
      reachesDown: isTentacleIndex(ordinal),
      phase: ordinal * KRAKEN_ARM_PHASE_STEP,
    }));

    return {
      root: instance.root,
      animate(seconds, phase) {
        const pulse = Math.sin(seconds * KRAKEN_PULSE_HZ * TWO_PI + phase);
        rig.position.y = pulse * KRAKEN_PULSE_RISE;
        mantle.scale.set(1, 1 + pulse * KRAKEN_PULSE_SWELL, 1 + pulse * KRAKEN_PULSE_SWELL);

        for (const limb of limbs) {
          const wave = seconds * KRAKEN_ARM_WAVE_HZ * TWO_PI + phase + limb.phase;
          limb.joint.rotation.z = Math.cos(wave) * ARM_LIFT_RADIANS;
          const curl = Math.cos(wave - WRIST_LAG);
          // The long feeding tentacles coil under the head on recovery.
          limb.wrist.rotation.z = (limb.reachesDown ? (curl - 1) / 2 : curl) * WRIST_CURL_RADIANS;
          limb.joint.rotation.y = Math.sin(wave) * KRAKEN_ARM_WAVE_RADIANS;
        }
      },
      dispose(): void {
        instance.dispose();
      },
    };
  };
}
