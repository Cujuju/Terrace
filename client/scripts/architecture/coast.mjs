import { shelter, roundHut, hearth, creel } from './shelters.mjs';
const { PI, cos, sin } = Math;

function catchOfDay({ face, at, box }, x, y, z, angle = 0) {
  at(x, y, z, angle, () => {
    const tail = [0, 0.32, 0],
      head = [0, -0.49, 0];
    const fins = [
      [0.21, -0.11, 0],
      [0, -0.06, -0.15],
      [-0.21, -0.11, 0],
      [0, -0.06, 0.15],
    ];
    for (let i = 0; i < 4; i++) {
      const a = fins[i],
        b = fins[(i + 1) % 4];
      face(i % 2 ? 'foam' : 'blue', [tail, b, a]);
      face('foam', [head, a, b]);
    }
    box('ink', 0.02, -0.27, 0.107, 0.084, 0.079, 0.06);
    const fin = [tail, [-0.17, 0.54, 0], [0.17, 0.54, 0]];
    face('jade', fin);
    face('blue', fin.reverse());
  });
}
function rack(k, x, z, count, plain) {
  const { box, beam, sides } = k;
  for (const s of sides) {
    beam('beam', [x + s * 1.52, 0, z], [x + s * 1.37, 2.16, z], 0.14);
    box('woven', x + s * 1.39, 1.93, z, 0.24, 0.34, 0.26);
  }
  box('edge', x, 1.95, z, 3.68, 0.16, 0.16);
  if (!plain)
    for (let i = 0; i < count; i++) {
      const X = x + (i - (count - 1) / 2) * 0.56;
      box('oak', X, 1.71, z, 0.054, 0.52, 0.054);
      catchOfDay(k, X, 1.11, z, i * 0.45 - 0.52);
    }
}
function raised(k, store) {
  const { box, beam, band, hip, panel, low, sides, door, stairs } = k;
  const deck = store ? 1.96 : 1.63,
    h = store ? 2.18 : 2.58;
  for (const s of sides) {
    for (const z of store ? [-1.63, 1.63] : [-1.91, 0, 1.91]) {
      box('beam', s * 1.93, deck / 2, z, 0.34, deck, 0.37);
      if (store) band('flint', s * 1.93, deck - 0.33, z, 0.69, 0.52, 0.27, low ? 7 : 10);
      else box('woven', s * 1.93, deck - 0.45, z, 0.39, 0.31, 0.43);
    }
    beam('oak', [s * 1.93, 0.14, -1.78], [s * 1.93, deck, 1.78], 0.16);
    beam('oak', [s * 1.93, 0.14, 1.78], [s * 1.93, deck, -1.78], 0.16);
    for (const t of sides) box('beam', s * 2.03, deck + h / 2, t * 1.87, 0.24, h, 0.23);
    box('oak', s * 2.04, deck + h * 0.57, 0, 0.19, 0.18, 4.08);
    if (!store)
      k.at(2.04 * s, 0, 0, (s * PI) / 2, () => {
        box('beam', 0, deck + 1.46, 0, 1.86, 1.24, 0.21);
        panel('shutter', 0, deck + 1.46, 0.13, 1.63, 1.01);
      });
  }
  box('boards', 0, deck - 0.13, store ? 0 : 0.39, 5.03, 0.31, store ? 4.6 : 5.88);
  box(store ? 'woven' : 'plaster', 0, deck + h / 2, 0, 4.01, h, 3.72);
  const y = deck + h;
  hip('pitch', y - 0.21, 5.48, 4.97, 0.27, 5.38, 4.95);
  hip(store ? 'straw' : 'reed', y, 5.64, 5.19, 1.24, 3.01, 2.44);
  hip('rush', y + 1.15, 3.42, 2.81, 0.93, 1.82, 0.43);
  box('beam', 0, y + 2.11, 0, 2.43, 0.26, 0.35);
  if (!low) for (const x of [-1.76, -0.86, 0, 0.86, 1.76]) box('woven', x, y - 0.08, 2.46, 0.22, 0.42, 0.21);
  for (const s of sides)
    for (const t of sides) beam('oak', [s * 2.77, y, t * 2.53], [s * 0.89, y + 2.15, t * 0.21], 0.12);
  if (store) {
    box('pitch', 0, deck + 1.07, 1.87, 1.82, 1.92, 0.23);
    panel('boards', 0, deck + 1.07, 2, 1.54, 1.66);
    for (const s of sides) beam('oak', [s * 0.64, 0, 3.34], [s * 0.64, deck + 0.38, 2.1], 0.16);
    for (let i = 1; i <= 5; i++) box('edge', 0, 0.39 * i, 3.34 - i * 0.21, 1.42, 0.14, 0.14);
  } else {
    door(0, deck, 1.92, 1.45, 2.12, 'pine');
    stairs(0, 0, 5.34, 1.69, deck, 2.05, 7, 'oak');
    for (const s of sides) {
      for (const x of [0.98, 2.34]) box('beam', x * s, deck + 0.46, 3.18, 0.13, 1, 0.13);
      box('edge', 1.68 * s, deck + 0.97, 3.18, 1.68, 0.13, 0.16);
      if (!low) box('woven', s * 1.69, deck + 0.51, 3.18, 1.3, 0.69, 0.07);
    }
    creel(k, -1.57, deck, 2.48, 0.44);
  }
}

function hull({ box, face, beam, low, door }) {
  box('stone', 0, 0.31, 0, 4.24, 0.62, 6.23);
  box('plaster', 0, 1.39, 0, 4.06, 1.69, 6.06);
  door(0, 0, 3.07, 1.42, 2.07, 'paint');
  const segments = low ? 8 : 12,
    ribs = low ? 6 : 10;
  function pt(i, j) {
    const t = (i / segments) * 2 - 1,
      theta = (j * PI) / ribs;
    return [
      -2.59 * cos(theta) * (1 - 0.92 * t ** 4),
      2.22 + 0.77 * t ** 4 + 1.96 * sin(theta) * (1 - 0.24 * t * t),
      -4.36 * t,
    ];
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < ribs; j++) {
      face(j === 0 || j === ribs - 1 ? 'pine' : j % 2 ? 'oak' : 'edge', [
        pt(i, j),
        pt(i, j + 1),
        pt(i + 1, j + 1),
        pt(i + 1, j),
      ]);
      if (i % 2 === 0) beam('pitch', pt(i, j), pt(i, j + 1), 0.13);
    }
    beam('beam', pt(i, ribs / 2), pt(i + 1, ribs / 2), 0.22);
  }
  for (const i of [0, segments]) {
    beam('beam', pt(i, 0), pt(i, ribs / 2), 0.36);
    beam('beam', pt(i, ribs), pt(i, ribs / 2), 0.24);
  }
}
function longHut(k, name) {
  const { box, beam, roof, door, hip, gable, sides, low } = k;
  if (name === 'upturned-hull') return hull(k);
  const frame = name === 'lashed-a-frame',
    turf = name === 'turf-roof-on-stone';
  const y = frame ? 0.28 : 2.47,
    w = frame ? 5.27 : 6.26,
    d = frame ? 5.51 : 4.69,
    h = frame ? 5.24 : 1.87;
  if (!frame) {
    box('stone', 0, 0.57, 0, w - 0.74, 1.13, d - 0.73);
    box('plaster', 0, y * 0.72, 0, w - 0.96, y * 0.6, d - 0.96);
  }
  if (turf) {
    hip('pitch', y - 0.2, w, d, 0.34, w, d);
    hip('moss', y + 0.12, w + 0.19, d + 0.16, 1.21, 3.4, 2.04);
    hip('sod', y + 1.15, 3.96, 2.65, 0.64, 2.54, 1.19);
    box('flint', 1.49, 4, -0.29, 0.86, 1.73, 0.81);
    box('stone', 1.49, 4.84, -0.29, 1.04, 0.24, 1.03);
    box('ink', 1.49, 4.98, -0.29, 0.69, 0.08, 0.69);
    for (const s of sides) beam('beam', [s * 1.18, 0, 2.57], [s * 1.04, 2.64, 1.91], 0.17);
    roof('sod', 0, 2.41, 2.09, 2.56, 1.56, 0.82);
    gable('boards', 0, 2.41, 2.09, 2.44, 1.47, 0.81);
  } else {
    gable(frame ? 'woven' : 'boards', 0, y - 0.05, 0, w - 0.46, d - 0.76, h);
    roof(frame ? 'reed' : 'straw', 0, y, 0, w, d, h);
    for (const s of sides) {
      for (const t of sides)
        beam('oak', [(s * w) / 2, y, (t * d) / 2], [-s * 0.41, y + h + 0.54, (t * d) / 2], 0.18);
      box('woven', 0, y + h, (s * d) / 2, 0.49, 0.56, 0.53);
      for (let j = 1; j < (frame ? 4 : 2); j++) {
        const t = j / (frame ? 4 : 2);
        box('beam', ((s * w) / 2) * (1 - t), y + h * t, 0, 0.18, 0.16, d + 0.09);
      }
      if (frame && !low) for (const z of [-1.46, 0, 1.46]) beam('edge', [(s * w) / 2, y, z], [0, y + h, z], 0.12);
    }
  }
  if (!frame)
    for (const s of sides)
      k.at(s * (w / 2 - 0.46), 0, 0, (s * PI) / 2, () => {
        box('beam', 0, 1.71, 0, 1.44, 0.91, 0.16);
        k.panel('shutter', 0, 1.71, 0.09, 1.21, 0.73);
        for (const x of [-1.81, 1.81]) box('oak', x, 1.77, 0, 0.18, 1.45, 0.19);
      });
  door(frame ? 0 : -0.93, 0, d / 2 - 0.36, 1.37, 2.15, turf ? 'barn' : 'door');
}
function net(k) {
  const { beam, box, low, at } = k;
  at(1.72, 0, 2.18, 0.96, () => {
    const n = low ? 5 : 8;
    const p = (i, j) => [
      i * 0.58 - 1.45,
      3.32 - 0.43 * sin((i * PI) / 5) - (j * 2.87) / n,
      0.63 * sin((i * PI) / 5) + (j * 0.91) / n,
    ];
    for (let i = 0; i <= 5; i++) {
      if (i === 0 || i === 5) beam('beam', [i * 0.58 - 1.45, 0, 1.1], [i * 0.58 - 1.45, 3.6, 0], 0.13);
      box(i % 2 ? 'rush' : 'rouge', ...p(i, 0), 0.29, 0.32, 0.26);
      for (let j = 0; j < n; j++) {
        beam('patina', p(i, j), p(i, j + 1), 0.043);
        if (i < 5) beam('patina', p(i, j), p(i + 1, j), 0.045);
      }
    }
    catchOfDay(k, -0.49, 1.97, 1.13);
    catchOfDay(k, 0.48, 1.58, 1.21);
  });
}
export function coast(k, name, plain) {
  const { at, band, box, low } = k;
  switch (name) {
    case 'hut':
    case 'camp':
      return shelter(k, name);
    case 'prehistoric-granary':
      return raised(k, true);
    case 'stilted-hut':
      raised(k, false);
      if (!plain) catchOfDay(k, 1.52, 2.4, 3.34);
      return;
    case 'smoke-pit-hut':
      at(-1.68, 0, -0.5, -0.21, () => roundHut(k, name));
      hearth(k, 2.61, 1.11);
      rack(k, 2.61, 1.11, 3, plain);
      return;
    case 'twin-hut-yard':
      band('sand', 0, 0.06, 0, 6.69, 6.58, 0.12, low ? 14 : 22);
      at(-2.83, 0.12, -1.47, 0.36, () => roundHut(k, name));
      at(2.94, 0.12, -0.11, -0.41, () => roundHut(k, 'hut'));
      rack(k, -1.19, 4.19, 4, plain);
      creel(k, 2.12, 0.12, 4, 0.63);
      return;
    case 'reed-cone':
    case 'windbreak-dome':
    case 'net-draped-cone':
      shelter(k, name);
      if (name === 'net-draped-cone') return net(k);
      break;
    case 'drying-rack-long-hut':
    case 'lashed-a-frame':
    case 'turf-roof-on-stone':
    case 'upturned-hull':
      longHut(k, name);
      if (name === 'drying-rack-long-hut') return rack(k, 1.38, 3.41, 4, false);
      break;
    default:
      throw Error('Missing design for ' + name);
  }
  const z = name === 'turf-roof-on-stone' ? 2.67 : 3.14;
  box('boards', 1.72, 0.37, z, 1.87, 0.73, 0.74);
  box('edge', 1.72, 0.78, z, 2.08, 0.14, 0.89);
  creel(k, -1.73, 0, z, 0.55);
  if (!plain) for (const x of [1.29, 2.09]) catchOfDay(k, x, 0.53, z + 0.49, x);
}
