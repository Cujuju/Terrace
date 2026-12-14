const { PI, cos, sin } = Math;
export function tower({ box, panel, ring, band, low, at, beam, door, face, stairs }, name) {
  const keep = name === 'watchtower',
    n = keep ? 8 : 12,
    r = keep ? 2.41 : 3.32;
  const drum = (m, y, h, a, b = a, cap = false) => band(m, 0, y + h / 2, 0, a, b, h, n, cap);
  const parapet = keep ? 10.3 : 6.24;
  drum('basalt', 0, 0.53, r + 0.41, r + 0.32, true);
  drum('stone', 0.53, 1.36, r + 0.28, r, true);
  drum('stone', 1.89, parapet - 1.89, r, r - 0.42);
  drum('limestone', 1.72, 0.2, r + 0.16, r + 0.15, true);
  drum('flint', parapet - 0.43, 0.44, r - 0.26, r + 0.2, true);
  drum('chalk', parapet, 0.22, r + 0.32, r + 0.32, true);
  drum('stone', parapet + 0.22, 0.77, r + 0.2, r + 0.2, true);
  const floor = parapet + 0.99;
  const overhang = keep ? r - 0.18 : r + 1.02;
  const height = keep ? 3.49 : 2.13,
    top = floor + height + (keep ? 1.31 : 0);
  ring(n, 0, (i) => {
    const apothem = cos(PI / n);
    box('basalt', 0, parapet - 0.3, (r - 0.13) * apothem, 0.47, 0.81, 0.71, 0.58, 0.86);
    if (keep) {
      box('stone', 0, floor + 0.42, (r - 0.1) * apothem, 0.95, 0.89, 0.61);
      box('chalk', 0, floor + 0.85, (r - 0.1) * apothem, 1.08, 0.15, 0.72);
      box('beam', 0, floor + 0.67, 1.38, 0.19, 1.43, 0.23);
      panel('ink', 0, 4.12, (r - 0.11) * apothem, 0.28, 1.41);
      box('limestone', 0, 3.4, (r - 0.1) * apothem, 0.73, 0.16, 0.39);
      panel('ink', 0, 8.13, (r - 0.29) * apothem, 0.43, 1.61);
      box('limestone', 0, 7.32, (r - 0.29) * apothem, 0.8, 0.16, 0.35);
      if (i % 2 === 0) panel('barn', 0, parapet - 0.21, r + 0.3, 0.92, 2.49);
    } else {
      for (const y of [4.55, 5.38]) {
        panel('pitch', 0, y, (r - 0.22) * apothem, 0.45, 0.46);
        box('chalk', 0, y - 0.31, (r - 0.21) * apothem, 0.78, 0.14, 0.49);
      }
      panel('ink', 0, top + 0.48, 1.03, 0.28, 0.61);
    }
    if (!low)
      beam('copper', [0, top - height, overhang * apothem], [0, top, (keep ? 0.14 : 1.03) * apothem], 0.069);
  });
  if (keep) {
    drum('limestone', 5.87, 0.25, r - 0.12, r - 0.12, true);
    drum('pitch', floor, 1.45, 1, 1);
    drum('beam', floor + 1.21, 0.2, overhang, overhang, true);
  } else {
    drum('chalk', 3.72, 0.23, r + 0.03, r + 0.08, true);
    drum('beam', floor - 0.11, 0.22, overhang, overhang, true);
    drum('plaster', top - 0.05, 1.08, 1.04, 1.04, true);
    drum('beam', top + 0.94, 0.18, 1.43, 1.43, true);
    drum('rust', top + 1.12, 0.91, 1.43, 0.12, true);
  }
  drum(keep ? 'slate' : 'tile', top - height, height, overhang, keep ? 0.13 : 1.03, true);
  const spire = keep ? top : top + 2.02;
  band('gold', 0, spire + 0.13, 0, 0.22, 0.06, 0.37, 7);
  if (keep) {
    box('oak', 0, spire + 0.85, 0, 0.083, 1.71, 0.083);
    for (const s of [-1, 1]) {
      const flag = [
        [0, spire + 0.72, 0],
        [1.36, spire + 0.83, 0.2],
        [2.56, spire + 0.44, 0],
        [2.04, spire + 1, 0],
        [2.56, spire + 1.45, 0],
        [1.36, spire + 1.71, 0.2],
        [0, spire + 1.58, 0],
      ];
      for (const indices of [
        [0, 1, 5, 6],
        [1, 2, 3],
        [1, 3, 5],
        [3, 4, 5],
      ])
        face(
          'red',
          (s === 1 ? indices : indices.reverse()).map((i) => flag[i]),
        );
    }
  }
  door(0, 0.26, r + 0.13, 1.39, 2.26);
  stairs(0, 0, r + 1.01, 1.91, 0.29, 0.81, 2);
}
function arch({ face, box, panel, low }, x, y, z, r, h, paint) {
  const segments = low ? 6 : 10;
  panel(paint, x, y + h / 2, z, r * 2, h);
  const pt = (i, a) => [x + cos((i * PI) / segments) * a, y + h + sin((i * PI) / segments) * a, z + 0.02];
  for (let i = 0; i < segments; i++) {
    face(paint, [[x, y + h, z], pt(i, r), pt(i + 1, r)]);
    face(i === segments / 2 ? 'chalk' : 'limestone', [pt(i, r), pt(i, r + 0.2), pt(i + 1, r + 0.2), pt(i + 1, r)]);
  }
  box('stone', x, y - 0.09, z, r * 2 + 0.48, 0.2, 0.32);
  box('iron', x, y + h / 2 + r * 0.45, z + 0.05, 0.081, h + r, 0.08);
  box('iron', x, y + h, z + 0.06, r * 2, 0.093, 0.08);
}
export function works(k, name) {
  const { at, box, beam, panel, band, low, roof, door, stairs, gable, sides } = k;
  const mill = name === 'industrial-pump-house',
    y = mill ? 5.83 : 3.87,
    d = mill ? 8 : 10,
    rise = mill ? 2.21 : 1.76;
  box('flint', 0, 0.55, 0, 6.97, 1.1, d + 0.32);
  box(mill ? 'brick' : 'roman', 0, (y + 1.1) / 2, 0, 6.5, y - 1.1, d);
  gable(mill ? 'brick' : 'chalk', 0, y, 0, 6.5, d, rise);
  roof(mill ? 'slate' : 'tile', 0, y, 0, 7.92, d + 1.17, rise);
  for (const s of sides) {
    at(0, 0, (s * d) / 2, s === 1 ? 0 : PI, () => {
      box('chalk', 0, y - 0.14, 0, 6.69, 0.24, 0.37);
      if (s === 1) {
        door(0, 0.92, 0.16, 2.68, mill ? 3.46 : 2.29, mill ? 'pine' : 'door');
        stairs(0, 0, 1.87, 3.36, 0.99, 1.78, 5);
      } else arch(k, 0, 1.79, 0.07, 0.69, mill ? 2.31 : 0.94, mill ? 'glass' : 'shutter');
      for (const side of sides) {
        box(mill ? 'brick' : 'limestone', side * 2.91, y / 2, 0.13, 0.68, y, 0.7, 0.56, 0.53);
        if (mill) arch(k, side * 2.11, 2.02, 0.13, 0.35, 2.27, 'glass');
        else panel('pitch', side * 2.12, 2.76, 0.04, 0.42, 0.82);
      }
      if (mill) {
        for (let i = 0; i < 5; i++)
          panel('iron', (i - 2) * 0.28, y + 0.64, 0.04, 0.16, 1 - 0.25 * Math.abs(i - 2));
      } else {
        for (const side of sides) beam('maroon', [side * 3.42, y, 0.11], [0, y + rise, 0.11], 0.19);
        panel('frieze', 0, y + 0.21, 0.12, 5.82, 0.36);
      }
    });
    at(s * 3.25, 0, 0, (s * PI) / 2, () => {
      const bays = mill ? 3 : 5;
      for (let i = 0; i <= bays; i++) {
        const x = d * (i / bays - 0.5);
        box(mill ? 'brick' : 'limestone', x, (y - 0.14) / 2, 0.19, 0.72, y - 0.14, 1.13, 0.51, 0.47);
        box('stone', x, 0.54, 0.3, 0.86, 1.08, 1.05);
        box('chalk', x, y - 0.47, 0.27, 0.76, 0.31, 0.69);
        if (i === bays) break;
        const middle = x + d / bays / 2;
        if (mill) arch(k, middle, 1.77, 0.07, 0.76, 2.43, 'glass');
        else {
          panel('black', middle, 0.54, 0.181, 0.86, 0.54);
          panel('shutter', middle, 2.89, 0.04, 0.74, 0.93);
          box('maroon', middle, 1.31, 0, 1.65, 0.19, 0.22);
        }
      }
    });
  }
  if (mill) {
    // Roof monitor, ventilated ridge, and a detached octagonal flue on a rusticated base.
    box('iron', 0, y + rise - 0.06, 0, 1.71, 1.3, 5.63);
    for (const side of sides)
      at(side * 0.87, 0, 0, (side * PI) / 2, () => panel('glass', 0, y + rise + 0.23, 0.02, 5.32, 0.52));
    roof('shale', 0, y + rise + 0.59, 0, 2.11, 6.07, 0.43);
    at(3.89, 0, -3.37, 0, () => {
      box('basalt', 0, 1.18, 0, 2.17, 2.36, 2.17);
      band('brick', 0, 7.29, 0, 1.03, 0.61, 10.17, 8);
      for (const level of [2.45, 6.24, 10.43, 11.97]) {
        const radius = 1.22 - 0.043 * level;
        band('iron', 0, level, 0, radius, radius, 0.21, 8);
      }
      band('brick', 0, 12.63, 0, 0.86, 0.88, 0.58, 8);
      band('ink', 0, 12.94, 0, 0.65, 0.65, 0.06, 8);
    });
  } else {
    for (const side of sides) box('maroon', 0, y + rise + 0.17, side * (d / 2 + 0.54), 0.29, 0.48, 0.39);
    if (!low)
      for (const s of sides)
        for (let i = 0; i < 15; i++) box('copper', s * 3.91, y - 0.14, (i - 7) * 0.76, 0.26, 0.22, 0.36);
  }
}
