import { CatmullRomCurve3, Color, Vector3 } from 'three';
import {
  OrganicSurface,
  band,
  ease,
  ink,
  saturate as sat,
} from '../../../client/src/render/organicSurface.ts';
import { CTHULHU_BODY_WRINKLE_DEPTH } from './anatomy.ts';

const { PI, sin, cos, abs } = Math;

export const skinTone = (n: Vector3, p: Vector3) => {
  const r =
    sin(p.y * 6 + abs(p.z) * 3 + p.x * 4) * cos(p.z * 8 + 2 * sin(p.x * 3)) + 0.6 * cos(p.x * 11 - p.y * 7);
  const light = 0.34 + 0.25 * sat(n.x) + 0.27 * n.y + 0.107 * r + 0.11 * ease(2, 5, p.y);
  return ink(0x103137, 0x4a826b, light).multiplyScalar(
    0.65 + 0.4 * ease(0, 6, p.y) + 0.17 * cos(4 * p.y + 4 * abs(p.z)) * sin(4 * p.x + 1.6 * p.y),
  );
};

export function cthulhuTorso() {
  const torso = new OrganicSurface();
  // Trunk tapers above the thighs. Shoulder mass continues into the collar.
  const breast = new CatmullRomCurve3(
    [
      [3.02, 0.08, 0.02],
      [3.21, 0.81, 0.92],
      [3.54, 1.13, 1.63],
      [4.1, 1.22, 1.68],
      [4.73, 1.42, 2.24],
      [5.49, 1.58, 2.83],
      [5.96, 1.32, 2.86],
      [6.42, 1.23, 2.02],
      [6.91, 1.3, 1.32],
      [7.54, 0.55, 0.84],
      [7.73, 0.03, 0.04],
    ].map((v) => new Vector3().fromArray(v)),
  );
  torso.grid(18, 28, true, (t, u) => {
    const a = 2 * PI * u,
      { x: y, y: r, z: w } = breast.getPointAt(t);
    const z = sin(a) * w,
      f = cos(a),
      front = sat(f),
      side = abs(z);
    const pec = 0.37 * band(side - 1.12, 0.83) * band(y - 5.48, 0.58);
    const clavicle = 0.21 * band(y - 6.13 + 0.19 * side, 0.24);
    const rib = 0.14 * band(y - 4.75 + 0.21 * side, 0.14);
    const belly =
      CTHULHU_BODY_WRINKLE_DEPTH * cos(9 * y + 1.3 * side) * band(side - 0.62, 0.48) * band(y - 4.27, 0.75);
    const p = new Vector3(
      -0.33 + 0.37 * t + r * f + (pec + clavicle - rib + belly - 0.16 * band(z, 0.18)) * front,
      y,
      z,
    );
    const colour = skinTone(new Vector3(f, 0.24, sin(a)), p);
    const chinShadow = band(y - 6.45, 0.72) * band(z, 1.83);
    const armShadow = band(side - 2.02, 0.59) * band(y - 5.26, 1.03);
    colour.multiplyScalar(1 - 0.65 * chinShadow - 0.39 * armShadow);
    colour.multiplyScalar(0.84 + pec * 0.61 - rib * 0.89 + belly * 0.64);
    return torso.vertex(p, colour);
  });

  return torso.geometry();
}
