import { OrganicSurface, ink } from '../../../../client/src/render/organicSurface.ts';
import type { SpeciesModelPool } from './speciesModel.ts';
import type { Group } from 'three';
const { sin, cos, PI, pow, abs } = Math;

export function bisonLocks(pool: SpeciesModelPool, rig: Group, head: Group) {
  const mane = new OrganicSurface(),
    fringe = new OrganicSurface();
  const lock = (points: number[][], r: number, target: OrganicSurface, base: number, tip: number) =>
    target.sweep(
      points,
      (t) => r * (pow(1 - t, 0.67) + 0.19 * sin(PI * t)) + 0.0007,
      (t, n, u) => ink(base, tip, 0.18 + 0.41 * t + 0.12 * cos(u * 4 * PI) + 0.23 * n.y),
      4,
      5,
    );
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; j++) {
      const f = j / 5,
        x = 0.07 + 0.194 * f,
        a = 0.113 + 0.025 * sin(PI * f),
        d = 0.055 + 0.024 * sin(j * 4);
      lock(
        [
          [x, 0.408, s * 0.073],
          [x, 0.337, s * (a - 0.016)],
          [x - 0.015, 0.28, s * (a + 0.006)],
          [x - 0.041 - 0.012 * cos(j * 4), 0.232 - d, s * (a - 0.012)],
        ],
        0.032,
        mane,
        0x201316,
        0x513021,
      );
    }
    for (let j = 0; j < 3; j++) {
      const x = 0.337 + 0.033 * j;
      lock(
        [
          [x, 0.36, s * 0.046],
          [x + 0.019, 0.341, s * 0.086],
          [x + 0.018, 0.274, s * 0.09],
          [x - 0.016, 0.232 - 0.043 * sin(j * 1.42), s * 0.065],
        ],
        0.026,
        fringe,
        0x231519,
        0x563221,
      );
    }
  }
  for (let j = 0; j < 6; j++) {
    const z = (j - 2.5) * 0.024;
    lock(
      [
        [0.387, 0.437, z * 0.77],
        [0.431, 0.426, z],
        [0.449, 0.384 + 0.025 * sin(j * 4), z - 0.006],
        [0.443, 0.352 + 0.014 * cos(j * 7) + (0.018 * abs(z)) / 0.07, z - 0.014],
      ],
      0.021,
      fringe,
      0x2c1817,
      0x674226,
    );
  }
  const material = pool.lambert(0xffffff, { flatShading: false });
  return [rig, head].map((parent, index) => {
    parent.updateWorldMatrix(true, false);
    const geometry = pool.keepGeometry(
      (index === 0 ? mane : fringe).geometry().applyMatrix4(parent.matrixWorld.clone().invert()),
    );
    parent.add(pool.part(geometry, material, 0, 0, 0));
    return geometry;
  });
}
