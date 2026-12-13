// Tile coordinates increase from the eaves to the ridge. The guard band keeps neighbouring paints out of small mips.
import { createRequire } from 'node:module';
const cli = createRequire(import.meta.resolve('@gltf-transform/cli'));
const sharp = cli('sharp');
const swatches = [
  'lime',
  'oak',
  'boards',
  'slate',
  'stone',
  'windows',
  'tiles',
  'brass',
  'brick',
  'thatch',
  'hide',
  'turf',
  'carving',
  'weave',
  'shutters',
  'scales',
];
export const palette = {
  lettering: 'hide fff0cc',
  insignia: 'weave ffc454',
  grille: 'carving 93a1aa',
  graphite: 'lime 343b43',
  cement: 'lime afa897',
  patina: 'lime 477b75',
  ochre: 'lime df972f',
  maroon: 'lime 8f2f1c',
  lichen: 'stone 8d915d',
  pine: 'boards 426467',
  coal: 'lime 191c22',
  acid: 'windows abfc40',
  signal: 'shutters f83321',
  lamp: 'scales ffb832',
  sand: 'lime d8b585',
  chalk: 'lime f2dfb9',
  plaster: 'lime f5c886',
  red: 'lime b83623',
  jade: 'lime 15928b',
  blue: 'lime 217f95',
  ink: 'lime 2a2021',
  black: 'lime 131925',
  foam: 'lime b6e8d1',
  beam: 'oak 653526',
  oak: 'oak 976039',
  edge: 'oak d08a4e',
  pitch: 'oak 392429',
  boards: 'boards a46037',
  paint: 'boards 287d7a',
  door: 'boards 8f4229',
  barn: 'boards 9c3729',
  tile: 'tiles e46439',
  rust: 'tiles b74123',
  slate: 'slate 567390',
  scales: 'scales 34807e',
  stone: 'stone b1a496',
  limestone: 'stone e8bf7c',
  flint: 'stone 7b8192',
  basalt: 'stone 4d5160',
  aqua: 'stone 49867e',
  glass: 'windows ffb045',
  gold: 'brass ffc767',
  copper: 'brass c97639',
  iron: 'brass 43566a',
  brick: 'brick b5583a',
  roman: 'brick e9be91',
  straw: 'thatch e8ad54',
  reed: 'thatch bf7e36',
  rush: 'thatch f2ce86',
  canvas: 'hide ffd69e',
  rouge: 'hide b2432d',
  sod: 'turf 8ba64a',
  moss: 'turf 597832',
  frieze: 'carving e9ac50',
  woven: 'weave d29a60',
  shutter: 'shutters 23837a',
  shale: 'slate 374756',
};

const atlasSide = Math.sqrt(swatches.length);
const border = 0.035;
const insetSpan = 1 - 2 * border;
const vaultLights = { windows: [143, 241, 51], shutters: [255, 33, 12], scales: [255, 147, 39] };
export function atlasUV(kind, u, v) {
  const tile = swatches.indexOf(kind);
  if (tile < 0) throw Error('Missing atlas swatch ' + kind);
  return [
    ((tile % atlasSide) + border + u * insetSpan) / atlasSide,
    (Math.floor(tile / atlasSide) + 1 - border - v * insetSpan) / atlasSide,
  ];
}
const { floor, sin, cos, min, max, abs, PI } = Math;
const frac = (v) => v - floor(v),
  sat = (v) => min(1, max(0, v));
const hash = (x, y) => frac(sin(x * 47.73 + y * 307.17) * 9413.292);
function noise(x, y) {
  const i = floor(x),
    j = floor(y),
    u = frac(x),
    v = frac(y);
  return (
    (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) +
    (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v -
    0.5
  );
}
function relief(kind, u, v) {
  const cloud = noise(u * 5, v * 5),
    grit = noise(u * 95, v * 95),
    uneven = noise(u * 24, v * 24);
  const natural = 0.99 + cloud * 0.1 + uneven * 0.12 + grit * 0.12;
  const wood = sin(290 * u + 6 * sin(v * 5 + 5 * u) + 17 * noise(u * 8, v * 2));
  const runoff = noise(u * 56, v * 3) + noise(u * 18, v * 2);
  const worn = min(1, 4 * min(u, v, 1 - u, 1 - v));
  let tone = natural * (0.94 + 0.14 * cloud + 0.075 * runoff + 0.08 * (1 - worn));
  if (kind === 'lime')
    tone *= 0.95 + 0.14 * grit + 0.19 * uneven + 0.23 * runoff * (1 - worn) - 0.32 * max(0, 1 - 4 * v);

  if (kind === 'stone' || kind === 'brick') {
    const rough = kind === 'stone',
      rows = rough ? 9 : 16,
      columns = rough ? 5 : 8;
    const y = v * rows + (rough ? 0.06 : 0.018) * uneven,
      j = floor(y);
    const x = u * columns + 0.5 * (j % 2) + (rough ? 0.25 * hash(j, 34) + 0.07 * uneven : 0);
    const a = frac(x),
      b = frac(y),
      edge = min(a * 2, (1 - a) * 2, b, 1 - b);
    tone *= 0.67 + 0.33 * hash(floor(x), j) + 0.08 * cloud;
    tone *= edge < 0.035 ? 0.42 : edge < 0.084 ? (b > 0.8 || a < 0.1 ? 1.36 : 0.76) : 1;
  } else if (['slate', 'tiles', 'scales'].includes(kind)) {
    const y = v * 11,
      x = u * 9 + 0.5 * (floor(y) % 2),
      f = frac(x) - 0.5;
    const row = y - (kind === 'scales' ? 0.7 : kind === 'slate' ? 0.05 : 0.21) * f * f * 4;
    const X = u * 9 + 0.5 * (floor(row) % 2),
      a = frac(X),
      b = frac(row);
    tone *= 0.79 + 0.24 * hash(floor(X), floor(row));
    tone *= (kind === 'tiles' ? 0.94 - 0.2 * cos(2 * PI * a) : 1) * (0.68 + 0.32 * (1 - b));
    if (a < 0.035 || b < 0.09) tone *= 0.38;
    else if (b < 0.17 || a < 0.084) tone *= 1.29;
  } else if (kind === 'oak' || kind === 'boards' || kind === 'shutters') {
    const a = frac(8 * u + 0.02 * cloud),
      b = frac(v * 12);
    tone *= 0.93 + 0.055 * wood + 0.24 * noise(u * 42, v * 4);
    if (kind === 'boards') tone *= (a < 0.054 ? 0.39 : a < 0.1 ? 1.22 : 1) * (0.8 + 0.23 * hash(floor(8 * u), 8));
    if (kind === 'shutters') tone *= b < 0.11 ? 0.4 : b < 0.21 ? 1.2 : 1 - b * 0.3;
  } else if (kind === 'windows') {
    const x = frac(u * 3),
      y = frac(v * 4),
      line = min(x * 1.2, (1 - x) * 1.2, y, 1 - y);
    const lead = min(frac(x + y), frac(x - y)) < 0.044;
    const glass = line > 0.07 && !lead;
    tone = glass ? 0.88 + v * 0.12 + cloud * 0.12 : line > 0.043 && !lead ? 0.42 : 0.065;
  } else if (kind === 'thatch' || kind === 'turf') {
    const a = frac(v * 5 + noise(u * 32, v * 4) * 0.28 + 0.11 * wood);
    tone *= 0.88 + 0.3 * noise(u * 68, 5 * v) + 0.095 * wood + 0.16 * uneven;
    tone *= a < 0.07 ? 0.57 : 0.74 + 0.35 * (1 - a);
  } else if (kind === 'carving') {
    const a = abs(frac(u * 9) - 0.5) * 2,
      b = abs(v - 0.5) * 2;
    tone *= b > 0.92 ? 0.37 : b > 0.8 ? 1.12 : abs(a + b - 1) < 0.18 ? 1 : a + b < 0.65 ? 0.85 : 0.24;
  } else if (kind === 'weave' || kind === 'hide') {
    const a = frac(u * 8 + 0.013 * uneven),
      b = frac(v * 12);
    tone *=
      kind === 'weave'
        ? (floor(u * 8) + floor(v * 12)) % 2
          ? 1 - 0.35 * a
          : 1 - 0.35 * b
        : 0.93 + 0.14 * sin(a * PI);
    if (a < 0.028 || (kind === 'weave' && b < 0.05)) tone *= 0.48;
  } else if (kind === 'brass') tone = 0.9 + 0.1 * sin(v * 11 + u) + 0.035 * grit;
  return sat(tone);
}
export async function atlas(tile) {
  const width = tile * atlasSide,
    guard = tile / 32,
    data = Buffer.alloc(width * width * 3),
    light = Buffer.alloc(width * width * 3);
  for (let k = 0; k < swatches.length; k++)
    for (let y = 0; y < tile; y++)
      for (let x = 0; x < tile; x++) {
        const value = relief(
          swatches[k],
          sat((x - guard) / (tile - 2 * guard)),
          sat((tile - y - guard) / (tile - 2 * guard)),
        );
        const idx = ((floor(k / atlasSide) * tile + y) * width + (k % atlasSide) * tile + x) * 3;
        const emission = vaultLights[swatches[k]];
        const glass = swatches[k] === 'windows';
        const reflection = glass ? 0.28 + 0.6 * (1 - y / tile) + 0.21 * value : 1;
        for (let c = 0; c < 3; c++) {
          data[idx + c] = Math.round(value * 255);
          if (emission) light[idx + c] = Math.round(emission[c] * reflection);
        }
      }
  const pack = (buf) =>
    sharp(buf, { raw: { width, height: width, channels: 3 } })
      .png({ palette: true, colours: 96, dither: 0 })
      .toBuffer();
  return Promise.all([
    pack(data),
    sharp(light, { raw: { width, height: width, channels: 3 } })
      .resize(128)
      .png()
      .toBuffer(),
  ]);
}

// Vector masters keep the wordmark and warning plaque legible in the small atlas.
export async function vaultPaint(tile, paint) {
  const marks = {
    hide: '<g fill="none" stroke="white" stroke-width="6"><path d="M10 43V7H23Q39 7 39 17Q39 27 24 27H11M26 27L41 44M52 16V44M52 5V11M90 20Q64 8 64 30Q64 49 90 40M102 5V44M103 33L125 15M110 27L127 44M163 19Q138 12 138 23Q138 28 151 30Q164 32 161 39Q158 46 135 41"/></g>',
    weave:
      [0, 120, 240]
        .map(
          (a) =>
            '<path transform="rotate(' +
            a +
            ' 25 25)" fill="white" d="M24 24C9 18 13 4 23 3C14 10 19 18 25 17C31 18 36 10 27 3C37 4 41 18 26 24Z"/>',
        )
        .join('') + '<circle cx="25" cy="25" r="11" stroke="white" stroke-width="2" fill="none"/>',
    carving: '<path d="M4 7H46M4 15H46M4 23H46M4 31H46M4 39H46" stroke="white" stroke-width="4"/>',
  };
  const plates = Object.entries(marks).map(([kind, mark]) => {
    const slot = swatches.indexOf(kind);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      tile +
      '" height="' +
      tile +
      '" viewBox="0 0 ' +
      (kind === 'hide' ? 174 : 50) +
      ' 50" preserveAspectRatio="none"><rect width="100%" height="100%" fill="#202326"/>' +
      mark +
      '</svg>';
    return { input: Buffer.from(svg), left: (slot % atlasSide) * tile, top: Math.floor(slot / atlasSide) * tile };
  });
  return sharp(paint).composite(plates).png({ palette: true, colours: 128, dither: 0 }).toBuffer();
}
