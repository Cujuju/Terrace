import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Vector3 } from 'three';
import { CTHULHU_SHOULDER_HEIGHT } from './anatomy.ts';

// Height, fore-aft radius and half-width. The same rings carry belly, pectorals, shoulders and neck.
const profile = new CatmullRomCurve3(
  [
    [0, 0, 0],
    [0.9, 0.94, 1.3],
    [2.2, 1.23, 1.68],
    [3.48, 1.32, 2.07],
    [4.45, 1.55, 2.52],
    [5.18, 1.55, 3.15],
    [CTHULHU_SHOULDER_HEIGHT, 1.33, 3.32],
    [6.06, 1.2, 2.99],
    [6.52, 1.02, 1.93],
    [6.98, 1.1, 1.3],
    [7.4, 0.7, 0.93],
    [7.74, 0, 0],
  ].map(([y, r, w]) => new Vector3(y, r, w)),
);
const band = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));

export function cthulhuTorso(sides: number, rings: number): BufferGeometry {
  const positions = [0, 0, 0];
  const indices: number[] = [];
  const top = 1 + sides * (rings - 1);
  const at = (row: number, side: number) => 1 + (row - 1) * sides + (side % sides);
  const { sin, cos, abs } = Math;
  for (let row = 1; row < rings; row++) {
    const { x: y, y: radius, z: width } = profile.getPointAt(row / rings);
    for (let side = 0; side < sides; side++) {
      const angle = (2 * Math.PI * side) / sides;
      const z = sin(angle) * width,
        front = Math.max(0, cos(angle));
      const pec = band(abs(z) - 1.02, 1.03) * band(y - 5.17, 0.74) * front;
      const notch = band(y - 4.73 + 0.33 * abs(z), 0.13) * front;
      const sternum = band(z, 0.22) * band(y - 5.15, 1.21) * front;
      const pleat = 0.055 * sin(8.5 * y - 2.35 * abs(z)) * band(y - 3.45, 1.3) * front;
      const bump = 0.044 * cos(6 * angle + 3 * y) + 0.02 * sin(14 * angle - 6 * y);
      positions.push(radius * cos(angle) + 0.37 * pec - 0.11 * notch - 0.15 * sternum + pleat + bump, y, z);
      const here = at(row, side),
        next = at(row, side + 1);
      if (row === 1) indices.push(0, here, next);
      else {
        const below = at(row - 1, side);
        indices.push(below, here, next, below, next, at(row - 1, side + 1));
      }
      if (row === rings - 1) indices.push(here, top, next);
    }
  }
  positions.push(0, profile.getPoint(1).x, 0);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}
