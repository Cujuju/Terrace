import {
  krakenMantleRadiusAt,
  KRAKEN_LIMB_COUNT,
  KRAKEN_LIMB_STEP_RADIANS,
  KRAKEN_MANTLE_RADIUS,
  KRAKEN_MANTLE_ROOT_BACKSET,
  KRAKEN_MANTLE_ROOT_HEIGHT,
  KRAKEN_MANTLE_TIP_BACKSET,
  KRAKEN_MANTLE_TIP_HEIGHT,
} from './kraken-anatomy.ts';
import { CatmullRomCurve3, Color, Float32BufferAttribute, Vector3 } from 'three';
import {
  OrganicSurface,
  band,
  ease,
  ink,
  saturate as sat,
} from '../../../client/src/render/organicSurface.ts';

const { sin, cos, abs, pow, PI } = Math;
const tau = 2 * PI;
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const tint = (hex: number) => new Color(hex);
const plum = 0x44223e,
  shadow = 0x200f2d,
  red = 0x77345a,
  peach = 0xf8b881,
  violet = 0x753756;

export function mantleSkin() {
  const skin = new OrganicSurface();
  // Long dorsal muscle fades into a scalloped flame-shaped mantle.
  const mantle = (t: number, a: number) => {
    const bulge = krakenMantleRadiusAt(t) / KRAKEN_MANTLE_RADIUS,
      ridge = 1 + 0.082 * cos(7 * a + 0.67 * sin(6 * t)) + 0.015 * cos(22 * a + 5 * t);
    return V(
      -KRAKEN_MANTLE_ROOT_BACKSET -
        (KRAKEN_MANTLE_TIP_BACKSET - KRAKEN_MANTLE_ROOT_BACKSET) * t +
        0.42 * bulge * cos(a),
      KRAKEN_MANTLE_ROOT_HEIGHT +
        (KRAKEN_MANTLE_TIP_HEIGHT - KRAKEN_MANTLE_ROOT_HEIGHT) * t +
        1.13 * bulge * cos(a) * ridge,
      KRAKEN_MANTLE_RADIUS * bulge * sin(a) * ridge,
    );
  };
  skin.grid(24, 24, true, (t, u) => {
    const a = tau * u,
      p = mantle(t, a);
    const vein = cos(6 * a + 0.8 * sin(6 * t));
    const spots = pow(sat(0.35 + 0.55 * sin(61 * t + 6 * a) * cos(a * 13 + sin(t * 17))), 3);
    const col = ink(plum, red, 0.27 + vein * 0.14 + 0.39 * t + 0.13 * sin(19 * t + 2 * cos(a * 5)));
    col
      .lerp(tint(peach), 0.16 * spots + 0.065 * pow(sat(cos(3 * a + 5 * t)), 7))
      .multiplyScalar((0.74 + 0.41 * sat(cos(a))) * (0.49 + 0.51 * ease(0.04, 0.38, t)));
    skin.vertex(p, col);
  });
  for (const side of [-1, 1]) {
    // Curved side fins flatten toward their trailing edges.
    skin.grid(
      19,
      4,
      false,
      (s, f) => {
        const t = 0.22 + 0.779 * s,
          a = side * (PI / 2 - 0.04);
        const p = mantle(t, a),
          size = (0.46 + 0.37 * s) * pow(sin(s * PI), 0.65);
        p.z += side * (size * f - 0.1);
        p.x -= 0.27 * f * size;
        p.y += size * f * (0.52 + 0.16 * sin(s * 27) - f * 0.25);
        const color = ink(0x37163d, 0xcf6661, 0.07 + 0.18 * sin(s * 45) + 0.45 * f);
        skin.vertex(p, color.multiplyScalar(0.53 + 0.47 * ease(0, 0.65, f)));
      },
      side === -1,
    );
  }
  return skin.geometry();
}
export function headSkin() {
  const head = new OrganicSurface();
  head.grid(18, 28, true, (t, u) => {
    const a = tau * u,
      rad = sin(PI * t),
      y = 1.09 - 1.13 * cos(PI * t);
    const p = V(1.36 * rad * cos(a), y, 1.49 * rad * sin(a));
    const hood = band(abs(p.z) - 0.96, 0.52) * sat(p.x * 1.2);
    p.y +=
      0.26 * hood +
      0.12 * cos(a * 6) * rad * rad -
      0.18 * band(a - PI, 1) * rad +
      0.1 * rad * band(t - 0.76, 0.13);
    p.x += 0.13 * sin(PI * t) * cos(a * 3) - 0.11 * rad * band(t - 0.7, 0.19);
    const skin = ink(
      shadow,
      violet,
      0.31 + 0.42 * t + rad * (0.23 * cos(7 * a + 2 * t) + 0.23 * sin(23 * t + 3 * a)),
    );
    const socketShadow = hood * band(p.y - 1.2, 0.48);
    const mantleShadow = ease(0.34, 1.28, -p.x);
    head.vertex(p, skin.multiplyScalar(1 - 0.62 * socketShadow - 0.52 * mantleShadow));
  });
  for (const side of [-1, 1]) {
    const socket = [0.955, 1.185, 1.22 * side],
      axis = V(0.615, 0, side * 0.788),
      right = V(0.788, 0, -side * 0.615);
    // Recessed pupil and a brow rising behind the eye.
    const at = (t: number, h: number, f: number) =>
      V()
        .fromArray(socket)
        .addScaledVector(right, t)
        .addScaledVector(axis, f)
        .add(V(0, h, 0))
        .toArray();
    head.sweep(
      [
        at(-0.74, 0.24, -0.29),
        at(-0.48, 0.24, 0.09),
        at(-0.16, 0.345, 0.24),
        at(0.22, 0.286, 0.3),
        at(0.55, 0.09, -0.21),
      ],
      (t) => 0.028 + 0.13 * sin(PI * t),
      (t, n) => ink(0x21142c, 0xa65658, 0.31 + n.y * 0.48 + 0.12 * sin(t * 20)),
      10,
      7,
    );
    head.sweep(
      [at(-0.41, -0.05, 0), at(-0.24, -0.24, 0.18), at(0.12, -0.24, 0.24), at(0.43, -0.039, -0.01)],
      (t) => 0.038 + 0.062 * sin(PI * t),
      (t, n) => ink(0x33152d, 0x8c4349, 0.49 + 0.45 * n.y),
      8,
      6,
    );
    head.sweep(
      [
        at(-0.37, 0.0, 0.19),
        at(-0.17, 0.072, 0.395),
        at(0.06, 0.061, 0.43),
        at(0.26, 0.091, 0.337),
        at(0.355, 0.075, 0.165),
      ],
      (t) => 0.004 + 0.07 * pow(sin(t * PI), 0.52),
      () => tint(0x110d18),
      9,
      6,
    );
  }

  return head.geometry();
}
export function limbSkin(ordinal: number, tentacle: boolean) {
  const limb = new OrganicSurface();
  const blend: number[] = [];
  const wristWeight = (t: number) => ease(0.21, 0.67, t);
  const sign = ordinal < KRAKEN_LIMB_COUNT / 2 ? -1 : 1;
  const a = (ordinal + 0.5) * KRAKEN_LIMB_STEP_RADIANS;
  const radial = (d: number, y: number, q: number) => [cos(a) * d + sin(a) * q, y, -sin(a) * d + cos(a) * q];
  const s = ordinal % 2 === 0 ? 1 : -1,
    h = 0.25 * sin(7 * ordinal) - (ordinal === 1 || ordinal === KRAKEN_LIMB_COUNT - 2 ? 0.17 : 0);
  const path = tentacle
    ? [
        [0.62, 0.83, 0.18 * sign],
        [1.36, 1.06, sign * 0.24],
        [1.94, 1.27, sign * 0.48],
        [2.42, 1.52, sign * 0.79],
        [2.82, 1.73, sign * 1.1],
        [3.03, 1.54, sign * 1.38],
        [2.87, 1.22, sign * 1.54],
        [2.61, 1.2, sign * 1.38],
      ]
    : [
        radial(0.74, 0.73, 0),
        radial(1.38, 0.86, 0.08 * s),
        radial(1.98, 1.01 + h, 0.28 * s),
        radial(2.64, 1.23 + h, 0.11 * s),
        radial(2.96, 1.06 + h, -0.36 * s),
        radial(2.9, 0.81 + h, -0.78 * s),
        radial(2.63, 0.54, -0.95 * s),
      ];
  const radius = (t: number) =>
    tentacle ? 0.266 * (1 - t) + 0.042 + 0.064 * band(t - 0.8, 0.072) : 0.43 * pow(1 - t, 0.88) + 0.026;
  limb.sweep(
    path,
    radius,
    (t, n, u) => {
      const under = tentacle ? sat(-n.z * sign * 1.3) : sat(-n.y * 1.45);
      const pattern = sin(t * 47) * cos(u * 13) + 0.25 * sin(70 * t + 19 * u);
      const col = ink(plum, red, 0.17 + 0.59 * t + 0.17 * pattern + 0.15 * n.y);
      col.lerp(tint(0xf5aa84), under * (0.61 + 0.18 * cos(t * 56)) + 0.13 * band(n.y - 0.44, 0.13));
      blend.push(wristWeight(t));
      return col.multiplyScalar(0.51 + 0.49 * ease(0, 0.38, t));
    },
    tentacle ? 24 : 17,
    tentacle ? 10 : 8,
  );
  if (tentacle) {
    const path3 = new CatmullRomCurve3(path.map((p) => V().fromArray(p)));
    for (let j = 0; j < 9; j++) {
      const t = 0.18 + 0.057 * j,
        center = path3.getPointAt(t),
        dir = path3.getTangentAt(t);
      const down = V(0, 0, -sign)
        .addScaledVector(dir, sign * dir.z)
        .normalize();
      const side = V().crossVectors(dir, down).normalize(),
        r = radius(t);
      limb.grid(
        2,
        6,
        true,
        (q, u) => {
          const origin = center.clone().addScaledVector(down, r * (q === 0 ? 0.79 : q === 0.5 ? 1.24 : 1.17)),
            w = r * (q === 0 ? 0.42 : q === 0.5 ? 0.39 : 0.02);
          origin.addScaledVector(dir, w * sin(u * tau)).addScaledVector(side, w * cos(u * tau));
          blend.push(wristWeight(t));
          limb.vertex(origin, tint(q === 0 ? 0x962c46 : q === 0.5 ? 0xffca94 : 0x8b3546));
        },
        true,
      );
    }
  }

  const geometry = limb.geometry();
  geometry.setAttribute('wrist', new Float32BufferAttribute(blend, 1));
  return geometry;
}
