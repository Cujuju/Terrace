import { Color, MathUtils, Vector3 } from 'three';
const { sin, cos, abs, exp, PI } = Math;
const sat = (x) => MathUtils.clamp(x, 0, 1);
const band = (x, w) => exp((-x * x) / (w * w)),
  ease = (a, b, x) => MathUtils.smoothstep(x, a, b);
const tint = (hex) => new Color(hex);

// The atlas painter samples the inverse of these bind-pose projections.
function island(u, v, width, height) {
  return {
    project: (uv, x, y) => uv.set(u + width * x, v + height * y),
    x: (value) => (value - u) / width,
    y: (value) => (value - v) / height,
  };
}
export const body = island(0.04, 0.305, 0.92, 0.267);
export const eye = island(0.912, 0.81, 0.074, 0.075);
export const tail = island(0.039, 0.804, 0.344, 0.166);
export const fin = island(0.451, 0.65, 0.33, 0.317);
export const disc = { length: 0.75, span: 1.28 };

export function fish({ p, n, rgb, part, uv }, angel) {
  const { x, y } = p,
    z = abs(p.z);
  if (part === 'body' || part.startsWith('bar_')) {
    body.project(uv, (x + (angel ? 0.28 : 0.29)) / (angel ? 0.53 : 0.59), y / (angel ? 0.182 : 0.143));
    rgb.setScalar(1);
  } else if (part.startsWith('eye_')) {
    eye.project(uv, n.x, n.y);
    p.z *= 1.032;
    rgb.setScalar(1);
  } else if (part === 'caudal') {
    const height = angel ? 0.1 : 0.13;
    tail.project(uv, sat((-0.19 - x) / (angel ? 0.19 : 0.23)), y / height);
    rgb.setScalar(0.92);
    // Keep the tail-tip anchor fixed.
    p.x += 0.018 * sin((y * PI) / height) ** 2 * ease(angel ? -0.38 : -0.42, -0.33, x);
  } else if (part === 'dorsal' || part === 'anal') {
    fin.project(uv, sat((x + 0.21) / 0.31), sat(abs(y) / (angel ? 0.329 : 0.17)));
    rgb.setScalar(0.93);
  } else if (part.startsWith('pectoral_')) {
    fin.project(uv, sat((x + (angel ? 0.07 : 0)) / (angel ? 0.09 : 0.13)), sat((z - 0.054) / 0.08));
    rgb.setScalar(1);
  } else throw Error('Missing atlas region for ' + part);
}

export function ray({ p, n, rgb, part, uv }) {
  uv.set(0.5 + p.x / disc.length, 0.5 + p.z / disc.span);
  if (part === 'disc' || part.startsWith('wing_'))
    rgb.setScalar(1 - 0.38 * ease(0.43, 0.58, abs(p.z))).lerp(tint(0xffebc7), sat(-n.y));
}

export function softNormals(g) {
  const strength = 0.76,
    precision = 1e5,
    creaseCosine = 0.32;
  const { normal: n, position: p } = g.attributes,
    groups = new Map(),
    avg = [];
  for (let i = 0; i < n.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((x) => Math.round(x * precision)).join('/');
    let sum = groups.get(key);
    if (!sum) {
      sum = new Vector3();
      groups.set(key, sum);
    }
    sum.add(new Vector3().fromBufferAttribute(n, i));
    avg.push(sum);
  }
  const dir = new Vector3();
  for (let i = 0; i < n.count; i++) {
    const next = avg[i].normalize();
    dir.fromBufferAttribute(n, i);
    if (dir.dot(next) < creaseCosine) continue;
    dir.lerp(next, strength).normalize();
    n.setXYZ(i, dir.x, dir.y, dir.z);
  }
}

export function shark({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  if (part === 'body') {
    const line = 0.006 + 0.008 * sin(x * 14) + 0.004 * sin(x * 24);
    const shade = sat((y - line) * 6.1);
    rgb
      .copy(tint(0x8099a2))
      .lerp(tint(0x283846), shade)
      .lerp(tint(0xf1ebe0), ease(0.019, 0.062, line - y));
    rgb.multiplyScalar(0.87 + 0.068 * sin(x * 140 + y * 31) + 0.048 * sin(x * 103 - y * 40));
    if (x > 0.38) rgb.lerp(tint(0x27303c), 0.8 * band(x - 0.49, 0.047) * band(y - 0.032, 0.027));
    p.y += 0.025 * band(x - 0.27, 0.19) * ease(0.04, 0.14, y);
  } else if (part === 'dorsal' || part === 'caudal' || part.startsWith('pectoral_')) {
    rgb.lerp(tint(0x142634), 0.77 * sat((y - 0.17) * 5 + sat((z - 0.25) * 6)));
    if (part === 'dorsal') p.x -= 0.069 * ease(0.18, 0.4, y);
  } else if (part.startsWith('gill_')) rgb.setHex(0x302735);
}

export function angler({ p, rgb, part, n }) {
  const { x, y } = p,
    z = abs(p.z);

  const glow = band(x - 0.235, 0.109) * band(y - 0.198, 0.099);
  if (part === 'body') {
    rgb
      .setHex(0x243049)
      .lerp(tint(0x725065), 0.77 * sat((-y + 0.07) * 2.6))
      .lerp(tint(0x75b5c2), glow * 0.82);
    const grooves = sin(60 * x + 17 * y + sin(y * 20)) * cos(48 * z + sin(x * 29));
    rgb.multiplyScalar(0.81 + 0.32 * grooves + 0.2 * sin(33 * y - x * 9));
    p.z *= 1 + 0.03 * grooves;
  } else if (part.startsWith('eye_')) {
    rgb.setHex(0x75d3cb).lerp(tint(0x061924), ease(0.59, 0.81, abs(n.z)));
    p.z += Math.sign(p.z) * 0.021;
  } else if (part === 'upper_teeth') rgb.setHex(0xd8cfaa);
  else if (part === 'jaw') rgb.setHex(y < -0.14 ? 0x643e4a : 0x874949);
  else rgb.setHex(0x354356);
}

export function deer({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  if (rgb.r < 0.074) return;
  const shoulder = band(x - 0.038, 0.047) * band(y - 0.264, 0.07);
  const back = band(y - 0.334, 0.042) * sat((0.12 - x) * 14);
  const saddle = band(x + 0.084, 0.157) * band(y - 0.29, 0.072);
  const flank = band(y - 0.22, 0.034) * band(x + 0.061, 0.102);
  const sock = 1 - ease(0.055, 0.148, y);
  const cream = rgb.g > 0.22;
  rgb.copy(tint(cream ? 0xd9bc91 : 0x995431));
  rgb.lerp(tint(0x653325), 0.63 * back + 0.2 * saddle);
  rgb.lerp(tint(0x512a20), 0.82 * sock);
  rgb.lerp(tint(0xf2cf96), 0.37 * flank);
  if (part === 'head' || part === 'Neck3' || part.startsWith('Ear1')) {
    const eye = band(x - 0.17, 0.016) * band(y - 0.421, 0.007);
    rgb.lerp(tint(0x522717), 0.76 * eye + 0.38 * ease(0.406, 0.451, y));
    rgb.lerp(tint(0xffe4bb), 0.8 * band(y - 0.413, 0.005) * band(x - 0.174, 0.021));
  }
  if (part.startsWith('Ear') && !part.startsWith('Ear1'))
    rgb.lerp(tint(0x512419), 0.55 * ease(0.039, 0.065, z));
  rgb.multiplyScalar(1 - 0.22 * shoulder + 0.065 * sin(y * 220 + x * 63) + 0.034 * sin(x * 213 + z * 81));
}

export function wolf({ p, rgb, part }) {
  const { x, y } = p,
    z = abs(p.z);
  if (rgb.r < 0.05) return;
  const tail = part.startsWith('Tail'),
    head = part === 'head';
  const ruff = band(x - 0.19, 0.067) * band(y - 0.237, 0.08);
  const saddle = band(y - 0.294, 0.061) * band(x - 0.03, 0.198);
  const cheek = band(x - 0.29, 0.055) * band(y - 0.239, 0.024);
  const mask = band(x - 0.299, 0.023) * band(y - 0.285, 0.012);
  const mane = band(y - 0.276, 0.03) * band(x - 0.202, 0.051);
  const lower = band(y - 0.165, 0.039) * band(x - 0.08, 0.125);
  const lights = rgb.r > 0.215;
  rgb.copy(tint(lights ? 0xdbcbb3 : 0x8b8376));
  rgb.lerp(tint(0x41454c), sat(saddle * 1.12 + 0.76 * mane));
  rgb.lerp(tint(0xb6a180), 0.72 * lower + 0.68 * (1 - ease(0.063, 0.148, y)));
  if (head) {
    rgb.lerp(tint(0x373740), sat(0.97 * mask + 0.9 * ease(0.28, 0.313, y)));
    rgb.lerp(tint(0xe4d6bb), sat(cheek + 0.72 * band(y - 0.3, 0.005) * band(x - 0.298, 0.015)));
  }
  if (tail) rgb.lerp(tint(0x2b2d33), sat((-0.152 - x) * 14 + 0.5 * ease(0.24, 0.28, y)));
  const streak = sin(x * 108 - y * 41 + cos(y * 57)) * sin(y * 196 + x * 55);
  rgb.multiplyScalar(0.94 + 0.17 * streak + 0.076 * sin(x * 185 - z * 140) + 0.042 * sin(z * 141 + y * 210));
  p.z *= 1 + ruff * 0.15;
  if (part === 'Neck1' || part === 'Neck2') p.y += 0.009 * ruff * sin(y * 205 + z * 70);
}
