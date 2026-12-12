import { Color, MathUtils } from 'three';
import type { VertexFinish } from '../../../client/src/render/rigFinish.ts';
import { band, ease, saturate } from '../../../client/src/render/organicSurface.ts';
const { sin, cos, hypot, abs } = Math;
const { smoothstep } = MathUtils;
const crownGreen = new Color(0x508366);
const flutedGreen = new Color(0x638662);
export const crownFinish: VertexFinish = (p, _n, rgb) => {
  const { x, y } = p,
    z = abs(p.z);
  const ridge =
    sin(7.1 * x + 2 * y + 1.1 * cos(3 * z)) * cos(6 * z - 4 * y) +
    0.49 * sin(7.5 * y + 3.42 * x) * cos(14 * z - 3 * x);
  const eye = band(hypot(x - 2.2, y - 9, z - 1), 0.52);
  const crown = smoothstep(y, 8.6, 10.1);
  const crease = sin(9.5 * z - 1.82 * y + 4 * x);
  const forehead = band(y - 9.39, 0.19) * band(z - 0.89, 0.74) * saturate(x - 1.02);
  const sockets = band(y - 8.99, 0.25) * band(z - 0.92, 0.49) * saturate(x - 1.02);
  rgb.setHex(0x194447).lerp(crownGreen, 0.33 + 0.125 * ridge + 0.24 * crown + 0.07 * crease);
  rgb.multiplyScalar(
    (1 - 0.77 * eye) * (0.68 + 0.43 * smoothstep(y, 7.4, 9)) * (1 + 0.29 * forehead - 0.55 * sockets),
  );
  const lifts = band(y - 9.45, 0.57);
  p.x += 0.085 * crease * lifts + 0.19 * forehead - 0.08 * sockets;
  p.y += 0.1 * cos(5.8 * z + 1.7 * x) * crown;
  p.z *= 1 + 0.09 * lifts;

  const sweep = ease(8.3, 10.28, p.y);
  const back = 1 - ease(-1, 1.65, p.x);
  const flutes = cos(9 * abs(p.z) - 1.05 * p.x + 0.5 * sin(p.y * 3));
  const recess = band(p.y - 8.97, 0.37) * band(abs(p.z) - 0.96, 0.54) * ease(1.2, 2.2, p.x);
  const beardShadow = (1 - ease(7.8, 8.85, p.y)) * ease(-1.4, 1.5, p.x);
  p.x -= back * (0.53 * sweep + 0.23 * ease(7, 8.5, p.y));
  p.y += sweep * (0.34 * back + 0.11 * flutes);
  p.z *= 1 - 0.14 * sweep + 0.087 * back * flutes;
  rgb.lerp(flutedGreen, 0.18 * saturate(flutes) * sweep).multiplyScalar(1 - 0.68 * recess - 0.57 * beardShadow);
};
const amber = new Color(0xedb755);
export function eyeFinish(iris?: VertexFinish): VertexFinish {
  return (p, n, rgb) => {
    iris?.(p, n, rgb);
    const { x, y } = p,
      z = abs(p.z);
    p.x = 2.37 + (x - 2.269) * 1.38;
    p.z = Math.sign(p.z) * (0.95 + (z - 0.93) * 1.52);
    p.y = 9.0 + (y - 8.975) * 1.01 + 0.31 * (z - 0.93);
    if (iris) rgb.lerp(amber, 0.4 * saturate(rgb.g));
  };
}
