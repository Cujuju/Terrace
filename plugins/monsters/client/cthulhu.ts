import { cthulhuTorso } from './cthulhuTorso.ts';
import { finishRigidParts } from '../../../client/src/render/rigFinish.ts';
import { crownFinish, eyeFinish } from './seaSkin.ts';
import { irisFinish, seaEyeDetail } from './seaEyes.ts';
import { bakeRig, instantiateRig } from '../../../client/src/render/rigSkin.ts';
import {
  Bone,
  Color,
  Group,
  Mesh,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
} from 'three';
import { browGeometry, feelerGeometry, wingGeometry } from './cthulhuFan.ts';
import { limbGeometry } from './cthulhuLimbs.ts';
import { mapStroke, strokeBones, swim } from './cthulhuStroke.ts';
import {
  CTHULHU_BREATH_HZ,
  CTHULHU_BREATH_RISE,
  CTHULHU_BREATH_ROLL_RADIANS,
  CTHULHU_EYE_BULGE,
  CTHULHU_EYE_COLOR,
  CTHULHU_EYE_EMISSIVE,
  CTHULHU_EYE_FORWARD,
  CTHULHU_EYE_HEIGHT,
  CTHULHU_EYE_OFFSET,
  CTHULHU_EYE_RADIUS,
  CTHULHU_FACE_TENTACLE_COUNT,
  CTHULHU_HEAD_BROW_SLOPE,
  CTHULHU_HEAD_CENTER_HEIGHT,
  CTHULHU_HEAD_COLOR,
  CTHULHU_HEAD_FORWARD,
  CTHULHU_HEAD_HEIGHT,
  CTHULHU_HEAD_LENGTH,
  CTHULHU_HEAD_MUZZLE_TAPER,
  CTHULHU_HEAD_WIDTH,
  CTHULHU_HEAD_WRINKLE_DEPTH,
  CTHULHU_SHADE_FREQUENCY,
  CTHULHU_SHADE_VARIATION,
  CTHULHU_SHOULDER_HEIGHT,
  CTHULHU_TENTACLE_BEND_RADIANS,
  CTHULHU_TENTACLE_CURL_VARIATION,
  CTHULHU_TENTACLE_DRIFT,
  CTHULHU_TENTACLE_FAN_RADIANS,
  CTHULHU_TENTACLE_MIN_CURL_RADIANS,
  CTHULHU_TENTACLE_PHASE_STEP,
  CTHULHU_TENTACLE_PITCH_RADIANS,
  CTHULHU_TENTACLE_ROOT_FORWARD,
  CTHULHU_TENTACLE_ROOT_HEIGHT,
  CTHULHU_TENTACLE_SWAY_HZ,
  CTHULHU_TENTACLE_SWAY_RADIANS,
  CTHULHU_TENTACLE_UPPER_CURL_RADIANS,
  CTHULHU_TENTACLE_UPPER_LENGTH,
  CTHULHU_WING_BACKSET,
  CTHULHU_WING_OFFSET,
  CTHULHU_WRINKLE_FREQUENCY,
} from './anatomy.ts';
import {
  NOISE_CHANNEL_TENTACLE,
  TWO_PI,
  curlArc,
  ellipsoid,
  organicNoise,
  type ModelWorkshop,
  type MonsterModel,
  type SkinFinish,
} from './geometry.ts';

const WING_BREATH_LAG = Math.PI / 3;
const WING_FOLD_RADIANS = 0.12;
const FEELER_REACH_RADIANS = 0.21;
const CHIN_SPAN = CTHULHU_HEAD_WIDTH * 0.48;
const HEAD_SPHERE_SEGMENTS_BASE = 12;
const HEAD_SPHERE_RINGS_BASE = 8;
const EYE_SPHERE_SEGMENTS_BASE = 4;
const EYE_SPHERE_RINGS_BASE = 3;
function cthulhuSkin(wrinkleDepth: number): SkinFinish {
  return {
    wrinkleDepth,
    wrinkleFrequency: CTHULHU_WRINKLE_FREQUENCY,
    shadeVariation: CTHULHU_SHADE_VARIATION,
    shadeFrequency: CTHULHU_SHADE_FREQUENCY,
  };
}

export function createCthulhuFactory(workshop: ModelWorkshop): () => MonsterModel {
  const { segments, keepGeometry, lambert, organicSurface, templateSurface } = workshop;
  const skin = lambert(0xffffff);
  const membraneMaterial = lambert(0xffffff, { doubleSided: true });
  const headMaterial = lambert(CTHULHU_HEAD_COLOR);
  const eyeMaterial = lambert(CTHULHU_EYE_COLOR, {
    emissive: CTHULHU_EYE_EMISSIVE,
    shaded: false,
  });
  const headHalfLength = CTHULHU_HEAD_LENGTH / 2;
  const headHalfHeight = CTHULHU_HEAD_HEIGHT / 2;
  const headHalfWidth = CTHULHU_HEAD_WIDTH / 2;
  const headCenter = new Vector3(CTHULHU_HEAD_FORWARD, CTHULHU_HEAD_CENTER_HEIGHT, 0);

  interface HeadSculpt {
    readonly vertical: number;
    readonly lateral: number;
  }

  function headSculpt(u: number, above: boolean): HeadSculpt {
    const front = Math.max(0, u);
    const muzzle = 1 - CTHULHU_HEAD_MUZZLE_TAPER * front * front;
    const brow = above ? 1 - CTHULHU_HEAD_BROW_SLOPE * front * front : 1;
    return { vertical: muzzle * brow, lateral: muzzle };
  }

  function buildHeadGeometry(): BufferGeometry {
    const skull = ellipsoid(
      CTHULHU_HEAD_LENGTH,
      CTHULHU_HEAD_HEIGHT,
      CTHULHU_HEAD_WIDTH,
      segments(HEAD_SPHERE_SEGMENTS_BASE),
      segments(HEAD_SPHERE_RINGS_BASE),
    );
    const position = skull.getAttribute('position');
    for (let index = 0; index < position.count; index++) {
      const x = position.getX(index);
      const y = position.getY(index);
      const sculpt = headSculpt(x / headHalfLength, y > 0);
      position.setXYZ(index, x, y * sculpt.vertical, position.getZ(index) * sculpt.lateral);
    }
    skull.translate(headCenter.x, headCenter.y, headCenter.z);
    return skull;
  }

  const headGeometry = organicSurface([buildHeadGeometry()], cthulhuSkin(CTHULHU_HEAD_WRINKLE_DEPTH));

  function eyePosition(side: number): Vector3 {
    const direction = new Vector3(
      (CTHULHU_EYE_FORWARD - headCenter.x) / headHalfLength,
      (CTHULHU_EYE_HEIGHT - headCenter.y) / headHalfHeight,
      (side * CTHULHU_EYE_OFFSET) / headHalfWidth,
    ).normalize();
    const sculpt = headSculpt(direction.x, direction.y > 0);
    const surface = new Vector3(
      direction.x * headHalfLength,
      direction.y * headHalfHeight * sculpt.vertical,
      direction.z * headHalfWidth * sculpt.lateral,
    );
    const outward = new Vector3(
      surface.x / (headHalfLength * headHalfLength),
      surface.y / (headHalfHeight * headHalfHeight),
      surface.z / (headHalfWidth * headHalfWidth),
    ).normalize();
    return surface.add(headCenter).addScaledVector(outward, CTHULHU_EYE_RADIUS * CTHULHU_EYE_BULGE);
  }

  const { detail: eyeDetail, pupil } = seaEyeDetail(workshop, CTHULHU_EYE_RADIUS);
  const eyeGeometry = keepGeometry(
    new SphereGeometry(
      CTHULHU_EYE_RADIUS,
      segments(EYE_SPHERE_SEGMENTS_BASE),
      segments(EYE_SPHERE_RINGS_BASE),
    ),
  );

  const root = new Group(),
    rig = new Group();
  root.add(rig);
  rig.add(
    new Mesh(templateSurface('cthulhu/body', cthulhuTorso), skin),
    new Mesh(headGeometry, headMaterial),
    new Mesh(templateSurface('cthulhu/brow', browGeometry), skin),
  );
  const skeletons: Skeleton[] = [];
  function bind(geometry: BufferGeometry, bones: Bone[]) {
    rig.add(bones[0]!);
    const mesh = new SkinnedMesh(geometry, skin);
    rig.add(mesh);
    bones[0]!.updateWorldMatrix(true, true);
    const skeleton = new Skeleton(bones);
    mesh.bind(skeleton);
    skeletons.push(skeleton);
  }

  function createTentacle(index: number) {
    const variation = organicNoise(index, 0, 0, NOISE_CHANNEL_TENTACLE);
    const upperCurve = curlArc(
      CTHULHU_TENTACLE_UPPER_LENGTH,
      CTHULHU_TENTACLE_UPPER_CURL_RADIANS * (1 + variation * CTHULHU_TENTACLE_CURL_VARIATION),
      CTHULHU_TENTACLE_DRIFT * variation,
      CTHULHU_TENTACLE_MIN_CURL_RADIANS,
    );
    const root = new Bone();
    const gaps = Math.max(1, CTHULHU_FACE_TENTACLE_COUNT - 1);
    const offset = index / gaps - 0.5;
    const spread = -offset * CTHULHU_TENTACLE_FAN_RADIANS;
    root.position.set(CTHULHU_TENTACLE_ROOT_FORWARD, CTHULHU_TENTACLE_ROOT_HEIGHT, offset * CHIN_SPAN);
    root.rotation.set(spread, 0, CTHULHU_TENTACLE_PITCH_RADIANS);

    const mid = new Bone();
    upperCurve.getPointAt(1, mid.position);
    mid.rotation.z = -CTHULHU_TENTACLE_BEND_RADIANS;
    root.add(mid);
    const bones = [root, mid];
    bind(
      templateSurface('cthulhu/feeler/' + index, () =>
        feelerGeometry(index, bones.indexOf(root), bones.indexOf(mid)),
      ),
      bones,
    );
    return { root, mid, restFan: spread, phase: index * CTHULHU_TENTACLE_PHASE_STEP };
  }
  const tentacles = Array.from({ length: CTHULHU_FACE_TENTACLE_COUNT }, (_, i) => createTentacle(i));
  const sides = [1, -1];
  const strokes = sides.map((side) => {
    const joints = strokeBones(side);
    const bones: Bone[] = [];
    const slots = mapStroke(joints, (bone) => bones.push(bone) - 1);
    bind(
      templateSurface('cthulhu/limbs/' + side, () => limbGeometry(side, slots)),
      bones,
    );
    return { joints, side };
  });
  const wings = sides.map((side) => {
    const membrane = templateSurface('cthulhu/membrane/' + side, () => wingGeometry(side, 'membrane'));
    const ribs = templateSurface('cthulhu/ribs/' + side, () => wingGeometry(side, 'ribs'));
    const shoulder = new Group();
    shoulder.position.set(-CTHULHU_WING_BACKSET, CTHULHU_SHOULDER_HEIGHT, side * CTHULHU_WING_OFFSET);
    for (const mesh of [new Mesh(membrane, membraneMaterial), new Mesh(ribs, skin)]) {
      mesh.position.copy(shoulder.position).negate();
      shoulder.add(mesh);
    }
    rig.add(shoulder);
    return shoulder;
  });

  for (const side of sides) {
    const position = eyePosition(side);
    const eye = new Mesh(eyeGeometry, eyeMaterial);
    eye.position.copy(position);
    rig.add(eye, eyeDetail(position, headCenter));
  }
  const eyeCenter = eyePosition(1).sub(headCenter);
  const iris = irisFinish(eyeMaterial, new Color(0xbce369), Math.atan2(eyeCenter.z, eyeCenter.x));

  const blueprint = workshop.keepRig(bakeRig(root));
  for (const skeleton of skeletons) skeleton.dispose();
  finishRigidParts(root, blueprint, ({ material }) => {
    if (material === eyeMaterial) return eyeFinish(iris);
    if (material === pupil) return eyeFinish();
    if (material === headMaterial) return crownFinish;
  });
  const strokeJoints = strokes.map(({ joints, side }) => ({
    joints: mapStroke(joints, blueprint.jointIndex),
    side,
  }));
  const rigJoint = blueprint.jointIndex(rig);
  const wingJoints = wings.map((wing) => blueprint.jointIndex(wing));
  const tentacleJoints = tentacles.map((tentacle) => ({
    root: blueprint.jointIndex(tentacle.root),
    mid: blueprint.jointIndex(tentacle.mid),
    restFan: tentacle.restFan,
    phase: tentacle.phase,
  }));

  return function createCthulhu(): MonsterModel {
    const instance = instantiateRig(blueprint);
    const rig = instance.joints[rigJoint]!;
    const wings = wingJoints.map((index) => instance.joints[index]!);
    const tentacles = tentacleJoints.map((joint) => ({
      root: instance.joints[joint.root]!,
      mid: instance.joints[joint.mid]!,
      restFan: joint.restFan,
      phase: joint.phase,
    }));

    const limbs = strokeJoints.map(({ joints, side }) => ({
      joints: mapStroke(joints, (i) => instance.joints[i]!),
      side,
    }));
    return {
      root: instance.root,
      animate(seconds, phase) {
        for (const limb of limbs) swim(limb.joints, limb.side, seconds);
        const cycle = seconds * CTHULHU_BREATH_HZ * TWO_PI + phase;
        const breath = Math.sin(cycle);
        // Fold the raised fans inward on the exhale.
        const fold = ((1 - Math.sin(cycle - WING_BREATH_LAG)) * WING_FOLD_RADIANS) / 2;
        wings[0]!.rotation.x = -fold;
        wings[1]!.rotation.x = fold;
        rig.position.y = breath * CTHULHU_BREATH_RISE;
        rig.rotation.z = breath * CTHULHU_BREATH_ROLL_RADIANS;

        for (const tentacle of tentacles) {
          const wave = seconds * CTHULHU_TENTACLE_SWAY_HZ * TWO_PI + phase + tentacle.phase;
          tentacle.root.rotation.z = CTHULHU_TENTACLE_PITCH_RADIANS + Math.cos(wave) * FEELER_REACH_RADIANS;
          tentacle.root.rotation.x = tentacle.restFan + Math.sin(wave) * CTHULHU_TENTACLE_SWAY_RADIANS;
          tentacle.mid.rotation.z =
            -CTHULHU_TENTACLE_BEND_RADIANS + Math.sin(wave - 1) * CTHULHU_TENTACLE_SWAY_RADIANS * 0.6;
        }
      },
      dispose(): void {
        instance.dispose();
      },
    };
  };
}
