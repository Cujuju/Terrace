import { finishRigidParts } from '../../../client/src/render/rigFinish.ts';
import {
  BoxGeometry,
  ConeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SphereGeometry,
  type Bone,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { bakeRig, type RigBlueprint } from '../../../client/src/render/rigSkin.ts';
import { createRigHerd, type RigHerd } from '../../../client/src/render/rigHerd.ts';
import {
  MOVER_GAITS,
  moverGaitIndex,
  type MoverGait,
} from '../../../client/src/plugins/kit/moverGait.ts';
import { applyMoverBodyTilt } from '../../../client/src/plugins/kit/moverBodyTilt.ts';
import { buildHumpback } from './species/humpback.ts';
import { buildBlueWhale } from './species/blueWhale.ts';
import { buildSpermWhale } from './species/spermWhale.ts';
import {
  WHALE_BODIES,
  whaleBodyOf,
  type WhaleBody,
  type WildlifeSizeClass,
  type WildlifeSpecies,
} from '../protocol.ts';
import { modelScaleFor } from './modelScale.ts';
import {
  BIRD_BODY_LENGTH,
  BIRD_BODY_WIDTH,
  BIRD_ENVELOPE,
  BIRD_TAIL_LENGTH,
  BIRD_TAIL_RADIUS,
  BIRD_TAIL_X,
} from './species/bird.ts';
import type { WildlifeGait, AuthoredSpecies, SpeciesModelBuilder, SpeciesModelPool } from './species/speciesModel.ts';
import { bindSwimmer } from './species/swimming.ts';
import { buildFish } from './species/fish.ts';
import { buildGrazer } from './species/grazer.ts';
import { buildWolf } from './species/wolf.ts';
import { buildIbex } from './species/ibex.ts';
import { buildBison } from './species/bison.ts';
import { buildRay } from './species/ray.ts';
import { buildShark } from './species/shark.ts';
import { buildEel } from './species/eel.ts';
import { buildAngelfish } from './species/angelfish.ts';
import { buildDeepsea } from './species/deepsea.ts';

const SPHERE_SEGMENTS = 6;
const SPHERE_RINGS = 4;
const CONE_SEGMENTS = 4;

const BIRD_COLOR = 0x2e3646;

const BIRD_WING_FLAP_HZ = 5.5;

const BIRD_WING_FLAP_RADIANS = 0.7;
const BIRD_BODY_BOB = 0.04;
const BIRD_WING_LENGTH = 0.62;
const BIRD_WING_ROOT_OFFSET = BIRD_WING_LENGTH / 2;

const TWO_PI = Math.PI * 2;

const POSE_SLOTS_PER_HERD = 32;

const WILDLIFE_GAITS: readonly WildlifeGait[] = [...MOVER_GAITS, 'stepUp', 'stepDown'];

interface SpeciesDrawable {
  readonly herd: RigHerd;
  readonly slotGait: Uint8Array;
}

export interface WildlifeModels {
  readonly objects: readonly Object3D[];
  beginFrame(seconds: number): void;
  draw(
    species: WildlifeSpecies,
    sizeClass: WildlifeSizeClass,
    variantSeed: number,
    phase: number,
    gait: WildlifeGait,
    x: number,
    y: number,
    z: number,
    yaw: number,
    holdPose?: boolean,
  ): void;
  endFrame(): void;
  dispose(): void;
}

interface SpeciesRig {
  readonly blueprint: RigBlueprint;
  readonly jointIndices: Readonly<Record<string, number>>;
  readonly rootJoint: number;
}

export function bakeSpecies(authored: Pick<AuthoredSpecies, 'root' | 'joints' | 'finish'>): SpeciesRig {
  const { root, joints, finish } = authored;
  const blueprint = bakeRig(root);
  if (finish) finishRigidParts(root, blueprint, (mesh) => finish(mesh.geometry));
  bindSwimmer(blueprint, authored);
  const jointIndices: Record<string, number> = {};
  for (const [name, node] of Object.entries(joints)) jointIndices[name] = blueprint.jointIndex(node);
  return { blueprint, jointIndices, rootJoint: blueprint.jointIndex(root) };
}

export function createWildlifeModels(instanceCapacity: number): WildlifeModels {
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];

  function keepGeometry<T extends BufferGeometry>(geometry: T): T {
    geometries.push(geometry);
    return geometry;
  }

  function lambert(color: number, options: { flatShading?: boolean } = {}): MeshLambertMaterial {
    const material = new MeshLambertMaterial({ color, flatShading: options.flatShading ?? true });
    materials.push(material);
    return material;
  }

  function unlit(color: number): MeshBasicMaterial {
    const material = new MeshBasicMaterial({ color });
    materials.push(material);
    return material;
  }

  function ellipsoid(length: number, height: number, width: number): SphereGeometry {
    const geometry = new SphereGeometry(0.5, SPHERE_SEGMENTS, SPHERE_RINGS);
    geometry.scale(length, height, width);
    return keepGeometry(geometry);
  }

  const birdMaterial = lambert(BIRD_COLOR);
  const birdBody = ellipsoid(BIRD_BODY_LENGTH, BIRD_ENVELOPE.crownY - BIRD_ENVELOPE.bellyY, BIRD_BODY_WIDTH);
  const birdWing = keepGeometry(new BoxGeometry(0.32, 0.03, BIRD_WING_LENGTH));
  const birdTail = keepGeometry(new ConeGeometry(BIRD_TAIL_RADIUS, BIRD_TAIL_LENGTH, CONE_SEGMENTS));
  birdTail.rotateZ(Math.PI / 2);

  function part(
    geometry: BufferGeometry,
    material: Material,
    x: number,
    y: number,
    z: number,
  ): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    return mesh;
  }

  function rigged(): { root: Group; rig: Group } {
    const root = new Group();
    const rig = new Group();
    root.add(rig);
    return { root, rig };
  }

  const speciesRigs: SpeciesRig[] = [];
  const herds: RigHerd[] = [];

  function herdFor(
    rig: SpeciesRig,
    posesByGait: boolean = false,
    staticGaits: readonly MoverGait[] = [],
    onPose?: (slot: number, gait: WildlifeGait, joints: Readonly<Record<string, Bone>>, rigRoot: Bone) => void,
  ): { herd: RigHerd; joints: Readonly<Record<string, Bone>>; rigRoot: Bone; slotGait: Uint8Array } {
    // Without per-gait variants every gait shares one band, so a static gait would freeze the rest.
    if (staticGaits.length > 0 && !posesByGait) {
      throw new Error('createWildlifeModels: staticGaits needs posesByGait');
    }
    const poseVariants = posesByGait ? WILDLIFE_GAITS.length : 1;
    const slotGait = new Uint8Array(POSE_SLOTS_PER_HERD * poseVariants);
    let joints!: Readonly<Record<string, Bone>>;
    let rigRoot!: Bone;
    const herd = createRigHerd(rig.blueprint, {
      capacity: instanceCapacity,
      poseSlots: POSE_SLOTS_PER_HERD,
      poseVariants,
      staticPoseVariants: staticGaits.map(moverGaitIndex),
      // animate reaches only the named joints; body tilt only the root.
      drivenJoints: [rig.rootJoint, ...Object.values(rig.jointIndices)],
      poseSlot: onPose === undefined ? undefined : (slot) => onPose(slot, WILDLIFE_GAITS[slotGait[slot]!]!, joints, rigRoot),
    });
    speciesRigs.push(rig);
    herds.push(herd);
    const jointMap: Record<string, Bone> = {};
    for (const [name, index] of Object.entries(rig.jointIndices)) {
      jointMap[name] = herd.joints[index]!;
    }
    joints = jointMap;
    rigRoot = herd.joints[rig.rootJoint]!;
    return { herd, joints, rigRoot, slotGait };
  }

  function drawInto(
    drawable: SpeciesDrawable,
    phase: number,
    gait: WildlifeGait,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    holdPose: boolean,
  ): void {
    const herd = drawable.herd;
    const gaitIndex = WILDLIFE_GAITS.indexOf(gait);
    const slot = herd.poseSlotOf(phase, gaitIndex);
    drawable.slotGait[slot] = gaitIndex;
    // Hold: placement refreshes while the pose stays on the last captured slot.
    // Non-held slots defer animation and bone capture until draw, skipping off-screen herds.
    if (!holdPose) herd.requestPose(slot);
    herd.place(slot, x, y, z, yaw, scale);
  }

  const speciesPool: SpeciesModelPool = { keepGeometry, lambert, unlit, part, rigged };

  function speciesDrawable(build: SpeciesModelBuilder): SpeciesDrawable {
    const authored = build(speciesPool);
    const posesByGait = authored.posesByGait === true;
    const rig = bakeSpecies(authored);
    const { herd, slotGait } = herdFor(rig, posesByGait, authored.staticGaits, (slot, gait, joints, rigRoot) => {
      const slotPhase = herd.poseSlotPhase(slot);
      authored.animate(joints, animationSeconds, slotPhase, gait);
      const tiltGait = gait === 'stepUp' || gait === 'stepDown' ? 'walk' : gait;
      applyMoverBodyTilt(rigRoot, tiltGait, animationSeconds, slotPhase, authored.ownsClimbPitch === true);
    });
    return { herd, slotGait };
  }

  const birdRig = (() => {
    const { root, rig } = rigged();
    rig.add(part(birdBody, birdMaterial, 0, 0, 0));
    rig.add(part(birdTail, birdMaterial, BIRD_TAIL_X, 0, 0));

    function wing(sign: number): Group {
      const pivot = new Group();
      pivot.add(part(birdWing, birdMaterial, 0, 0, sign * BIRD_WING_ROOT_OFFSET));
      rig.add(pivot);
      return pivot;
    }
    const leftWing = wing(1);
    const rightWing = wing(-1);
    return bakeSpecies({ root, joints: { rig, leftWing, rightWing } });
  })();

  const fishDrawable = speciesDrawable(buildFish);
  const grazerDrawable = speciesDrawable(buildGrazer);
  const wolfDrawable = speciesDrawable(buildWolf);
  const ibexDrawable = speciesDrawable(buildIbex);
  const bisonDrawable = speciesDrawable(buildBison);
  const rayDrawable = speciesDrawable(buildRay);
  const sharkDrawable = speciesDrawable(buildShark);
  const eelDrawable = speciesDrawable(buildEel);
  const angelfishDrawable = speciesDrawable(buildAngelfish);

  const whaleBuilders: Readonly<Record<WhaleBody, SpeciesModelBuilder>> = {
    humpback: buildHumpback,
    blue: buildBlueWhale,
    sperm: buildSpermWhale,
  };
  const whaleDrawables = Object.fromEntries(
    WHALE_BODIES.map((body) => [body, speciesDrawable(whaleBuilders[body])]),
  ) as Record<WhaleBody, SpeciesDrawable>;

  const deepseaDrawable = speciesDrawable(buildDeepsea);

  const birdDrawable = ((): SpeciesDrawable => {
    const { herd, slotGait } = herdFor(birdRig, false, [], (slot, _gait, joints) => {
      const swing = Math.sin(animationSeconds * BIRD_WING_FLAP_HZ * TWO_PI + herd.poseSlotPhase(slot));
      joints.leftWing!.rotation.x = -swing * BIRD_WING_FLAP_RADIANS;
      joints.rightWing!.rotation.x = swing * BIRD_WING_FLAP_RADIANS;
      joints.rig!.position.y = swing * BIRD_BODY_BOB;
    });
    return { herd, slotGait };
  })();

  function drawableOf(species: WildlifeSpecies, variantSeed: number): SpeciesDrawable {
    switch (species) {
      case 'fish':
        return fishDrawable;
      case 'whale':
        return whaleDrawables[whaleBodyOf(variantSeed)];
      case 'deepsea':
        return deepseaDrawable;
      case 'grazer':
        return grazerDrawable;
      case 'wolf':
        return wolfDrawable;
      case 'ibex':
        return ibexDrawable;
      case 'bison':
        return bisonDrawable;
      case 'ray':
        return rayDrawable;
      case 'shark':
        return sharkDrawable;
      case 'eel':
        return eelDrawable;
      case 'angelfish':
        return angelfishDrawable;
      case 'bird':
        return birdDrawable;
    }
  }

  const objects: Object3D[] = [];
  for (const herd of herds) objects.push(...herd.meshes);

  let animationSeconds = 0;

  return {
    objects,
    beginFrame(seconds) {
      animationSeconds = seconds;
      for (const herd of herds) herd.beginFrame();
    },
    draw(species, sizeClass, variantSeed, phase, gait, x, y, z, yaw, holdPose) {
      drawInto(
        drawableOf(species, variantSeed),
        phase,
        gait,
        x,
        y,
        z,
        yaw,
        modelScaleFor(species, sizeClass, variantSeed),
        holdPose ?? false,
      );
    },
    endFrame() {
      for (const herd of herds) herd.endFrame();
    },
    dispose() {
      for (const herd of herds) herd.dispose();
      herds.length = 0;
      objects.length = 0;
      for (const rig of speciesRigs) rig.blueprint.dispose();
      speciesRigs.length = 0;
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      geometries.length = 0;
      materials.length = 0;
    },
  };
}
