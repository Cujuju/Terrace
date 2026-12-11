import { Color, MathUtils } from 'three';
import type { RigBlueprint } from '../../../../client/src/render/rigSkin.ts';
import { TWO_PI, type AuthoredSpecies, type SpeciesJoints } from './speciesModel.ts';

const GOLD_BACK = new Color(0x996757);
const SLATE_BACK = new Color(0x526785);
const NIGHT_BELLY = new Color(0x465976);
const WING_ROOT_BLEND = 3;
const STALK_ROOT_FRACTION = 0.5;
export type SwimmerPalette = 'gold' | 'slate';
const BELLY_LIGHT = new Color(0xffedcc);
const BELLY_MIX = 0.68;
const DORSAL_START = 0.08;
const VENTRAL_START = 0.16;
const FIN_EDGE_SHADE = 0.48;
const LIGHT_FROM_ABOVE = 0.36;

// The baked skin is in model space. Paint the exposed back and pale underside
// once, retaining the GLB's scales, markings and material batches.
export function bindSwimmer(
  skin: RigBlueprint, { root, joints }: AuthoredSpecies, palette: SwimmerPalette,
): void {
  const parts = new Map<number, string>();
  root.traverse((node) => parts.set(skin.jointIndex(node), node.name));
  const tail = joints.tail;
  const spine = joints.caudal && tail ? skin.jointIndex(tail) : undefined;
  const ray = joints.wing_port;
  const backTint = palette === 'gold' ? GOLD_BACK : SLATE_BACK;
  const bellyTint = joints.lure ? NIGHT_BELLY : BELLY_LIGHT;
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
      if (spine !== undefined && x < 0 && part !== 'caudal') {
        // Progressively couple the rear body and its fins to the moving tail base.
        const weight = MathUtils.smoothstep(x / tail!.position.x, 0, 1);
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

      colour.fromBufferAttribute(color, i);
      if (part === 'body' || part === 'disc' || part.startsWith('slice') || part.startsWith('wing_')) {
        const up = normal.getY(i);
        const back = MathUtils.smoothstep(up, DORSAL_START, 1);
        const belly = MathUtils.smoothstep(-up, VENTRAL_START, 1);
        const light = 1 - back * LIGHT_FROM_ABOVE;
        colour.multiplyScalar(light).lerp(bellyTint, BELLY_MIX * belly);
        if (joints.caudal && tail) {
          colour.r *= 1 - back * (1 - backTint.r);
          colour.g *= 1 - back * (1 - backTint.g);
          colour.b *= 1 - back * (1 - backTint.b);
        }
      } else if (tail && (part === 'caudal' || part === 'dorsal' || part === 'anal')) {
        const edge = Math.abs(position.getY(i));
        colour.multiplyScalar(1 - FIN_EDGE_SHADE * Math.min(1, edge / Math.abs(tail.position.x)));
      }
      color.setXYZ(i, colour.r, colour.g, colour.b);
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
