// Paint in the same orthographic projections used by the bind-pose UVs.
import { body, eye, tail, fin, disc } from './pigments.mjs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const cli = createRequire(import.meta.resolve('@gltf-transform/cli'));
const sharp = cli('sharp');
const output = process.argv[2];
const N = 1024;
const finRow = 0.61;
const tailEnd = 0.417;
const finEnd = 0.824;
const normalStrength = 0.53;
const sat = (x) => Math.min(1, Math.max(0, x)),
  mix = (a, b, f) => a.map((v, i) => v + (b[i] - v) * sat(f)),
  band = (x, w) => Math.exp(-(x * x) / (w * w));
const { sin, cos, floor, hypot, abs, atan2, PI } = Math,
  tau = PI * 2,
  fract = (t) => t - floor(t);

// UASTC with full mips. Only albedo is sRGB. Keep the finer RDO step for normals.
async function encode(name, map, pixels) {
  const stem = join(output, name + '-' + map);
  const png = stem + '.png';
  await sharp(Buffer.from(pixels), { raw: { width: N, height: N, channels: 3 } })
    .png()
    .toFile(png);
  const colour = map === 'detail';
  execFileSync('toktx', [
    '--t2',
    '--genmipmap',
    '--assign_oetf',
    colour ? 'srgb' : 'linear',
    '--assign_primaries',
    colour ? 'bt709' : 'none',
    '--encode',
    'uastc',
    '--uastc_quality',
    '4',
    '--uastc_rdo_l',
    map === 'normal' ? '0.5' : '1',
    '--uastc_rdo_m',
    '--zcmp',
    '18',
    stem + '.ktx2',
    png,
  ]);
}

for (const angel of [false, true]) {
  const alb = new Uint8ClampedArray(N * N * 3),
    rough = new Uint8ClampedArray(N * N * 3),
    normal = new Uint8ClampedArray(N * N * 3),
    height = new Float32Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N,
        v = (j + 0.5) / N,
        id = i + j * N;
      let rgb,
        h = 0,
        r = 0.84;
      if (v < finRow) {
        const x = body.x(u),
          y = body.y(v),
          face = angel ? 0.755 : 0.766;
        const gill = x - face - 0.055 * y * y - 0.024 * y;
        const grains = sin(x * 54 + y * 27) * sin(x * 29 - y * 47) + 0.65 * cos(x * 39 + y * 19);
        const back = sat(0.4 + 1.4 * y - 0.05 * grains);
        rgb = mix(
          angel ? [255, 202, 79] : [252, 158, 65],
          angel ? [156, 89, 17] : [161, 55, 16],
          back ** 1.5,
        );
        rgb = mix(rgb, angel ? [255, 245, 183] : [255, 241, 203], sat(-y * 1.95 - 0.35 + grains * 0.033));
        const yr =
          (y -
            0.13 * sin(x * 3.4) +
            0.028 * sin(x * 11) +
            0.004 * sin(x * 47) +
            0.012 * sin(10 * x + 1.3 * y)) *
          (angel ? 12.8 : 9.6);
        const row = floor(yr),
          d = fract(yr) - 0.5;
        const wave =
          x * (angel ? 33 : 32.5) + row * 0.5 - 0.12 * cos(yr * 0.52) + 0.07 * sin(x * 8 + yr * 0.6);
        const uLocal = wave - 0.37 * (d * 2) ** 2;
        const t = fract(uLocal),
          rim = band(t, 0.085) + band(t - 1, 0.053);
        const faceFade = sat((-gill - 0.005) * 24) * sat((x - 0.015) * 11) * sat((1.02 - abs(y)) * 4);
        const k = sin(21.21 * row + 9.234 * floor(uLocal) + 22.1 * sin(3.2 * floor(uLocal)));
        const shine = band(t - 0.15, 0.123) * band(d - 0.065, 0.32);
        const lum =
          1 +
          faceFade * (0.085 * k - 0.14 * rim + 0.126 * shine - 0.058 * t + 0.039 * cos(t * tau)) +
          0.027 * grains;
        rgb = rgb.map((c, n) => c * lum + faceFade * shine * [5, 18, 30][n]);
        h = faceFade * (1.0 * (1 - t) * (0.9 - 1.2 * d * d) - 0.34 * rim);
        r = 0.78 - 0.18 * shine * faceFade + 0.13 * rim * faceFade;
        const cheek = sat(gill * 38);
        rgb = mix(rgb, angel ? [255, 194, 52] : [252, 116, 36], cheek * band(y - 0.19, 0.39));
        const slash = band(gill, 0.0048) * sat((0.71 - abs(y + 0.035)) * 7);
        rgb = mix(rgb, [88, 33, 21], 0.77 * slash);
        rgb = mix(rgb, [255, 239, 164], 0.55 * band(gill - 0.015, 0.008) * sat((0.62 - abs(y + 0.04)) * 5));
        h += 0.85 * band(gill - 0.012, 0.009) - 0.7 * slash;
        const line = band(y - 0.019 + 0.067 * x - 0.045 * sin(x * 4), 0.014) * sat((0.73 - x) * 20);
        rgb = mix(rgb, [255, 234, 162], 0.48 * line);
        const socket = hypot(
          (x - (angel ? 0.83 : 0.855)) * (angel ? 2.75 : 4.1),
          y - (angel ? 0.165 : 0.218),
        );
        rgb = mix(rgb, [78, 37, 17], 0.69 * band(socket, 0.135));
        rgb = mix(rgb, [255, 209, 96], 0.29 * band(socket - 0.156, 0.021));
        rgb = mix(
          rgb,
          [126, 45, 20],
          0.88 * band(y + 0.08 - (x - 0.943) * 1.25, 0.014) * sat((x - 0.923) * 29),
        );
        if (angel) {
          rgb = mix(rgb, [241, 121, 18], 0.63 * band(y - 0.68, 0.34));
          const stripe = x - 0.031 * sin(y * 2.1) + 0.024 * y * y + 0.0025 * grains;
          const pigment = Math.max(
            band((stripe - 0.353) / (0.044 + 0.035 * band(y, 0.44)), 1) ** 2,
            band((stripe - 0.672) / 0.102, 1) ** 2,
          );
          const edge = sat((pigment - 0.31) * 4.5) * sat(2.4 - 1.74 * abs(y));
          rgb = mix(rgb, [26 + 14 * lum, 28 + 16 * lum, 36 + 19 * lum], edge * 0.976);
          rgb = mix(rgb, [226, 234, 214], 0.24 * band(pigment - 0.29, 0.095));
        } else {
          rgb = mix(rgb, [121, 62, 30], 0.5 * band(y - 0.68, 0.3) * sat((0.69 - x) * 8));
          rgb = mix(rgb, [251, 205, 158], 0.27 * band(y + 0.06, 0.095));
        }
      } else if (u < tailEnd) {
        const x = tail.x(u),
          y = tail.y(v);
        const a = atan2(y, 1.35 * x + 0.23),
          rad = hypot(1.35 * x, y);
        const rays = cos(108 * a + 2.2 * rad + 2 * sin(4 * a)) * 0.5 + 0.5;
        const grain = (0.65 + 0.35 * sin(a * 13)) * rays ** 7;
        const glow = band(rad - 0.89, 0.38);
        rgb = mix([151, 55, 18], [255, 145, 48], glow);
        rgb = mix(rgb, [255, 228, 153], 0.48 * grain + 0.26 * glow);
        rgb = mix(rgb, [92, 39, 18], 0.25 * sat((rad - 1.22) * 3));
        h = 0.71 * grain;
        r = 0.78 + 0.13 * grain;
      } else if (u < finEnd) {
        const x = fin.x(u),
          y = fin.y(v);
        const ray =
          cos(152 * atan2(y + 0.18, 1.17 - x) + 4 * y + 0.48 * sin(x * 20) + 0.28 * sin(y * 18)) * 0.5 + 0.5;
        const rib = ray ** 6 * (0.69 + 0.31 * sin(x * 32 + y * 13));
        rgb = mix([199, 81, 22], [255, 186, 78], 1.0 - y + 0.12 * sin(x * 30));
        rgb = mix(rgb, [255, 232, 153], 0.35 * rib + 0.17);
        if (angel) rgb = mix(rgb, [59, 44, 38], 0.95 * sat((y - 0.74) * 4));
        h = 0.65 * rib;
        r = 0.8 + 0.1 * rib;
      } else {
        const x = eye.x(u),
          y = eye.y(v),
          rad = hypot(x, y);
        rgb = mix([14, 17, 21], [199, 106, 25], sat((rad - 0.48) * 23));
        rgb = mix(rgb, [242, 184, 70], 0.83 * band(rad - 0.58, 0.1));
        rgb = mix(rgb, [19, 12, 12], sat((rad - 0.74) * 9));
        rgb = mix(rgb, [255, 255, 239], 0.99 * band(hypot(x - 0.18, y - 0.27), 0.115));
        r = 0.27;
      }
      alb.set(rgb, 3 * id);
      height[id] = h;
      rough.set([255, r * 255, 0], 3 * id);
    }
  for (let i = 0; i < N * N; i++) {
    const x = i % N === 0 || i % N === N - 1 ? 0 : (height[i - 1] - height[i + 1]) * normalStrength,
      y = i < N || i >= N * (N - 1) ? 0 : (height[i - N] - height[i + N]) * normalStrength;
    const l = 127.5 / hypot(x, y, 1);
    normal.set([127.5 + x * l, 127.5 + y * l, 127.5 + l], 3 * i);
  }

  const name = angel ? 'angelfish' : 'fish';
  await encode(name, 'detail', alb);
  await encode(name, 'normal', normal);
  await encode(name, 'roughness', rough);
}
// The ray has a matte, smooth disc. Roughness is uniform, with no normal map.
const buf = new Uint8ClampedArray(N * N * 3);
let seed = 315;
const rand = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296;
const dots = [];
const minSpotRadius = 0.003,
  spotVariation = 0.0085,
  maxSpotRadius = minSpotRadius + spotVariation;
const rimRadius = 1.64;
const reachX = Math.ceil((maxSpotRadius * rimRadius * N) / disc.length);
const reachY = Math.ceil((maxSpotRadius * rimRadius * N) / disc.span);
for (let i = 0; i < 260; i++) {
  const x = rand() * 0.59 - 0.29,
    z = rand() * 1.06 - 0.53,
    r = minSpotRadius + rand() ** 2 * spotVariation;
  if (dots.every(([a, b, s]) => hypot(a - x, b - z) > r + s + 0.021)) dots.push([x, z, r]);
}
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const x = (i / N - 0.5) * disc.length,
      z = (j / N - 0.5) * disc.span;
    const patch = sin(26 * z + sin(31 * x)) * cos(42 * x + 2.4 * sin(z * 20));
    const hue = band(0.15 - x, 0.34) * (0.69 + 0.16 * patch + 0.065 * sin(x * 87 - z * 60)) + 0.09 * rand();
    buf.set(mix([22, 43, 56], [119, 108, 88], hue), 3 * (j * N + i));
  }
for (const [x, z, r] of dots) {
  const a = (x / disc.length + 0.5) * N,
    b = (z / disc.span + 0.5) * N;
  for (let j = floor(b) - reachY; j < Math.ceil(b) + reachY; j++)
    for (let i = floor(a) - reachX; i < Math.ceil(a) + reachX; i++) {
      const t = hypot((i - a) * disc.length, (j - b) * disc.span) / (r * N),
        ix = (j * N + i) * 3;
      const edge = mix(Array.from(buf.slice(ix, ix + 3)), [16, 40, 49], sat((rimRadius - t) * 3));
      buf.set(mix(edge, [86, 199, 222], sat((1 - t) * 3.5)), ix);
    }
}

await encode('ray', 'detail', buf);
