import { CatmullRomCurve3, Color, Vector3 } from 'three';
import {
  OrganicSurface,
  band,
  ease,
  ink,
  saturate as sat,
} from '../../../client/src/render/organicSurface.ts';
import { CthulhuSkin } from './cthulhuSkin.ts';
import {
  CTHULHU_WING_TIP_HEIGHT,
  CTHULHU_WING_REACH,
  CTHULHU_WING_TRAILING_EDGE,
  CTHULHU_FACE_TENTACLE_COUNT,
} from './anatomy.ts';

const { PI, sin, cos, abs, pow } = Math;

const ridgeColor = (t: number, n: Vector3, u: number) =>
  ink(0x132c31, 0x668b64, 0.27 + 0.34 * n.y + 0.29 * t + 0.09 * sin(29 * t + 5 * u));
const mirror = (side: number) => (path: number[][]) => path.map((p) => [p[0]!, p[1]!, p[2]! * side]);

export function wingGeometry(side: number, part: 'ribs' | 'membrane') {
  const cross = mirror(side);
  const wing = new OrganicSurface();
  const wrist = [-1.32, 9.35, 2.83 * side];
  const elbow = cross([
    [-0.52, 5.09, 1.94],
    [-0.87, 6.36, 1.67],
    [-1.07, 7.14, 1.93],
    [-1.16, 8.48, 2.3],
    [-1.32, 9.35, 2.83],
  ]);
  if (part === 'ribs')
    wing.sweep(
      elbow,
      (t) => 0.17 + 0.53 * (1 - t) + 0.11 * band(t - 0.91, 0.15) - 0.17 * ease(0.93, 1, t),
      ridgeColor,
      13,
      9,
    );
  const fans = [
    [
      [-1.43, 10.15, 3.44],
      [-1.83, 11.02, 4.05],
      [-2.22, CTHULHU_WING_TIP_HEIGHT, 4.25],
    ],
    [
      [-1.61, 10.15, 3.79],
      [-2.13, 10.52, 4.76],
      [-2.64, 10.58, 5.49],
    ],
    [
      [-1.71, 9.65, 4.13],
      [-2.37, 9.65, 5.36],
      [-3.16, 9.23, 6.29],
    ],
    [
      [-1.94, 9.01, 4.36],
      [-2.62, 8.59, 5.6],
      [-3.33, 7.19, CTHULHU_WING_REACH],
    ],
    [
      [-2.07, 8.24, 4.42],
      [-3.08, 7.08, 5.4],
      [-CTHULHU_WING_TRAILING_EDGE, 5.05, 6.34],
    ],
    [
      [-1.16, 8.48, 2.3],
      [-1.07, 7.14, 1.93],
      [-0.57, 5.24, 2.07],
    ],
  ].map((p) => [wrist, ...cross(p)]);
  const paths = fans.map((p) => new CatmullRomCurve3(p.map((v) => new Vector3().fromArray(v))));
  for (let j = 0; j < fans.length - 1; j++) {
    if (part === 'ribs')
      wing.sweep(fans[j]!, (t) => (j === 0 ? 0.22 : 0.145) * pow(1 - t, 0.72) + 0.008, ridgeColor, 11, 7);
    else
      wing.grid(
        11,
        7,
        false,
        (t, u) => {
          const m = sin(u * PI),
            v = t * (1 - m * 0.155 * t * t);
          const at = paths[j]!.getPointAt(v).lerp(paths[j + 1]!.getPointAt(v), u);
          at.x -= m * t * 0.15;
          at.y -= m * t * 0.23;
          const veins = 0.093 * sin(27 * t + u * 5 + sin(11 * u + 12 * t)) + 0.044 * cos(32 * u + 4 * t);
          const colour = ink(0x0d2732, 0x3d7767, 0.15 + 0.36 * t + 0.24 * m + veins);
          colour.lerp(new Color(0x7f965d), 0.36 * ease(0.87, 1, t));
          return wing.vertex(at, colour);
        },
        side === -1,
      );
  }

  return wing.geometry();
}
export function browGeometry() {
  const brow = new OrganicSurface();
  for (const side of [1, -1]) {
    const cross = mirror(side);
    // Brow arches merge with the swept-back crown.
    brow.sweep(
      cross([
        [2.41, 9.14, 0.01],
        [2.54, 9.22, 0.68],
        [2.31, 9.36, 1.22],
        [1.68, 9.48, 1.64],
        [0.78, 9.72, 1.69],
        [-0.39, 9.79, 1.47],
        [-1.23, 10.28, 1.39],
      ]),
      (t) => 0.018 + 0.18 * pow(1 - t, 0.74) + 0.074 * band(t - 0.32, 0.19),
      ridgeColor,
      17,
      8,
    );
    brow.sweep(
      cross([
        [2.63, 8.79, 0.63],
        [2.45, 8.76, 1.04],
        [2.09, 8.84, 1.39],
        [1.28, 9.0, 1.69],
        [0.54, 9.29, 1.81],
      ]),
      (t) => 0.012 + 0.111 * sin(t * PI),
      ridgeColor,
      12,
      7,
    );
  }

  return brow.geometry();
}
export function feelerGeometry(index: number, base: number, tip: number) {
  const skin = new CthulhuSkin();
  const q = (2 * index) / (CTHULHU_FACE_TENTACLE_COUNT - 1) - 1,
    a = abs(q),
    s = q < 0 ? -1 : 1;
  const c = 0.18 * sin(index * 8);
  const coils = [
    [1.73 - 0.52 * a, 8.27, 1.33 * q],
    [2.5 - 0.56 * a, 8.31 - 0.14 * a, 1.39 * q],
    [2.87 - 0.57 * a, 7.77 + 0.12 * a, 1.63 * q],
    [2.87 - 0.46 * a, 7.18 + 0.14 * a, 1.98 * q],
    [2.81 - 0.05 * a, 6.93 + 0.1 * a + c, 2.25 * q],
    [3.12 - 0.01 * a, 6.84 + 0.33 * a + c, 2.4 * q + s * 0.19],
    [3.57, 6.99 + 0.33 * a + c, 2.34 * q + s * 0.1],
    [3.6, 7.26 + 0.34 * a + c, 2.22 * q - s * 0.05],
  ];
  skin.curl(
    coils,
    (t) => 0.024 + (0.35 - 0.054 * a) * pow(1 - t, 0.83),
    (t, n, u) => {
      const mottling = 0.12 * sin(37 * t + 7 * u) * cos(19 * u - 20 * t);
      return ink(0x113039, 0x5e967b, 0.32 + 0.27 * n.x + 0.15 * n.y + 0.19 * t + mottling)
        .lerp(new Color(0xc8b069), 0.57 * sat(-n.y + 0.1) * (0.65 + 0.35 * sin(t * 64)))
        .multiplyScalar(0.29 + 0.71 * ease(0.14, 0.67, t) + 0.23 * n.x * (1 - t));
    },
    base,
    20,
    9,
    tip,
  );

  return skin.geometry();
}
