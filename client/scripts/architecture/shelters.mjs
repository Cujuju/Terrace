const { PI, sin, cos } = Math;

export function hearth({ at, band, ring, box, beam, low }, x, z) {
  at(x, 0, z, 0, () => {
    band('coal', 0, 0.08, 0, 0.89, 0.87, 0.16, 10);
    ring(low ? 8 : 11, 0.88, (i) =>
      box(i % 3 ? 'stone' : 'flint', 0, 0.16, 0, low ? 0.59 : 0.45, 0.31 + 0.12 * sin(i * 4), 0.37, 0.36, 0.29),
    );
    for (const s of [-1, 1]) beam('pitch', [-0.49, 0.21, -0.39 * s], [0.49, 0.29, 0.39 * s], 0.18);
  });
}
export function creel({ band, low }, x, y, z, r) {
  const n = low ? 7 : 10;
  band('woven', x, y + 0.57 * r, z, r * 0.73, r, 1.14 * r, n);
  band('edge', x, y + 1.19 * r, z, r * 1.1, r * 1.05, 0.15 * r, n);
  band('pitch', x, y + 1.28 * r, z, r * 0.84, r * 0.84, 0.03 * r, n);
}
function camp(k) {
  const { face, at, beam, band, low, box, sides } = k;
  at(-1.53, 0, -0.6, 0, () => {
    const n = low ? 10 : 14;
    const pt = (i, y, r) => [sin(((i - 0.5) * 2 * PI) / n) * r, y, cos(((i - 0.5) * 2 * PI) / n) * r];
    for (let i = 0; i < n; i++) {
      const stages = [
        [0, 2.54],
        [0.49, 2.36],
        [0.86, 2.21],
        [3.68, 1.07],
        [4.17, 0.87],
        [5.37, 0.31],
      ];
      for (let j = 0; j < stages.length - 1; j++) {
        const a = stages[j],
          b = stages[j + 1];
        const skin = i === 0 && j < 3 ? 'ink' : j === 1 || j === 3 ? 'rouge' : i % 3 ? 'canvas' : 'plaster';
        face(skin, [pt(i, ...a), pt(i + 1, ...a), pt(i + 1, ...b), pt(i, ...b)]);
      }
      if (i % 2 === 0 || !low) beam('beam', pt(i, 0, 2.59), pt(i, 5.51, 0.26), 0.114);
      if (i % 3 === 0) beam('oak', pt(i, 5.24, 0.32), pt(i, 6.84, -0.61), 0.13);
      if (i > 0) face('rouge', [pt(i, 0.84, 2.24), pt(i + 1, 0.84, 2.24), pt(i + 0.5, 1.69, 1.91)]);
    }
    for (const s of sides) {
      beam('edge', [s * 0.79, 0, 2.58], [0, 3.28, 1.2], 0.16);
      const flap = [
        [s * 0.79, 0, 2.58],
        [s * 1.5, 0.11, 2.31],
        [0, 3.28, 1.2],
      ];
      face('canvas', s === 1 ? flap : flap.reverse());
    }
    band('woven', 0, 5.44, 0, 0.37, 0.22, 0.47, 9);
  });
  hearth(k, 2.36, 1.34);
  at(2.78, 0, -1.19, 0.42, () => {
    for (const x of [-1, 1]) box('oak', x, 0.61, 0, 0.13, 1.22, 0.15);
    box('edge', 0, 1.14, 0, 2.24, 0.14, 0.14);
    for (let i = 0; i < 5; i++) box(i % 2 ? 'beam' : 'oak', 0, 0.12 + 0.16 * i, 0, 2.46 - 0.21 * i, 0.18, 0.69);
    creel(k, -1.62, 0, 0, 0.51);
  });
}

export function roundHut(k, kind) {
  const { low, box, band, beam, panel, face, ring, sides } = k;
  const reed = kind === 'reed-cone',
    nets = kind === 'net-draped-cone',
    pair = kind === 'twin-hut-yard';
  const n = low ? 10 : 16,
    eave = reed ? 1.51 : pair ? 1.9 : 2.29;
  const r = 2.54,
    peak = reed ? 6.22 : nets ? 4.22 : pair ? 4.73 : 5.21;
  band('stone', 0, 0.29, 0, r + 0.08, r, 0.58, n);
  band(reed ? 'woven' : 'plaster', 0, eave / 2 + 0.24, 0, r - 0.07, r - 0.21, eave - 0.48, n);
  band('beam', 0, 0.62, 0, r + 0.02, r + 0.02, 0.16, n);
  ring(n, 2.36, (i) => {
    if (i === 0) return;
    if (i % 2 === 0) box('oak', 0, eave / 2 + 0.21, 0, 0.16, eave - 0.28, 0.18);
    else if (!reed) panel(i % 4 === 1 ? 'paint' : 'barn', 0, 1.43, 0.046, 0.61, 0.57);
  });
  const coats = reed ? 4 : nets ? 2 : 3;
  for (let i = 0; i < coats; i++) {
    const f = i / coats,
      g = (i + 1) / coats;
    const a = 3.09 - 2.79 * f,
      b = 3.09 - 2.79 * g - 0.09;
    const y = eave + f * (peak - eave),
      h = (peak - eave) / coats;
    band(i === 0 ? 'reed' : 'oak', 0, y - 0.04, 0, a - 0.03, a, 0.23, n);
    band(i % 2 ? 'rush' : 'straw', 0, y + h / 2, 0, a, b, h, n);
    if (!low || i === 0) band('beam', 0, y + 0.22 * h, 0, a - (a - b) * 0.15, a - (a - b) * 0.26, 0.12, n, false);
  }
  band('pitch', 0, peak + 0.07, 0, 0.36, 0.3, 0.27, n);
  if (nets || kind === 'smoke-pit-hut') {
    band('ink', 0, peak + 0.21, 0, 0.42, 0.37, 0.43, n);
    band('reed', 0, peak + 0.59, 0, 0.84, 0, 0.44, n);
  } else if (!pair)
    for (const s of sides) beam('oak', [-s * 0.28, peak - 0.22, 0], [s * 0.48, peak + 0.82, 0], 0.14);
  if (!low) ring(n, 3, (i) => box(i % 2 ? 'straw' : 'reed', 0, eave - 0.082, 0, 0.32, 0.26, 0.24));
  box('pitch', 0, 0.95, 2.39, 1.39, 1.91, 0.33);
  panel(reed ? 'woven' : 'boards', 0, 0.91, 2.57, 1.03, 1.75);
  for (const s of sides) beam('beam', [s * 0.73, 0, 2.67], [s * 0.59, 1.94, 2.65], 0.16);
  box('edge', 0, 1.91, 2.63, 1.79, 0.22, 0.33);
  if (!pair) {
    for (const s of sides) beam('oak', [s * 0.81, 0, 3.27], [s * 0.79, 1.79, 3.19], 0.12);
    face(reed ? 'rouge' : 'woven', [
      [-1, 1.8, 3.43],
      [1, 1.8, 3.43],
      [1, 2.1, 2.36],
      [-1, 2.1, 2.36],
    ]);
    box('beam', 0, 1.78, 3.42, 2.14, 0.16, 0.14);
  }
}
function dome(k) {
  const { band, ring, at, box, beam, low, sides } = k;
  const n = low ? 10 : 16;
  for (let i = 0; i < 4; i++) {
    const r = (t) => 3.13 * cos((t * PI) / 8),
      y = (t) => 3.04 * sin((t * PI) / 8);
    band('woven', 0, (y(i) + y(i + 1)) / 2, 0, r(i), i === 3 ? 0 : r(i + 1), y(i + 1) - y(i), n, false);
    band(i % 2 ? 'beam' : 'reed', 0, y(i) + 0.1, 0, r(i) + 0.06, r(i) + 0.023, 0.21, n, false);
  }
  ring(n, 0, (i) => {
    if (low && i % 2) return;
    for (let j = 0; j < 4; j++) {
      const p = (t) => [0, 3.09 * sin((t * PI) / 8), 3.1 * cos((t * PI) / 8)];
      beam('oak', p(j), p(j + 1), 0.079);
    }
  });
  band('straw', 0, 3.03, 0, 0.55, 0.26, 0.23, n);
  box('ink', 0, 1, 2.76, 1.63, 2, 0.99);
  for (const s of sides) box('beam', s * 0.87, 1, 3.29, 0.18, 2, 0.21);
  box('reed', 0, 2.07, 3.03, 2.18, 0.32, 1.19);
  for (let i = 0; i < 3; i++)
    at(-3.4 + 0.44 * i, 0, -1 + i * 1.9, -1.81, () => {
      box('woven', 0, 0.94, 0, 2.01, 1.45, 0.11);
      box('oak', 0.93, 1, 0, 0.17, 2, 0.16);
      box('edge', 0, 1.68, 0, 2.13, 0.16, 0.18);
    });
}
export function shelter(k, name) {
  if (name === 'camp') camp(k);
  else if (name === 'windbreak-dome') dome(k);
  else roundHut(k, name);
}
