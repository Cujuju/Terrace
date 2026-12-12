import { CatmullRomCurve3, Color, Vector3 } from 'three';
import { band, ease, ink } from '../../../client/src/render/organicSurface.ts';
import type { CthulhuSkin } from './cthulhuSkin.ts';
import type { StrokeSlots } from './cthulhuStroke.ts';

const { PI, sin, cos, abs, pow } = Math;

const extremity = (t: number, n: Vector3, u: number, p: Vector3) => {
  const dry = ink(0x1a3740, 0x527962, 0.45 + 0.38 * n.y + 0.15 * sin(6 * u + 2 * p.y));
  const horn = ink(0x413731, 0xe6ce91, 0.25 + 0.17 * n.y + 0.62 * ease(0.59, 0.98, t));
  return dry
    .multiplyScalar(0.6 + 0.24 * ease(0.07, 0.34, t) + 0.15 * cos(20 * t))
    .lerp(horn, ease(0.6, 0.71, t));
};

export function addExtremities(
  skin: CthulhuSkin,
  side: number,
  { elbow, wrist, grip, knee, heel }: StrokeSlots,
) {
  const v = (x: number, y: number, z: number, ...dims: number[]) => [x, y, z * side, ...dims];
  // Soft folds run out of the palm and end before the keratin tip.
  function fan(digits: number[][][], bone: number, rows: number, base: number, tip = bone) {
    const paths = digits.map((path) => new CatmullRomCurve3(path.map((p) => new Vector3().fromArray(p))));
    for (let i = 0; i < digits.length; i++) {
      skin.curl(
        digits[i]!,
        (t) =>
          0.003 + base * (0.96 + 0.145 * cos(4 * PI * t) + 0.21 * band(t - 0.45, 0.105)) * pow(1 - t, 0.62),
        extremity,
        bone,
        rows,
        6,
        tip,
      );
      if (!i) continue;
      skin.grid(
        2,
        2,
        false,
        (t, u) => {
          const progress = 0.025 + t * (0.658 - 0.088 * sin(u * PI));
          const p = paths[i - 1]!.getPointAt(progress).lerp(paths[i]!.getPointAt(progress), u);
          p.y -= 0.047 * sin(u * PI);
          return skin.point(
            p,
            ink(0x0b2630, 0x3f8173, 0.12 + 0.61 * t),
            bone,
            tip,
            ease(0.21, 0.67, progress),
          );
        },
        side === 1,
      );
    }
  }
  // A continuous fin grows out of the trailing edge of the ulna and calf.
  function fin(root: number[][], edge: number[][], bone: number, rows: number) {
    const ridge = new CatmullRomCurve3(root.map((q) => new Vector3().fromArray(q)));
    const rim = new CatmullRomCurve3(edge.map((q) => new Vector3().fromArray(q)));
    const strand = (t: number, u: number) => {
      const crease = cos(t * 6 * PI);
      const p = ridge.getPoint(t).lerp(rim.getPoint(t), u);
      p.z += side * (0.075 * crease + 0.088 * sin(u * PI)) * u;
      return p;
    };
    for (const reverse of [false, true]) {
      skin.grid(
        rows,
        2,
        false,
        (t, u) => {
          const fold = 0.5 + 0.5 * cos(6 * PI * t);
          const p = strand(t, u);
          p.z += side * (reverse ? -1 : 1) * 0.067 * (1 - u);
          const c = ink(0x0b2930, 0x317463, 0.23 + 0.19 * fold + 0.5 * u);
          c.lerp(new Color(0x9fa460), 0.46 * ease(0.73, 1, u));
          return skin.point(p, c, bone);
        },
        reverse,
      );
    }
    for (const t of [0, 1 / 3, 2 / 3]) {
      const pts = [0, 0.47, 0.83, 1].map((q) => strand(t, q).toArray());
      skin.curl(
        pts,
        (f) => 0.112 * (1 - f) + 0.007,
        (t, n) => ink(0x143531, 0x899b5e, 0.18 + 0.67 * t + 0.29 * n.y),
        bone,
        3,
        5,
      );
    }
  }
  fin(
    [v(0.4, 4.21, 3.95), v(0.91, 4.14, 4.38), v(1.59, 4.03, 4.43), v(2.23, 3.6, 4.04)],
    [
      v(-0.6, 5.13, 4.93),
      v(0.21, 4.64, 4.83),
      v(0.48, 4.67, 4.89),
      v(0.026, 5.35, 5.34),
      v(0.78, 4.7, 5.12),
      v(1.15, 4.5, 5.08),
      v(0.99, 5.01, 5.27),
      v(1.52, 4.24, 4.89),
      v(2.02, 3.81, 4.47),
      v(2.27, 3.63, 4.02),
    ],
    elbow,
    9,
  );
  fin(
    [v(0.54, 1.91, 2.22), v(0.11, 1.69, 2.41), v(-0.17, 1.23, 2.33), v(-0.24, 0.79, 2.17)],
    [
      v(-0.72, 2.66, 2.76),
      v(-0.61, 2.12, 2.69),
      v(-0.62, 2.04, 2.75),
      v(-1.1, 2.21, 2.86),
      v(-0.89, 1.66, 2.69),
      v(-0.86, 1.58, 2.72),
      v(-1.09, 1.48, 2.84),
      v(-0.73, 1.1, 2.53),
      v(-0.52, 0.96, 2.37),
      v(-0.24, 0.79, 2.17),
    ],
    knee,
    9,
  );
  const hand = [];
  for (let j = 0; j < 4; j++) {
    const a = j - 1.5,
      z = 3.65 + 0.37 * a,
      s = 0.23 * a,
      l = [0.04, 0.395, 0.2, -0.19][j]!;
    hand.push([
      v(2.69, 3.29, z),
      v(3.19 + l * 0.38, 3.08, z + s * 0.29),
      v(3.67 + l, 2.84, z + s),
      v(3.92 + l, 2.49, z + s),
      v(4.01 + l, 2.18, z + s * 0.96),
      v(3.74 + l, 1.94 + 0.09 * abs(a), z + s * 0.8),
    ]);
  }
  fan(hand, wrist, 9, 0.242, grip);
  skin.curl(
    [
      v(2.48, 3.33, 3.48),
      v(2.61, 3.14, 2.98),
      v(2.91, 2.87, 2.6),
      v(3.18, 2.54, 2.48),
      v(3.25, 2.22, 2.6),
      v(3.11, 2.12, 2.74),
    ],
    (t) => 0.004 + 0.323 * pow(1 - t, 0.79),
    extremity,
    wrist,
    8,
    6,
  );
  const foot = [];
  for (let j = 0; j < 3; j++) {
    const a = j - 1,
      z = 2.16 + a * 0.48,
      l = [0.02, 0.24, -0.05][j]!;
    foot.push([
      v(0.45, 0.39, z),
      v(0.96, 0.32, z + a * 0.09),
      v(1.48 + l, 0.31, z + a * 0.2),
      v(1.95 + l, 0.31, z + a * 0.4),
      v(2.11 + l, 0.064, z + a * 0.46),
    ]);
  }
  fan(foot, heel, 7, 0.332);
}
