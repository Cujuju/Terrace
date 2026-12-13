const { PI, cos, sin } = Math;

function stack({ box, band, sides }, x, z, base, top) {
  box('brick', x, (base + top) / 2, z, 0.91, top - base, 0.86);
  box('stone', x, top - 0.43, z, 1.03, 0.21, 0.99);
  box('chalk', x, top, z, 1.11, 0.22, 1.05);
  for (const s of sides) {
    band('maroon', x + s * 0.25, top + 0.33, z, 0.2, 0.17, 0.56, 7);
    band('copper', x + s * 0.25, top + 0.61, z, 0.21, 0.21, 0.12, 7);
    band('ink', x + s * 0.25, top + 0.68, z, 0.15, 0.15, 0.025, 7);
  }
}
function canopy({ sides, beam, face, panel, box }, x, y, z, w) {
  for (const s of sides)
    beam('beam', [x + s * w * 0.44, y - 0.96, z], [x + s * w * 0.44, y - 0.54, z + 1.42], 0.12);
  for (let i = 0; i < 9; i++) {
    const a = x - w / 2 + (w * i) / 9,
      b = a + w / 9,
      m = i % 2 ? 'chalk' : 'red';
    face(m, [
      [a, y - 0.55, z + 1.45],
      [b, y - 0.55, z + 1.45],
      [b, y, z],
      [a, y, z],
    ]);
    panel(m, (a + b) / 2, y - 0.68, z + 1.45, w / 9, 0.28);
    face(m, [
      [a, y - 0.82, z + 1.45],
      [(a + b) / 2, y - 1, z + 1.45],
      [b, y - 0.82, z + 1.45],
    ]);
  }
  box('edge', x, 0.54, z + 0.49, w - 0.51, 1, 0.87);
  box('boards', x, 1.13, z + 0.54, w - 0.36, 0.2, 1.09);
}
function hall(k) {
  const { beam, box, face, at, low, sides, door, stairs, roof, gable, window } = k;
  box('stone', 0, 0.35, 0, 6.46, 0.7, 13.7);
  box('boards', 0, 1.57, 0, 6, 2.05, 13.2);
  gable('boards', 0, 2.56, 0, 7.01, 13.2, 4.19);
  box('beam', 0, 2.73, 0, 6.24, 0.37, 13.27);
  const bays = low ? 6 : 10;
  const eave = (t) => 2.34 + 0.65 * t * t,
    ridge = (t) => 5.95 + 1.02 * t * t;
  for (const s of sides) {
    for (let i = 0; i < bays; i++) {
      const a = (2 * i) / bays - 1,
        b = (2 * (i + 1)) / bays - 1;
      const edge = (t) => [s * 3.72, eave(t), -s * 7.51 * t],
        peak = (t) => [0, ridge(t), -s * 7.51 * t];
      face('rust', [edge(a), edge(b), peak(b), peak(a)], 0.38);
      if (i === 0 || i === bays - 1) face('pitch', [peak(a), peak(b), edge(b), edge(a)], 0.38);
      beam('beam', edge(a), edge(b), 0.27);
      if (s === 1) beam('pitch', peak(a), peak(b), 0.27);
      if (i % 2 === 0) beam('beam', edge(a), peak(a), 0.23);
    }
    const z = s * 7.51;
    beam('beam', [s * 3.94, 2.71, z], [-s * 0.68, 7.68, z], 0.29);
    beam('edge', [s * 3.94, 2.84, z], [0, 7.09, z], 0.1);
    beam('beam', [-s * 3.94, 2.71, z], [s * 0.68, 7.68, z], 0.29);
    beam('oak', [0, 6.72, z - s * 0.58], [0, 7.95, z + s * 0.49], 0.38);
    beam('edge', [0, 7.9, z + s * 0.34], [0, 7.65, z + s * 1.36], 0.43, 0.35);
    beam('beam', [0, 7.48, z + s * 0.35], [0, 7.35, z + s * 1.12], 0.2);
    at(0, 0, s * 6.65, s === 1 ? 0 : PI, () => {
      box('beam', 0, 2.65, 0, 6.4, 0.33, 0.28);
      box('frieze', 0, 3.13, 0, 5.83, 0.53, 0.22);
      for (const x of [-2.85, -1.45, 0, 1.45, 2.85])
        box('pitch', x, 4.53 - Math.abs(x) * 0.56, 0, 0.21, 3.49 - Math.abs(x) * 1.08, 0.32);
      if (s === 1) {
        door(0, 0.49, 0, 1.88, 2.38);
        stairs(0, 0, 1.86, 3.34, 0.59, 1.73, 4);
        roof('rust', 0, 2.68, 0.79, 3.75, 2.06, 1.25);
        gable('frieze', 0, 2.68, 0.79, 3.6, 1.9, 1.21);
        for (const x of [-1.4, 1.4]) box('oak', x, 1.66, 1.45, 0.31, 2.67, 0.31);
      }
    });
    at(s * 3.01, 0, 0, (s * PI) / 2, () => {
      for (let i = -3; i <= 3; i++) box('beam', i * 2.13, 1.59, 0, 0.26, 2.5, 0.28);
      for (let i = -3; i < 3; i++) {
        const x = (i + 0.5) * 2.13;
        if (i === -2 || i === 1) {
          window(x, 1.73, 0.05, 1.15, 0.73);
          continue;
        }
        const point = (j) => [x + 0.58 * sin((j * PI) / 5), 1.56 + 0.58 * cos((j * PI) / 5), 0.16];
        for (let j = 0; j < 10; j++) face(j < 5 ? 'barn' : 'chalk', [[x, 1.56, 0.36], point(j + 1), point(j)]);
        if (!low) box('gold', x, 1.56, 0.35, 0.27, 0.27, 0.13);
      }
    });
  }
}
export function house(k, name) {
  if (name === 'longhouse') return hall(k);
  const { box, beam, at, low, sides, door, stairs, roof, gable, window, panel, band } = k;
  const cottage = name === 'stone-cottage',
    shop = name === 'renaissance-workshop';
  const w = cottage ? 7.8 : 6.8,
    d = cottage ? 5.5 : 8.1,
    eaves = cottage ? 4.24 : 5.7,
    peak = cottage ? 3.25 : 3.04;
  box('stone', 0, 0.36, 0, w + 0.19, 0.72, d + 0.16);
  box(cottage ? 'stone' : shop ? 'plaster' : 'chalk', 0, (eaves + 0.6) / 2, 0, w, eaves - 0.6, d);
  if (!cottage) {
    box('beam', 0, 2.83, 0, w + 0.65, 0.38, d + 0.65);
    box('chalk', 0, 4.35, 0, w + 0.43, 2.7, d + 0.42);
  }
  const front = d / 2;
  gable(cottage ? 'stone' : 'chalk', 0, eaves, 0, w + 0.4, d + 0.39, peak);
  roof(cottage ? 'tile' : 'rust', 0, eaves, 0, w + 1.37, d + 1.57, peak);
  stack(k, w * 0.34, -d * 0.22, eaves - 0.69, eaves + peak + 0.24);
  for (const s of sides) {
    at(0, 0, s * front, s === 1 ? 0 : PI, () => {
      if (cottage) {
        for (const side of sides) {
          window(side * 2.39, 2.27, 0.07, 1.06, 1.56, true);
          for (let i = 0; i < 6; i++)
            box(i % 2 ? 'chalk' : 'stone', side * 3.63, 0.41 + i * 0.68, 0.02, i % 2 ? 0.75 : 0.52, 0.65, 0.37);
        }
      } else {
        for (const x of [-3.3, -1.55, 1.55, 3.3]) box('beam', x, 1.61, 0, 0.24, 2.79, 0.32);
        for (const x of [-3.46, -1.3, 1.3, 3.46]) box('pitch', x, 4.31, 0.26, 0.24, 2.74, 0.23);
        for (const side of sides) beam('beam', [side * 3.39, 3.04, 0.3], [side * 1.35, 5.64, 0.3], 0.16, 0.16);
        window(0, 4.29, 0.31, 1.38, 1.61, true);
        if (shop && s === 1) {
          box('beam', 0, 3.24, 0.64, 3.42, 0.21, 0.94);
          for (let i = -4; i <= 4; i++) box('oak', i * 0.38, 3.68, 1.08, 0.1, 0.85, 0.12);
          box('edge', 0, 4.08, 1.08, 3.44, 0.12, 0.13);
        }
      }
      box('beam', 0, eaves, 0.22, w + 0.52, 0.26, 0.31);
      box('beam', 0, eaves + peak / 2, 0.26, 0.23, peak, 0.24);
      for (const side of sides) {
        beam('beam', [side * w * 0.44, eaves, 0.27], [0, eaves + peak - 0.3, 0.27], 0.17);
        if (!low) beam('oak', [side * w * 0.28, eaves, 0.25], [0, eaves + peak * 0.61, 0.25], 0.13);
      }
      window(0, eaves + 0.92, 0.39, 0.86, 1.02);
      if (s === 1 && shop) {
        door(2.39, 0.05, 0.09, 1.33, 2.37, 'paint');
        panel('ink', -1.02, 1.46, 0.19, 4.34, 2.11);
        canopy(k, -0.98, 2.98, 0.28, 4.72);
        for (let i = 0; i < 5; i++)
          band(['copper', 'jade', 'plaster'][i % 3], -2.5 + i * 0.65, 1.46, 0.92, 0.23, 0.15, 0.48, 7);
      } else if (s === 1) {
        door(0, 0.29, 0.08, 1.57, 2.47, cottage ? 'paint' : 'door');
        stairs(0, 0, 1.24, 2.72, 0.36, 1.18, 3);
        for (const side of sides) box('oak', side * 1.19, 1.49, 0.94, 0.2, 2.58, 0.21);
        roof(cottage ? 'slate' : 'rust', 0, 2.78, 0.72, 3.17, 1.71, 0.93);
        gable('boards', 0, 2.78, 0.72, 3.1, 1.58, 0.92);
        if (!cottage) for (const side of sides) window(side * 2.42, 1.63, 0.06, 0.91, 1.38);
      } else window(0, 1.68, 0.08, 1.53, 1.59, true);
    });
    at((s * w) / 2, 0, 0, (s * PI) / 2, () => {
      if (cottage) {
        window(0, 2.23, 0.1, 1.49, 1.66, true);
        return;
      }
      for (const x of [-3.97, -1.33, 1.33, 3.97]) {
        box('beam', x, 1.56, 0.02, 0.25, 2.84, 0.29);
        box('pitch', x, 4.38, 0.27, 0.21, 2.78, 0.26);
        if (!low) beam('oak', [x, 2.29, 0.06], [x, 2.79, 0.49], 0.21);
      }
      for (const x of [-2.65, 0, 2.65]) {
        if (x === 0) {
          beam('beam', [-1.31, 3, 0.3], [1.31, 5.63, 0.3], 0.2);
          beam('beam', [1.31, 3, 0.3], [-1.31, 5.63, 0.3], 0.2);
        } else window(x, 4.36, 0.31, 1.16, 1.49, shop);
        window(x, 1.69, 0.06, 1.27, 1.19);
      }
      box('beam', 0, eaves, 0.23, d + 0.71, 0.25, 0.32);
    });
  }
  // A projecting dormer breaks up the long slope opposite the chimney.
  if (shop) {
    at(w * 0.32, eaves + peak * 0.27, d * 0.17, PI / 2, () => {
      box('boards', 0, 0.55, -0.58, 2.23, 1.34, 1.84);
      roof('scales', 0, 1.19, -0.67, 2.74, 2.37, 1.34);
      gable('plaster', 0, 1.18, -0.58, 2.21, 1.86, 1.21);
      window(0, 0.59, 0.37, 1.45, 1.01);
      box('beam', 0, 1.53, 0.61, 0.16, 0.19, 1.41);
      band('gold', 0, 1.15, 1.27, 0.17, 0.16, 0.51, 7);
    });
    return;
  }
  at(-w * 0.31, eaves + peak * 0.25, d * 0.12, -PI / 2, () => {
    box('boards', 0, 0.53, -0.51, 1.84, 1.17, 1.56);
    gable('chalk', 0, 1.11, -0.62, 1.84, 1.87, 0.87);
    roof('slate', 0, 1.11, -0.65, 2.32, 2.37, 0.92);
    window(0, 0.59, 0.31, 1.03, 0.78);
  });
}
