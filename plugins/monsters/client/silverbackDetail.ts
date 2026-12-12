import { Color, Vector3 } from 'three';
import {
  OrganicSurface,
  band,
  ease,
  ink,
  saturate as sat,
} from '../../../client/src/render/organicSurface.ts';
import type { VertexFinish } from '../../../client/src/render/rigFinish.ts';
import { YETI_TOTAL_HEIGHT, type YetiSurface } from './yeti-anatomy.ts';
const { sin, cos, PI, pow, abs } = Math;
const tau = 2 * PI;
const tint = (hex: number) => new Color(hex);
type Point = [number, number, number];
// Silverback landmarks in the 0.75-unit bind pose, before shoulder swing or neck rotation.
const scale = YETI_TOTAL_HEIGHT / 0.75;
export type SilverbackDetail = 'hand' | 'face' | 'mane' | 'arm';
export function silverbackDetail(side: number, part: SilverbackDetail, layer = 0) {
  const surface = new OrganicSurface();
  function muscle([x, y, z]: Point, [a, b, c]: Point, color: number, steps = 9, arc = 14) {
    surface.grid(steps, arc, true, (t, s) => {
      const f = sin(t * PI),
        h = -cos(t * PI);
      const p = new Vector3(x + a * f * cos(s * tau), y + b * h, z + c * f * sin(s * tau));
      surface.vertex(p, tint(color).multiplyScalar(0.83 + 0.28 * h));
    });
  }
  const cross = (path: Point[]) => path.map(([x, y, z]) => [x, y, z * side]);
  const at = (x: number, y: number, z: number): Point => [x, y, side * z];

  if (part === 'hand') {
    // Broad hands with a curled first joint and an opposing thumb.
    muscle(at(0.39, 0.036, 0.264), [0.074, 0.046, 0.069], 0x353440);
    const finger = (t: number, n: Vector3) =>
      ink(0x171520, 0x594e4c, 0.31 + 0.28 * n.y + 0.22 * band(t - 0.46, 0.21) - 0.19 * abs(n.z));
    for (let j = 0; j < 4; j++) {
      const z = 0.221 + j * 0.028;
      const reach = 0.464 - 0.008 * abs(j - 1.6);
      surface.sweep(
        cross([
          [0.395, 0.048, z],
          [reach - 0.018, 0.044, z],
          [reach, 0.025, z],
          [reach - 0.004, 0.012, z],
          [reach - 0.026, 0.012, z],
        ]),
        (t) => 0.001 + 0.018 * pow(1 - t, 0.48) + 0.002 * band(t - 0.56, 0.15),
        finger,
        9,
        7,
      );
    }
    surface.sweep(
      cross([
        [0.378, 0.048, 0.242],
        [0.411, 0.042, 0.202],
        [0.434, 0.033, 0.186],
        [0.448, 0.014, 0.207],
      ]),
      (t) => 0.002 + 0.025 * pow(1 - t, 0.51),
      finger,
      8,
      7,
    );
  } else if (part === 'face') {
    const brow = (t: number, n: Vector3) => ink(0x152032, 0x56647c, 0.36 + 0.31 * n.y + 0.21 * sat(n.x));
    surface.sweep(
      cross([
        [0.325, 0.637, 0.001],
        [0.343, 0.632, 0.019],
        [0.344, 0.641, 0.044],
        [0.322, 0.645, 0.063],
        [0.303, 0.626, 0.078],
      ]),
      (t) => 0.002 + 0.009 * sin(PI * t),
      brow,
      10,
      8,
    );
    surface.sweep(
      cross([
        [0.325, 0.597, 0.015],
        [0.336, 0.596, 0.038],
        [0.329, 0.604, 0.057],
        [0.296, 0.62, 0.068],
      ]),
      (t) => 0.001 + 0.005 * sin(PI * t),
      brow,
      8,
      7,
    );
    muscle(at(0.384, 0.583, 0.014), [0.005, 0.007, 0.007], 0x12131a, 6, 7);
    muscle(at(0.346, 0.612, 0.033), [0.003, 0.006, 0.005], 0x131d2c, 6, 7);
    surface.sweep(
      cross([
        [0.355, 0.542, 0.029],
        [0.373, 0.547, 0.031],
        [0.38, 0.555, 0.032],
        [0.381, 0.566, 0.029],
      ]),
      (t) => 0.0006 + 0.007 * pow(1 - t, 0.67),
      (t, n) => ink(0xa99579, 0xede0bf, t + 0.18 * n.y),
      8,
      7,
    );
  } else {
    function tuft(points: Point[], base: number, depth: number) {
      surface.sweep(
        cross(points),
        (t) => base * (0.45 * (1 - t) + 0.72 * pow(sin(PI * pow(t, 0.7)), 0.9)) + 0.0005 + layer * 0.0027,
        (t, n, s, p) => {
          const warmth = 0xd6e3ea;
          const light =
            0.065 + 0.63 * ease(0.19, 0.62, p.y) + 0.13 * n.y + 0.08 * t + 0.14 * cos(tau * s * 2);
          return ink(0x22314b, warmth, light);
        },
        layer ? 4 : 6,
        layer ? 5 : 7,
        (p, t) => {
          p.z -= side * base * 0.18 * sin(t * PI);
          p.y -= depth * t * t + layer * 0.001;
        },
      );
    }
    if (part === 'mane') {
      for (let j = 0; j < 4; j++) {
        const u = j / 3;
        tuft(
          [
            [0.226 + 0.033 * u, 0.652, 0.05],
            [0.254 + 0.037 * u, 0.622, 0.083],
            [0.266 + 0.041 * u, 0.563, 0.102],
            [0.238 + 0.065 * u, 0.508, 0.128 - 0.042 * u],
          ],
          0.027,
          0.048 * sin(u * PI),
        );
      }
      tuft(
        [
          [0.3, 0.636, 0.001],
          [0.307, 0.654, 0.049],
          [0.281, 0.67, 0.069],
          [0.227, 0.673, 0.082],
        ],
        0.028,
        -0.007,
      );
    } else {
      for (let j = 0; j < 6; j++) {
        const u = j / 5,
          a = -0.95 + u * 2.7,
          az = sin(a),
          x = cos(a),
          d = 0.119 + 0.014 * sin(j * 9);
        const point = (r: number, h: number, fall: number): Point => [
          0.164 + x * r - 0.033 * fall,
          h,
          0.191 + az * r + 0.011 * fall,
        ];
        tuft(
          [
            point(0.04, 0.617, 0),
            point(0.112, 0.567, 0.2),
            point(d + 0.004, 0.507, 0.5),
            point(0.139 + 0.018 * cos(7 * j), 0.428, 1),
          ],
          0.041 + 0.009 * sin(j * 5),
          0.05 * abs(sin(j * 4.2)),
        );
      }
      for (let j = 0; j < 3; j++) {
        const x = 0.197 + 0.044 * j,
          y = 0.34 - 0.069 * j;
        tuft(
          [
            [x, y, 0.245],
            [x + 0.026, y - 0.032, 0.299],
            [x + 0.035, y - 0.078, 0.311],
            [x + 0.014, y - 0.129, 0.32 + 0.015 * cos(j * 4)],
          ],
          0.032,
          0.017,
        );
      }
    }
  }
  return surface.geometry().scale(scale, scale, scale);
}

export function silverbackFinish(head: boolean, surface: YetiSurface | 'detail'): VertexFinish {
  return (p, _normal, rgb) => {
    p.divideScalar(scale);
    const { x, y } = p,
      z = abs(p.z);
    if (head) {
      const face = surface !== 'coat';
      const s = face ? 1 : ease(0.18, 0.3, x);
      const push = (x - 0.26) * 0.14 + 0.016;
      p.y += s * (0.015 + (x - 0.26) * 0.35 + (y - 0.59) * 0.18);
      p.x += s * (push - 0.23 * (y - 0.59));
      p.z *= 1 + 0.34 * s;
      if (surface === 'eye' || surface === 'glint') {
        p.x += 0.004;
        p.y += 0.21 * (z - 0.032) + 0.001;
        p.z *= 1.03;
      }
      if (surface === 'face') {
        const browShadow = band(y - 0.614, 0.019) * band(z - 0.033, 0.031);
        rgb.lerp(tint(0x556b78), 0.46 * band(y - 0.565, 0.039)).multiplyScalar(1 - 0.42 * browShadow);
        if (x >= 0.343) rgb.lerp(tint(0x554a4b), 0.41 * band(y - 0.57, 0.022));
      }
      if ((surface === 'face' || surface === 'detail') && z < 0.04 && y > 0.63)
        rgb.lerp(tint(0x808da1), 0.84 * ease(0.63, 0.66, y));
    } else {
      const wave = 0.44 * sin(x * 43 + z * 48 + 3 * sin(y * 21)) + 0.28 * cos(x * 83 - y * 41 + z * 71);
      const ridge = ease(0.16, 0.29, z) * ease(0.3, 0.55, y);
      p.z *= 1 + ridge * (0.073 + 0.064 * wave);
      p.y += 0.036 * ridge * wave;
      if (surface === 'saddle') rgb.lerp(tint(0x95a7ba), 0.58);
      rgb.multiplyScalar(0.95 + wave * 0.11);
    }
    p.multiplyScalar(scale);
  };
}
