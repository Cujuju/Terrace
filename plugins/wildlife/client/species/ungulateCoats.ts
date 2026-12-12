import { band, ease, saturate as sat } from '../../../../client/src/render/organicSurface.ts';
import { Color, MathUtils, type BufferGeometry } from 'three';
import type { VertexFinish } from '../../../../client/src/render/rigFinish.ts';

const { sin, cos, atan2, pow } = Math;
const tint = (hex: number) => new Color(hex);

const { smoothstep } = MathUtils;
const cream = new Color(0xfcd795);
const chin = new Color(0xedd3aa);
const saddle = new Color(0x482e22);
const beard = new Color(0x442c21);
const stockings = new Color(0x35261c);
const hornTip = new Color(0x322922);
const cape = new Color(0x43291f);
const humpColor = new Color(0xb47845);
const brow = new Color(0x865133);
const hornBase = new Color(0x51382d);

interface CoatParts {
  hull: BufferGeometry;
  neck: BufferGeometry;
  head: BufferGeometry;
  horns: BufferGeometry[];
  nose: BufferGeometry;
  beard: BufferGeometry;
}

export function ibexCoat({
  hull,
  neck,
  head,
  muzzle,
  horns,
  nose,
  beard: chinHair,
}: CoatParts & { muzzle: BufferGeometry }) {
  return (part: BufferGeometry): VertexFinish => {
    const base: VertexFinish = (p, n, rgb) => {
      const { x, y } = p;
      const z = Math.abs(p.z);
      if (part === hull || part === neck) {
        const back = band(y - 0.321, 0.031) * band(x + 0.03, 0.2);
        const flank = band(x - 0.017, 0.087) * band(y - 0.22, 0.072);
        rgb
          .setHex(0x9d6436)
          .lerp(saddle, back * 0.75)
          .lerp(cream, 0.81 * flank);
        rgb.lerp(chin, 0.86 * ease(0, 0.057, 0.209 - y));
        if (part === neck) rgb.lerp(beard, 0.66 * smoothstep(y, 0.2, 0.34));
        p.z *= 1 + 0.16 * band(x - 0.094, 0.06) - 0.15 * band(x + 0.035, 0.054);
        if (part === hull) {
          const withers = 0.022 * band(x - 0.098, 0.063) * smoothstep(y, 0.21, 0.308);
          const tuck = 0.011 * band(x + 0.051, 0.065) * smoothstep(0.23 - y, 0, 0.08);
          p.y += withers + tuck;
        }
      } else if (part === head) {
        const hornRoot = band(x - 0.215, 0.035) * ease(0.352, 0.382, y);
        const socket = band(x - 0.255, 0.036) * band(y - 0.352, 0.018);
        rgb
          .setHex(0x945a33)
          .lerp(beard, 0.85 * band(y - 0.349, 0.012))
          .lerp(chin, smoothstep(0.334 - y, 0, 0.02))
          .multiplyScalar(1 - 0.58 * hornRoot - 0.54 * socket);
      } else if (part === muzzle) rgb.lerp(beard, smoothstep(x, 0.291, 0.331));
      else if (horns.includes(part)) {
        const growthRings = 0.5 + 0.5 * cos(Math.atan2(y - 0.371, x - 0.086) * 43);
        rgb
          .setHex(0x997348)
          .lerp(hornTip, 0.8 * smoothstep(y, 0.363, 0.495))
          .multiplyScalar(0.78 + 0.41 * growthRings);
      } else rgb.lerp(stockings, 0.9 * band(y - 0.076, 0.05));
      const grain = 0.078 * sin(x * 73 + y * 147 + z * 224) + 0.07 * cos(x * 143 - y * 92);
      rgb.multiplyScalar((0.91 + grain) * (1 - 0.24 * Math.max(0, -n.y)));
    };
    return (p, n, rgb) => {
      base(p, n, rgb);
      const { x, y } = p;
      const shoulder = band(x - 0.105, 0.06) * band(y - 0.284, 0.096);
      const abdomen = band(x + 0.051, 0.087) * band(y - 0.201, 0.079);
      const rump = band(x + 0.145, 0.061) * band(y - 0.26, 0.066);
      p.y += 0.023 * shoulder + 0.013 * abdomen + 0.016 * rump;
      p.z *= 1 + 0.27 * shoulder - 0.18 * abdomen + 0.1 * rump;
      if (part === neck) {
        p.y += 0.025 * band(x - 0.192, 0.041);
        p.y -= 0.025 * band(x - 0.148, 0.039) * sat((0.31 - y) * 19);
        p.z *= 1.51;
        p.x += 0.006;
        rgb.lerp(tint(0x9d6736), 0.43);
      }
      if (part === head) {
        p.x += 0.01 * band(x - 0.26, 0.023);
        p.y += 0.006 * ease(0, 0.04, 0.226 - x) - 0.015 * ease(0.253, 0.292, x);
        p.z *= 1.17;
      }
      if (part === muzzle || part === nose) {
        p.y -= 0.012 * ease(0.261, 0.333, x);
        p.z *= 1.13;
        if (part === muzzle) rgb.lerp(tint(0x543424), 0.61 * ease(0.294, 0.325, y));
      }
      if (part === chinHair) {
        p.x -= 0.011 * ease(0.243, 0.297, -y + 0.54);
        p.y -= 0.019 * ease(0.242, 0.318, -y + 0.548);
        rgb.lerp(tint(0x2c1e18), 0.65);
      }
      if (horns.includes(part)) {
        const rear = ease(0.08, 0.24, 0.298 - x);
        const segment = sin(37 * atan2(y - 0.366, x - 0.09));
        p.x -= 0.032 * rear;
        p.y += 0.033 * rear - 0.027 * pow(rear, 4);
        p.z *= 1 + 0.26 * rear + 0.014 * segment;
        rgb.multiplyScalar((0.92 + 0.23 * segment) * (0.5 + 0.5 * ease(0.368, 0.41, y)));
      }
      if (part === hull) {
        rgb.lerp(tint(0x754225), 0.81 * shoulder + 0.62 * rump);
        rgb.lerp(tint(0xf0ddad), 0.69 * band(x + 0.015, 0.047) * band(y - 0.239, 0.071));
        rgb.lerp(tint(0x422c21), 0.8 * band(y - 0.314, 0.029));
        const legShadow = band(Math.abs(x) - 0.108, 0.042) * band(y - 0.188, 0.052);
        rgb.multiplyScalar(1 - 0.41 * legShadow);
      }
      if (part !== hull && y < 0.22) rgb.lerp(tint(0x42271a), 0.9 * band(y - 0.14, 0.021));
    };
  };
}

interface BisonParts extends CoatParts {
  shoulder: BufferGeometry;
  eyeGeometry: BufferGeometry;
  ear: BufferGeometry;
  tail: BufferGeometry;
  locks: BufferGeometry[];
  brow: BufferGeometry;
}

export function bisonCoat(parts: BisonParts) {
  const headParts = new Set([
    parts.head,
    parts.nose,
    parts.eyeGeometry,
    parts.brow,
    parts.beard,
    parts.ear,
    ...parts.horns,
  ]);
  return (part: BufferGeometry): VertexFinish => {
    const base: VertexFinish = (p, n, rgb) => {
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
          .lerp(humpColor, 0.49 * crest);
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
    return (p, n, rgb) => {
      if (parts.locks.includes(part)) return;
      base(p, n, rgb);
      const { x, y } = p,
        z = Math.abs(p.z);
      const hump = band(x - 0.132, 0.123) * ease(0.322, 0.49, y);
      const mane = band(x - 0.253, 0.11) * band(y - 0.386, 0.145);
      const forequarters = band(x - 0.102, 0.092) * band(y - 0.261, 0.114);
      const hip = band(x + 0.184, 0.091) * band(y - 0.302, 0.104);
      const fringe = sin(z * 143 + x * 77 + cos(46 * y)) * cos(y * 57 - 43 * x);
      p.z *= 1 + 0.27 * mane + 0.11 * hip + 0.14 * forequarters + 0.087 * fringe * mane;
      p.y += 0.032 * hump - 0.029 * mane - 0.025 * forequarters + 0.012 * hip + 0.007 * fringe * mane;
      if (part === parts.hull || part === parts.neck || part === parts.shoulder) {
        const tuft = band(x - 0.239, 0.172) * band(y - 0.361, 0.184);
        rgb.lerp(tint(0x261c1b), sat(0.62 * tuft + 0.75 * forequarters));
        rgb.lerp(tint(0x99532d), 0.35 * hip + 0.32 * hump);
        const haunchShadow = band(x + 0.148, 0.044) * band(y - 0.307, 0.085);
        rgb.multiplyScalar(0.76 + 0.32 * fringe * tuft + 0.22 * ease(0.14, 0.38, y) - 0.33 * haunchShadow);
      }
      if (headParts.has(part)) {
        p.y -= 0.039 * ease(0.27, 0.405, x);
        if (part === parts.head || part === parts.brow) {
          p.z *= 1.26;
          rgb.multiplyScalar(1.21 + 0.37 * fringe);
        }
        if (parts.horns.includes(part)) {
          const reach = ease(0.417, 0.521, y);
          p.z *= 1.24 + 0.35 * reach;
          p.y += 0.042 * reach;
          rgb.lerp(tint(0x393335), 0.88 * reach);
        }
        if (part === parts.eyeGeometry) {
          p.z *= 1.48;
          p.x += 0.005;
        }
        if (part === parts.nose) {
          p.z *= 1.39;
          p.x += 0.006;
        }
      }
      if (
        !headParts.has(part) &&
        part !== parts.tail &&
        part !== parts.neck &&
        part !== parts.hull &&
        part !== parts.shoulder
      ) {
        const underCoat = ease(0.09, 0.19, y);
        const haunch = ease(0.19, 0.3, y);
        rgb.lerp(tint(0x59331f), 0.82 * haunch).multiplyScalar(0.72 - 0.14 * underCoat + 0.31 * haunch);
      }
    };
  };
}
