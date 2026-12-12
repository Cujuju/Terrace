import { Color, MathUtils, Vector3 } from 'three';
import type { RigBlueprint } from '../../../../client/src/render/rigSkin.ts';
import { TWO_PI, type AuthoredSpecies, type SpeciesJoints } from './speciesModel.ts';

const WING_ROOT_BLEND = 3;
const CAUDAL_ROOT_FRACTION = 0.25;
const STALK_ROOT_FRACTION = 0.5;
const BELLY_LIGHT = new Color(0xffedcc);
const BELLY_MIX = 0.68;
const DORSAL_START = 0.08;
const VENTRAL_START = 0.16;
const LIGHT_FROM_ABOVE = 0.36;

export function bindSwimmer(
  skin: RigBlueprint,
  { root, joints }: Pick<AuthoredSpecies, 'root' | 'joints'>,
): void {
  if (!joints.caudal && !joints.wing_port && !joints.lure && !joints.spine0) return;
  const parts = new Map<number, string>();
  root.traverse((node) => parts.set(skin.jointIndex(node), node.name));
  const tail = joints.tail;
  const spine = joints.caudal && tail ? skin.jointIndex(tail) : undefined;
  const hinge = tail?.position.x ?? 0;
  // Install validates this anchor against the full mesh, including fins on separate material surfaces.
  const bladeStart = spine === undefined
    ? hinge
    : MathUtils.lerp(hinge, root.getObjectByName('tail_tip')!.getWorldPosition(new Vector3()).x, CAUDAL_ROOT_FRACTION);
  const ray = joints.wing_port;
  const colour = new Color();
  for (const { geometry } of skin.surfaces) {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const color = geometry.getAttribute('color');
    const skinIndex = geometry.getAttribute('skinIndex');
    const skinWeight = geometry.getAttribute('skinWeight');
    for (let i = 0; i < position.count; i++) {
      const joint = skinIndex.getX(i);
      const part = parts.get(joint)!;
      const x = position.getX(i);
      if (spine !== undefined && x < 0) {
        // The embedded leading edge must follow the spine. Only the free blade swings around the hinge.
        const weight = part === 'caudal'
          ? MathUtils.smoothstep(x, bladeStart, hinge)
          : MathUtils.smoothstep(x / hinge, 0, 1);
        skinIndex.setY(i, spine);
        skinWeight.setXY(i, 1 - weight, weight);
      } else if (ray && part.startsWith('wing_')) {
        const span = Math.abs(position.getZ(i));
        const weight = MathUtils.smoothstep(span, Math.abs(ray.position.z), Math.abs(ray.position.z) * WING_ROOT_BLEND);
        skinIndex.setY(i, skin.jointIndex(joints.rig!));
        skinWeight.setXY(i, weight, 1 - weight);
      } else if (part === 'stalk') {
        const tip = joints.lure!.position.x;
        const weight = MathUtils.smoothstep(x, tip * STALK_ROOT_FRACTION, tip);
        skinIndex.setY(i, skin.jointIndex(joints.lure!));
        skinWeight.setXY(i, 1 - weight, weight);
      }

      // Eel slices retain their original uniform albedo. Other swimmers carry baked pigmentation.
      if (part.startsWith('slice')) {
        const up = normal.getY(i);
        const back = MathUtils.smoothstep(up, DORSAL_START, 1);
        const belly = MathUtils.smoothstep(-up, VENTRAL_START, 1);
        colour.fromBufferAttribute(color, i).multiplyScalar(1 - back * LIGHT_FROM_ABOVE).lerp(BELLY_LIGHT, BELLY_MIX * belly);
        color.setXYZ(i, colour.r, colour.g, colour.b);
      }
    }
  }
}

const TAIL_BASE_LEAD = Math.PI / 3;
const BASE_SWEEP_FRACTION = 0.42;
const GLIDE_PERIOD_STROKES = 3;
const GLIDE_REDUCTION = 0.42;
const PECTORAL_LAG = 0.9;
const PECTORAL_SWEEP = 0.14;
const PECTORAL_REST = 0.55;

export function swim(
  joints: SpeciesJoints, seconds: number, phase: number, hz: number, amplitude: number, counterYaw: number, stiffFins = false,
): void {
  const cycle = seconds * hz * TWO_PI;
  const beat = cycle + phase;
  const glide = (1 + Math.cos(cycle / GLIDE_PERIOD_STROKES + phase)) / 2;
  const effort = amplitude * (1 - GLIDE_REDUCTION * glide * glide);
  const sweep = Math.sin(beat + TAIL_BASE_LEAD) * effort;
  const bend = sweep * BASE_SWEEP_FRACTION;
  const tail = joints.tail!;
  // The spine carries the fin root around the midbody. The fin trails that bend.
  tail.position.z = -tail.position.x * Math.sin(bend);
  tail.rotation.y = bend;
  joints.caudal!.rotation.y = Math.sin(beat) * effort;
  joints.rig!.rotation.y = -sweep * counterYaw;
  if (stiffFins) return;
  const fin = Math.sin(beat - PECTORAL_LAG) * PECTORAL_SWEEP;
  joints.pectoral_starboard!.rotation.x = PECTORAL_REST + fin;
  joints.pectoral_port!.rotation.x = -PECTORAL_REST - fin;
}
