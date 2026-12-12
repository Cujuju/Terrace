import { Color, MathUtils, type BufferGeometry } from 'three';
import type { VertexFinish } from '../../../../client/src/render/rigFinish.ts';

const { sin, cos } = Math;
const band = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));
const { smoothstep } = MathUtils;
const cream = new Color(0xfcd795);
const chin = new Color(0xedd3aa);
const saddle = new Color(0x482e22);
const beard = new Color(0x442c21);
const stockings = new Color(0x35261c);
const hornTip = new Color(0x322922);
const cape = new Color(0x43291f);
const hump = new Color(0xb47845);
const brow = new Color(0x865133);
const hornBase = new Color(0x51382d);

interface CoatParts {
  hull: BufferGeometry;
  neck: BufferGeometry;
  head: BufferGeometry;
  horns: BufferGeometry[];
}

export function ibexCoat({ hull, neck, head, muzzle, horns }: CoatParts & { muzzle: BufferGeometry }) {
  return (part: BufferGeometry): VertexFinish =>
    (p, n, rgb) => {
      const { x, y } = p;
      const z = Math.abs(p.z);
      if (part === hull || part === neck) {
        const back = band(y - 0.321, 0.031) * band(x + 0.03, 0.2);
        const flank = band(x - 0.017, 0.087) * band(y - 0.22, 0.072);
        rgb
          .setHex(0x9d6436)
          .lerp(saddle, back * 0.75)
          .lerp(cream, 0.81 * flank);
        rgb.lerp(chin, 0.8 * smoothstep(0.19 - y, 0, 0.065));
        if (part === neck) rgb.lerp(beard, 0.66 * smoothstep(y, 0.2, 0.34));
        p.z *= 1 + 0.16 * band(x - 0.094, 0.06) - 0.15 * band(x + 0.035, 0.054);
        if (part === hull) {
          const withers = 0.022 * band(x - 0.098, 0.063) * smoothstep(y, 0.21, 0.308);
          const tuck = 0.011 * band(x + 0.051, 0.065) * smoothstep(0.23 - y, 0, 0.08);
          p.y += withers + tuck;
        }
      } else if (part === head) {
        rgb
          .setHex(0x945a33)
          .lerp(beard, 0.85 * band(y - 0.349, 0.009))
          .lerp(chin, smoothstep(0.334 - y, 0, 0.02));
        p.y += 0.006 * smoothstep(0.226 - x, 0, 0.04);
      } else if (part === muzzle) rgb.lerp(beard, smoothstep(x, 0.291, 0.331));
      else if (horns.includes(part)) {
        const growthRings = 0.5 + 0.5 * cos(Math.atan2(y - 0.371, x - 0.086) * 43);
        rgb
          .setHex(0x997348)
          .lerp(hornTip, 0.8 * smoothstep(y, 0.363, 0.495))
          .multiplyScalar(0.78 + 0.41 * growthRings);
      } else rgb.lerp(stockings, 0.9 * band(y - 0.076, 0.05));
      const grain = 0.078 * sin(x * 73 + y * 147 + z * 224) + 0.07 * cos(x * 143 - y * 92);
      rgb.multiplyScalar((0.91 + grain) * (1 - 0.48 * Math.max(0, -n.y)));
    };
}

interface BisonParts extends CoatParts {
  shoulder: BufferGeometry;
  beard: BufferGeometry;
  brow: BufferGeometry;
}

export function bisonCoat(parts: BisonParts) {
  return (part: BufferGeometry): VertexFinish =>
    (p, n, rgb) => {
      const { x, y } = p;
      const z = Math.abs(p.z);
      if (part === parts.hull || part === parts.neck || part === parts.shoulder) {
        const crest = band(x - 0.088, 0.1) * smoothstep(y, 0.32, 0.49);
        const mane = smoothstep(x + 0.012 * sin(y * 111 + z * 39), -0.056, 0.11);
        const ridge = sin(x * 110 - y * 33 + 2 * sin(z * 45)) * 0.54 + 0.46 * cos(z * 174 - y * 51);
        p.y += 0.034 * crest + 0.008 * mane * ridge;
        p.z *= 1 + 0.074 * ridge * mane - 0.08 * band(x + 0.043, 0.052);
        rgb
          .setHex(0x8d5538)
          .lerp(cape, mane)
          .lerp(hump, 0.49 * crest);
        rgb.multiplyScalar(0.85 + 0.28 * ridge * mane + 0.12 * sin(x * 54 + y * 64));
      } else if (part === parts.brow || part === parts.head || part === parts.beard) {
        const fringe = sin(117 * x + 44 * y - z * 72) * sin(85 * y + 103 * z);
        p.y += 0.012 * fringe;
        if (part === parts.beard) p.y -= 0.042 * smoothstep(0.53 - y, 0.248, 0.316);
        rgb
          .setHex(0x45271c)
          .lerp(brow, 0.8 * smoothstep(y, 0.37, 0.48))
          .multiplyScalar(0.82 + 0.46 * fringe);
      } else if (parts.horns.includes(part)) rgb.lerp(hornBase, 0.87 * smoothstep(y, 0.464, 0.509));
      else rgb.lerp(stockings, 0.77 * smoothstep(0.163 - y, 0, 0.11));
      rgb.multiplyScalar(1 - 0.45 * Math.max(0, -n.y));
    };
}
