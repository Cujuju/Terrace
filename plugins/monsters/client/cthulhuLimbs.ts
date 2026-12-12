import { CatmullRomCurve3, Color, Vector3 } from 'three';
import { band, ease } from '../../../client/src/render/organicSurface.ts';
import { CthulhuSkin } from './cthulhuSkin.ts';
import { skinTone } from './cthulhuTorso.ts';
import type { StrokeSlots } from './cthulhuStroke.ts';
import { addExtremities } from './cthulhuExtremities.ts';

const { PI, sin, cos, abs } = Math;

const limbSkin = (t: number, n: Vector3, u: number, p: Vector3) => {
  const lichen = 0.58 + 0.32 * sin(p.y * 10 + abs(p.z) * 11 + p.x * 4) * sin(p.x * 6 + p.y * 12);
  const back = ease(-0.16, 0.81, n.y + 0.47 * n.z * Math.sign(p.z));
  const stroke = 0.5 + 0.5 * cos(31 * u + 1.7 * sin(t * 12));
  const jointShadow = (1 - ease(0.04, 0.3, t)) * (1 - back);
  return skinTone(n, p)
    .lerp(new Color(0x102431), 0.65 * (1 - back) + 0.18 * ease(0.52, 0.88, t))
    .lerp(new Color(0x849165), back * (0.1 + 0.58 * stroke * lichen))
    .lerp(new Color(0x467f7c), 0.31 * ease(0.43, 0.71, t))
    .multiplyScalar(0.75 + 0.43 * stroke - 0.22 * band(t - 0.412, 0.036) - 0.23 * band(t - 0.754, 0.027))
    .multiplyScalar(1 - 0.55 * jointShadow);
};

function blendChain(a: number, b: number, c: number, d: number, t1: number, t2: number) {
  return (t: number): [number, number, number] =>
    t < t1
      ? [a, b, ease(0.0, t1, t)]
      : t < t2
        ? [b, c, ease(t1 + 0.04, t2, t)]
        : [c, d, ease(t2 + 0.025, 0.95, t)];
}
export function limbGeometry(side: number, slots: StrokeSlots) {
  const { root, shoulder, elbow, wrist, hip, knee, heel } = slots;
  const skin = new CthulhuSkin();
  const v = (x: number, y: number, z: number, ...dims: number[]) => [x, y, z * side, ...dims];
  const arm = blendChain(root, shoulder, elbow, wrist, 0.27, 0.6);
  const leg = blendChain(root, hip, knee, heel, 0.225, 0.56);
  const form = (t: number, n: Vector3, p: Vector3) =>
    1 + 0.05 * cos(t * 14 + 5 * abs(p.z) + n.y * 5) + 0.028 * sin(7 * n.x + 3 * n.z * side + 16 * t);
  // Elliptical sections keep the palm flat and the elbows and knees narrow.
  function loft(
    path: number[][],
    ringCount: number,
    sides: number,
    weights: (t: number) => [number, number, number],
  ) {
    const center = new CatmullRomCurve3(path.map((row) => new Vector3().fromArray(row)));
    const radii = new CatmullRomCurve3(path.map((row) => new Vector3(row[3], row[4], 0)));
    const axis = new Vector3(0, 0, 1);
    skin.grid(
      ringCount,
      sides,
      true,
      (t, u) => {
        const p = center.getPoint(t),
          dir = center.getTangent(t),
          r = radii.getPoint(t);
        if (u === 0) {
          axis.addScaledVector(dir, -axis.dot(dir)).normalize();
        }
        const ortho = new Vector3().crossVectors(dir, axis).normalize();
        const a = 2 * PI * u,
          n = axis.clone().multiplyScalar(cos(a)).addScaledVector(ortho, sin(a));
        const size = form(t, n, p);
        p.addScaledVector(axis, size * cos(a) * r.x).addScaledVector(ortho, size * sin(a) * r.y);
        return skin.point(p, limbSkin(t, n, u, p), ...weights(t));
      },
      true,
    );
  }
  loft(
    [
      // Leave room below the lurking waterline for the upstroke and chest rise together.
      v(0.02, 5.54, 1.55, 0.41, 0.62),
      v(0.05, 5.5, 2.31, 0.87, 0.81),
      v(0.18, 5.28, 2.91, 0.93, 0.87),
      v(0.31, 4.89, 3.31, 0.78, 0.79),
      v(0.27, 4.47, 3.57, 0.69, 0.63),
      v(0.22, 4.02, 3.73, 0.57, 0.63),
      v(0.73, 3.95, 3.94, 0.69, 0.79),
      v(1.31, 3.83, 4.03, 0.67, 0.72),
      v(1.94, 3.61, 3.99, 0.54, 0.49),
      v(2.32, 3.46, 3.89, 0.41, 0.405),
      v(2.75, 3.3, 3.76, 0.66, 0.43),
      v(3.11, 3.04, 3.65, 0.72, 0.32),
      v(3.34, 2.94, 3.64, 0.08, 0.06),
    ],
    22,
    11,
    arm,
  );
  loft(
    [
      v(-0.27, 3.78, 0.81, 0.53, 0.61),
      v(-0.19, 3.55, 1.3, 0.91, 0.94),
      v(0.21, 3.22, 1.64, 0.91, 0.96),
      v(0.78, 2.72, 1.89, 0.77, 0.75),
      v(1.14, 2.18, 1.92, 0.61, 0.58),
      v(0.82, 1.81, 2.02, 0.48, 0.55),
      v(0.28, 1.45, 2.16, 0.51, 0.61),
      v(-0.22, 1.08, 2.16, 0.35, 0.39),
      v(-0.25, 0.72, 2.07, 0.29, 0.36),
      v(0.16, 0.48, 2.08, 0.53, 0.37),
      v(0.8, 0.38, 2.16, 0.77, 0.34),
      v(1.04, 0.35, 2.18, 0.18, 0.1),
    ],
    20,
    10,
    leg,
  );

  addExtremities(skin, side, slots);
  return skin.geometry();
}
