import { Color } from 'three';
import { band, ease, saturate as sat } from '../../../client/src/render/organicSurface.ts';
const { abs, cos, sin, PI, pow } = Math;
const tint = (hex) => new Color(hex);
export function goldfish({ p, rgb, part }, angel = false) {
  const { x, y } = p,
    z = abs(p.z);
  const mid = angel ? 0.173 : 0.13;
  const flank = band(x - 0.025, 0.129) * band(y - 0.006, 0.063);
  const forward = ease(angel ? 0.076 : 0.117, angel ? 0.25 : 0.3, x);
  const snout = band(y + (angel ? 0.035 : 0), 0.037);
  const peduncle = ease(0.095, 0.24, -x);
  p.y *= angel ? 0.98 : 0.87;
  if (part === 'body' || part.startsWith('bar_')) {
    p.x += forward * ((angel ? 0.031 : 0.012) * snout - (angel ? 0.006 : 0.018) * ease(0.1, 0.18, abs(y)));
    p.z *= 1.0 + 0.12 * flank - 0.08 * peduncle;
    p.y += forward * (angel ? 0.003 : 0.013) + 0.014 * flank + 0.014 * peduncle;
    const line = 0.013 + 0.019 * band(x + 0.022, 0.16);
    const fleck = sin(x * 123 + y * 70) * cos(y * 193 - 19 * x);
    const shade = band(y - line, 0.008) * ease(0.1, 0.25, 0.24 - x);
    const top = 0.39 * ease(0.036, mid, y);
    rgb.multiplyScalar(1 - 0.25 * shade + 0.13 * fleck - 0.21 * ease(0.053, 0.11, -y));
    rgb.r *= 1 - top;
    rgb.g *= 1 - 0.27 * top;
    rgb.b *= 1 + 0.83 * top;
    if (!angel) {
      rgb.r *= 0.76 + 0.26 * ease(-0.12, 0.11, y);
      rgb.g *= 1.19;
      rgb.b *= 1.35;
    }
  }
  if (part.startsWith('eye_')) {
    p.y += angel ? 0.004 : 0.009;
    p.z *= 1.02;
    p.x += angel ? 0.004 : 0.003;
  }
  if (part === 'caudal') {
    const edge = ease(0.2, angel ? 0.37 : 0.387, -x),
      s = abs(y) / (angel ? 0.1 : 0.13);
    p.x -= edge * (0.045 * s * s + 0.012);
    p.y += 0.012 + edge * pow(s, 1.2) * (y > 0 ? 0.031 : -0.01);
    // Taper the buried fin root under the scales on both sides of the tail stroke.
    p.z = p.z * (0.45 + 0.55 * edge) + edge * edge * 0.014 * sin(29 * y);
    rgb.multiplyScalar(0.77 + 0.31 * ease(0.52, 1, s));
    rgb.b *= 0.8;
  }
  if (part === 'anal' || part === 'dorsal') {
    const along = ease(0.053, angel ? 0.33 : 0.19, abs(y));
    p.x -= along * (angel ? 0.132 : 0.06) * (0.56 + 0.48 * along);
    if (!angel) p.y += 0.007 + Math.sign(y) * 0.018 * along;
    p.z += 0.012 * along * sin(40 * x);
    rgb.r *= 1.03 - 0.49 * along;
    rgb.g *= 0.94 - 0.34 * along;
    rgb.b *= 1 + along * 0.39;
  }
  if (part.startsWith('pectoral_')) {
    const outward = ease(0.054, 0.129, z);
    p.y -= outward * (angel ? 0.036 : 0.032);
    p.x -= 0.026 * outward;
  }
}
export function shark({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  const front = band(x - 0.2, 0.3),
    sweep = ease(0.09, 0.4, y);
  if (part === 'body') {
    const flash = band(y + 0.025, 0.033) * (0.7 + 0.21 * cos(x * 31));
    const dorsal = ease(-0.028, 0.096, y);
    rgb.lerp(tint(0x20313e), 0.61 * dorsal);
    rgb.lerp(tint(0xa8c7cd), 0.45 * flash);
    p.y += 0.052 * front * ease(0.024, 0.146, y) - 0.011 * front * sat(-y * 9);
    p.z *= 1 + 0.24 * front + 0.39 * ease(0.36, 0.68, x);
    const snout = ease(0.47, 0.69, x);
    p.x -= 0.052 * snout * snout;
    p.y += 0.021 * snout - 0.023 * ease(0.35, 0.65, -x);
  } else if (part === 'dorsal') {
    p.y += 0.03 - 0.045 * sweep;
    p.x += 0.043 * sin(sweep * PI) - 0.046 * sweep;
    rgb.lerp(tint(0x152636), 0.69 * ease(0.2, 0.4, y));
  } else if (part.startsWith('eye_')) {
    p.y += 0.016;
    p.z *= 1.29;
  } else if (part.startsWith('gill_')) {
    p.z *= 1.2;
    p.x += 0.019 * sin(y * 26) - 0.005 * y;
    p.y += 0.006;
  } else if (part === 'mouth') {
    p.z *= 1.4;
    p.x -= 0.015;
    p.y += 0.009;
  } else if (part.startsWith('pectoral_')) {
    const spread = ease(0.114, 0.419, z);
    p.x -= 0.119 * spread;
    p.y += 0.064 * spread;
    rgb.lerp(tint(0x122533), 0.77 * spread);
  } else if (part === 'caudal') {
    p.y -= 0.022 + 0.07 * ease(0.1, 0.16, -y);
    p.x += 0.061 * ease(0.16, 0.35, y) - 0.071 * ease(0.02, 0.145, -y);
    rgb.lerp(tint(0x142938), 0.86 * ease(0.06, 0.35, abs(y)));
  } else if (part === 'anal' || part === 'dorsal_second') p.y -= 0.017;
}
export function angler({ p, rgb, part, n }) {
  const { x, y } = p,
    z = abs(p.z);
  if (part === 'lure_bulb') {
    p.x = 0.489 + (x - 0.42) * 0.62;
    p.y = 0.205 + (y - 0.23) * 0.62;
    p.z *= 0.62;
    return;
  }
  if (part === 'body') {
    const lip = ease(0.18, 0.35, x) * band(y - 0.026, 0.085);
    p.x += 0.09 * lip - 0.088 * ease(-0.04, 0.145, -y) * ease(0.13, 0.31, x);
    p.z *= 1 - 0.29 * lip;
    p.y *= 0.905;
    const pit = band(x - 0.253, 0.069) * band(y - 0.128, 0.053);
    rgb.lerp(tint(0x121a27), 0.82 * pit);
    const fleck = sin(140 * x + 2 * sin(y * 44)) * cos(80 * y + sin(z * 51));
    rgb.multiplyScalar(0.86 + 0.29 * fleck);
    rgb.lerp(tint(0x5cbfc0), 0.64 * pow(sat(fleck), 5) * ease(0.04, 0.32, x));
  } else if (part.startsWith('eye_')) {
    p.x = 0.265 + (x - 0.259) * 1.69;
    p.y = 0.124 + (y - 0.13) * 1.68;
    p.z = Math.sign(p.z) * (0.199 + (z - 0.172) * 1.65);
    rgb.setHex(0x87d3b6).lerp(tint(0x09111c), ease(0.45, 0.77, abs(n.z)));
  } else if (part === 'stalk') {
    const w = ease(0.228, 0.411, x);
    p.x += 0.069 * w;
    p.y += 0.063 * sin(PI * w) - 0.033 + 0.008 * w;
  } else if (['caudal', 'dorsal', 'anal'].includes(part)) {
    p.x -= part === 'caudal' ? 0.084 * ease(0.02, 0.13, abs(y)) : 0.019 * ease(0.02, 0.13, abs(y));
    if (part !== 'caudal') p.y *= 0.88;
    rgb.lerp(tint(0x393047), 0.32 + 0.27 * sin(36 * y));
  }
}
export function ray({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  const socket = band(x - 0.16, 0.05) * band(z - 0.095, 0.043);
  if (part.startsWith('wing_')) {
    const toward = ease(0.115, 0.591, z);
    p.x -= 0.18 * toward * toward;
    p.y +=
      0.046 * toward * toward -
      0.026 * band(z - 0.39, 0.116) +
      0.005 * sin(33 * z) +
      0.009 * socket;
    const root = band(z - 0.135, 0.037);
    rgb.lerp(tint(0x252d37), 0.73 * ease(0.33, 0.59, z)).multiplyScalar(1 - 0.8 * root);
  } else if (part === 'whip') {
    const h = ease(0.23, 0.76, -x);
    p.x -= 0.127 * h;
    p.z += 0.085 * h * h;
    p.y += 0.019 * h;
  } else if (part === 'disc') {
    p.y += 0.009 * socket;
    const rim = ease(0.115, 0.158, z);
    rgb.multiplyScalar(1 - 0.18 * band(z, 0.028) - 0.32 * socket - 0.43 * rim);
  } else if (part.startsWith('eye_')) p.y += 0.009;
  else if (part.startsWith('lobe_')) p.z *= 1.1;
}
export function deer({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  const hip = band(x + 0.157, 0.067) * band(y - 0.26, 0.11);
  const ribs = band(x - 0.002, 0.073) * band(y - 0.25, 0.111);
  const flank = band(x + 0.075, 0.079) * band(y - 0.241, 0.087);
  const withers = band(x - 0.046, 0.057) * band(y - 0.335, 0.027);
  const chest = band(x - 0.078, 0.034) * band(y - 0.254, 0.086);
  const neck = band(x - 0.124, 0.048) * band(y - 0.345, 0.069);
  const jaw = band(x - 0.188, 0.043) * band(y - 0.388, 0.017);
  p.z *= 1 + 0.25 * hip + 0.19 * ribs + 0.13 * neck - 0.14 * flank + 0.42 * chest;
  p.y += 0.014 * withers + 0.011 * hip - 0.017 * chest + 0.009 * flank;
  p.x += 0.014 * neck - 0.009 * hip - 0.012 * chest;
  if (part === 'head') {
    p.y -= 0.014 * ease(0.159, 0.246, x);
    p.z *= 1.08;
  }
  if (/^Ear[234]\./.test(part)) {
    p.x -= 0.022 * ease(0.033, 0.079, z);
    p.y += 0.012 * ease(0.031, 0.069, z);
  }
  if (rgb.r < 0.063) return;
  const back = band(y - 0.323, 0.024) * band(x + 0.088, 0.181);
  const rump = band(x + 0.201, 0.03) * band(y - 0.26, 0.061);
  const belly = band(y - 0.204, 0.024) * band(x + 0.069, 0.11);
  const sock = 1 - ease(0.067, 0.157, y);
  const nape = band(x - 0.095, 0.029) * band(y - 0.359, 0.062);
  const blaze = band(x - 0.168, 0.013) * band(y - 0.431, 0.027);
  const stroke = cos(x * 130 - y * 184) * sin(x * 96 + z * 83);
  rgb.lerp(tint(0x532b1e), sat(0.79 * back + 0.57 * nape + 0.49 * sock));
  rgb.lerp(tint(0xf3dbb6), sat(0.83 * belly + 0.71 * rump + 0.65 * jaw + 0.28 * blaze));
  rgb.multiplyScalar(0.95 + 0.095 * stroke + 0.12 * hip + 0.13 * ribs - 0.21 * flank);
  if (part === 'head' && x > 0.223) rgb.lerp(tint(0x271c1e), 0.87 * ease(0.223, 0.236, x));
}
export function wolf({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  const tail = part.startsWith('Tail'),
    head = part === 'head';
  const hip = band(x + 0.053, 0.052) * band(y - 0.233, 0.074);
  const shoulder = band(x - 0.151, 0.081) * band(y - 0.244, 0.078);
  const mane = band(x - 0.216, 0.079) * band(y - 0.274, 0.079);
  const saddle = band(y - 0.275, 0.038) * band(x - 0.006, 0.126);
  const back = band(y - 0.266, 0.031) * band(x - 0.102, 0.235);
  const chest = band(y - 0.175, 0.044) * band(x - 0.149, 0.054);
  const leg = band(y - 0.087, 0.09);
  const guard = sin(x * 171 - y * 126 + sin(z * 92)) * cos(y * 180 - x * 67);
  if (tail) {
    const f = sat((-0.1 - x) / 0.185);
    p.z *= 1 + 0.44 * sin(f * PI);
    p.y -= 0.133 * f - 0.011 * sin(f * PI);
    p.x -= 0.015 * sin(f * PI);
    rgb.lerp(tint(0x28242a), 0.82 * ease(0.68, 1, f));
  } else {
    p.y += 0.026 * shoulder + 0.031 * mane + 0.015 * hip - 0.016 * chest + 0.021 * leg;
    p.z *= 1 + 0.33 * shoulder + 0.34 * mane + 0.19 * hip + 0.08 * leg + 0.053 * guard * mane;
    p.x += 0.009 * mane;
  }
  if (head) {
    const muzzle = ease(0.293, 0.348, x);
    p.x += 0.015 * muzzle;
    p.y += 0.022 * muzzle + 0.015 * ease(0.299, 0.342, y);
    p.z *= 1 + 0.16 * band(x - 0.288, 0.025);
    if (rgb.r > 0.046) {
      const mask = band(y - 0.282, 0.012) * band(x - 0.294, 0.026);
      const eye = band(y - 0.291, 0.006) * band(x - 0.296, 0.018);
      const chin = band(y - 0.238, 0.021) * band(x - 0.283, 0.058);
      rgb.lerp(tint(0x2c2c34), sat(0.92 * mask + 0.41 * ease(0.314, 0.34, y)));
      rgb.lerp(tint(0xe2ccb0), sat(0.81 * chin + 0.82 * eye));
    }
  } else if (!tail) {
    const shadow = band(y - 0.216, 0.024) * band(x - 0.118, 0.061);
    const neck = band(x - 0.213, 0.068) * band(y - 0.214, 0.041);
    rgb.lerp(tint(0x2d3238), sat(0.62 * back + 0.39 * saddle + 0.48 * shadow));
    rgb.lerp(tint(0xdbcca9), sat(0.77 * neck + 0.53 * chest + 0.39 * leg));
    rgb.lerp(tint(0x453b37), 0.82 * sat((0.048 - y) * 32));
  }
  rgb.multiplyScalar(0.96 + 0.16 * guard);
}
