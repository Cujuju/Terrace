const { PI, sin, cos } = Math;

// Four battered terraces. A continuous stair from the apron to the sanctuary cuts through their front faces.
export function temple(k) {
  const { box, beam, face, band, ring, at, panel, low, sides, hip } = k;
  box('basalt', 0, 0.22, 0, 20, 0.44, 20);
  box('stone', 0, 0.54, 0, 19.94, 0.35, 19.94, 19.7, 19.7);
  const rise = 2.55,
    setback = 1.7;
  for (let i = 0; i < 4; i++) {
    const span = 19.5 - 2 * i * setback,
      y = 0.71 + i * rise;
    hip(i === 0 ? 'lichen' : 'stone', y, span, span, 1.87, span - 1.12, span - 1.12, false);
    hip('basalt', y + 1.84, span - 0.8, span - 0.8, 0.46, span - 0.8, span - 0.8, false);
    hip('limestone', y + 2.28, span - 0.54, span - 0.54, 0.27, span - 0.67, span - 0.67);
    ring(4, span / 2, () => {
      panel('frieze', 0, y + 2.068, -0.389, span - 1, 0.34);
      for (const side of sides) {
        const x = side * (span / 2 - 1.02);
        box('limestone', x, y + 0.94, -0.63, 1.21, 1.88, 1.32, 1.04, 0.48);
        if (!low) box('aqua', x, y + 1.7, -0.32, 1.16, 0.32, 0.32);
        const count = 4 - i;
        for (let j = 0; j < count; j++) {
          const a = side * (1.16 + (j * (span / 2 - 2.6)) / count);
          face(j % 2 ? 'aqua' : 'basalt', [
            [a - 0.41, y + 0.2, -0.035],
            [a + 0.41, y + 0.2, -0.035],
            [a + 0.41, y + 1.59, -0.45],
            [a - 0.41, y + 1.59, -0.45],
          ]);
          if (!low) box('limestone', a, y + 1.49, -0.45, 1.04, 0.28, 0.38);
        }
      }
    });
  }
  const top = 0.71 + 4 * rise,
    foot = 11.79,
    porch = 4.59;
  const steps = low ? 24 : 36;
  box('limestone', 0, top - 0.18, 3.97, 4.81, 0.36, 1.28);
  for (let i = 0; i < steps; i++) {
    const dz = (foot - porch) / steps,
      h = top / steps,
      z = foot - dz * i,
      y = (i + 1) * h;
    panel('stone', 0, y - h / 2, z, 4, h, 1, 0.14);
    face(i % 4 ? 'chalk' : 'limestone', [
      [-2, y, z],
      [2, y, z],
      [2, y, z - dz],
      [-2, y, z - dz],
    ]);
  }
  for (const side of sides) {
    // The paired ground portals flank the processional stair.
    const portal = side * 4.22;
    box('ink', portal, 1.49, 9.58, 1.35, 2.16, 0.47);
    for (const jamb of sides) box('limestone', portal + jamb * 0.8, 1.51, 9.64, 0.29, 2.23, 0.71);
    box('limestone', portal, 2.69, 9.61, 2.36, 0.41, 0.88);
    panel('frieze', portal, 2.71, 10.06, 2.15, 0.29, 0.44);
    const x = side * 2.13;
    const end = (z) => [x, ((foot - z) * top) / (foot - porch) + 0.34, z];
    beam('limestone', end(foot - 0.28), end(porch), 0.64, 0.74);
    beam('patina', [x, 1.42, foot - 0.28], [x, top + 1, porch], 0.32, 0.14);
    for (let i = 0; i < 4; i++) {
      const z = foot - (i * (foot - porch)) / 4;
      box('stone', x, (top * (i + 0.5)) / 4, z - 1.57, 0.59, top / 4, 3.14, 0.59, 0.19);
    }
    box('basalt', x, 0.68, 11, 1.33, 1.36, 1.6);
    box('aqua', x, 1.99, 10.87, 1.19, 0.83, 1.24, 0.91, 0.89);
    box('limestone', x, 2.46, 10.87, 1.36, 0.26, 1.19);
    panel('gold', x, 2, 11.53, 0.49, 0.39);
    panel('ink', x, 2, 11.55, 0.21, 0.22);
    box('limestone', x, 1.42, 11, 1.43, 0.44, 1.47, 1.2, 1.27);
    panel('frieze', x, 0.85, 11.81, 1.24, 0.65, 0.21);
  }
  at(0, top, 0, 0, () => {
    box('basalt', 0, 1.91, -0.48, 5.54, 3.82, 4.8);
    box('black', 0, 1.86, 1.94, 2.46, 3.72, 0.1);
    ring(4, 2.94, (i) => {
      for (const side of sides) {
        const x = side * 2.44;
        box('limestone', x, 1.89, 0, 0.78, 3.78, 0.66, 0.61, 0.6);
        box('aqua', x, 0.38, 0, 0.96, 0.76, 0.84);
        box('limestone', x, 3.41, 0, 1.03, 0.63, 0.86, 1.21, 1);
        panel('frieze', x, 1.94, 0.34, 0.46, 2.26, 0.22);
        if (i === 0) box('maroon', side * 1.49, 1.92, -0.38, 0.4, 3.84, 0.98);
      }
      if (i !== 0) {
        panel('aqua', 0, 1.93, -0.13, 3.82, 2.96);
        for (const x of [-1.28, 0, 1.28]) box('limestone', x, 1.91, -0.17, 0.49, 3.62, 0.61);
      }
      box('beam', 0, 3.8, 0.06, 7, 0.48, 0.69);
      panel('frieze', 0, 3.82, 0.415, 6.82, 0.42);
      // Sun disk and stepped rays on the lintel.
      box('maroon', 0, 4.34, 0.73, 1.03, 1.09, 0.53);
      at(0, 4.3, 1.01, 0, () => {
        const rays = low ? 12 : 18;
        const pt = (i, r) => [sin((i * 2 * PI) / rays) * r, cos((i * 2 * PI) / rays) * r, 0];
        for (let i = 0; i < rays; i++) {
          face('gold', [[0, 0, 0.24], pt(i + 1, 0.57), pt(i, 0.57)]);
          face(i % 2 ? 'copper' : 'gold', [pt(i + 1, 0.57), pt(i + 0.5, i % 2 ? 0.88 : 1.04), pt(i, 0.57)]);
        }
      });
    });
    hip('aqua', 4.03, 7.08, 7.08, 0.7, 7.49, 7.49);
    hip('limestone', 4.73, 7.68, 7.68, 0.27, 7.68, 7.68);
    hip('rust', 5, 7.28, 7.28, 1.15, 4.49, 4.49);
    hip('maroon', 6.15, 4.7, 4.7, 0.33, 4.38, 4.38);
    hip('limestone', 6.48, 4, 4, 0.28, 3.88, 3.88);
    band('aqua', 0, 6.92, 0, 1.45, 1.24, 0.35, 8);
    ring(4, 3.29, () => {
      for (const x of [-2.87, 2.87]) {
        box('limestone', x, 5.42, 0, 0.74, 1.03, 0.81, 0.62, 0.68);
        box('aqua', x, 6.04, 0, 0.61, 0.32, 0.63);
      }
    });
  });
}

// A chamfered concrete shell with a deeply set door and three collared glass lanterns.
export function ricks(k) {
  const { low, band, box, panel, face, at, sides, ring, beam, stairs } = k;
  const shell = (m, y, h, w, d, top) => {
    const corners = (W, D, Y) =>
      [
        [-W + 1, D],
        [W - 1, D],
        [W, D - 1],
        [W, -D + 1],
        [W - 1, -D],
        [-W + 1, -D],
        [-W, -D + 1],
        [-W, D - 1],
      ].map(([x, z]) => [x, Y, z]);
    const a = corners(w, d, y),
      b = corners(w - top, d - top, y + h);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      face(m, [a[i], a[j], b[j], b[i]]);
      face(m, [b[i], b[j], [0, y + h, 0]]);
    }
  };
  shell('graphite', 0, 0.54, 6.8, 4.95, 0);
  shell('cement', 0.54, 2.74, 6.68, 4.83, 0.57);
  shell('coal', 3.28, 0.36, 6.15, 4.3, 0);
  shell('acid', 3.64, 0.34, 6.07, 4.22, 0);
  shell('iron', 3.98, 0.27, 6.34, 4.46, 0.12);
  shell('graphite', 4.25, 0.25, 6.08, 4.2, 0.19);
  ring(4, 0, (i) => {
    const z = i % 2 ? 6.68 : 4.83,
      span = i % 2 ? 2.99 : 4.65;
    for (const s of sides) {
      for (const x of [s * span, s * span * 0.49]) {
        beam('graphite', [x, 0.23, z + 0.23], [x, 3.5, z - 0.46], 0.52, 0.65);
        box('iron', x, 3.77, z - 0.48, 0.44, 0.55, 0.37);
        box('ochre', x, 0.72, z + 0.5, 0.48, 0.42, 0.19);
        panel('lamp', x, 0.72, z + 0.61, 0.25, 0.16);
      }
      if (i !== 0) {
        const x = s * span * 0.74;
        box('coal', x, 1.93, z - 0.23, span * 0.38, 1.32, 0.33);
        for (let j = 0; j < (low ? 4 : 7); j++)
          box('iron', x, 1.45 + j * (low ? 0.31 : 0.16), z - 0.02, span * 0.35, 0.094, 0.24);
      }
    }
  });
  stairs(0, 0, 6.45, 3.92, 0.72, 1.69, 5, 'graphite');
  box('black', 0, 1.96, 4.78, 4, 2.68, 0.42);
  for (const s of sides) {
    box('iron', s * 0.72, 1.94, 5.04, 1.38, 2.4, 0.21);
    panel('graphite', s * 0.72, 1.94, 5.16, 1.09, 1.94);
    panel('acid', s * 0.72, 2.46, 5.17, 0.79, 0.13);
    box('cement', s * 1.97, 1.95, 5.13, 0.74, 3.9, 1.39, 0.59, 1.02);
    box('lamp', s * 1.52, 2.97, 5.48, 0.16, 0.41, 0.14);
  }
  box('coal', 0, 3.71, 5.03, 4.46, 1.03, 1.69);
  panel('lettering', 0, 3.71, 5.89, 3.23, 0.93);
  box('graphite', 0, 4.29, 4.87, 4.91, 0.19, 2.23);
  for (let i = -7; i < 7; i++)
    face(i % 2 ? 'ochre' : 'coal', [
      [i * 0.2, 0.61, 5.22],
      [(i + 1) * 0.2, 0.61, 5.22],
      [(i + 2) * 0.2, 0.84, 5.22],
      [(i + 1) * 0.2, 0.84, 5.22],
    ]);
  for (const s of sides) {
    box('graphite', s * 3.42, 1.95, 4.6, 1.89, 1.93, 0.51);
    panel(s === 1 ? 'insignia' : 'grille', s * 3.42, 1.95, 4.87, 1.77, 1.77);
  }
  for (const side of sides) {
    for (const z of [-3.34, 2.84]) {
      box('iron', side * 4.13, 4.55, z, 2.6, 0.14, 0.37);
      for (let j = 0; j < 6; j++) {
        const x = side * 4.13 - 0.97 + j * 0.34;
        face('ochre', [
          [x, 4.63, z + 0.18],
          [x + 0.16, 4.63, z + 0.18],
          [x + 0.34, 4.63, z - 0.18],
          [x + 0.18, 4.63, z - 0.18],
        ]);
      }
    }
    box('iron', side * 5.58, 4.58, 0.05, 0.17, 0.16, 6.3);
  }
  for (const [x, z, r] of [
    [0, -1.62, 2.24],
    [-2.68, 1.46, 1.77],
    [2.68, 1.46, 1.77],
  ]) {
    at(x, 4.5, z, 0, () => {
      const n = low ? 8 : 12;
      band('black', 0, 0.19, 0, r * 1.1, r, 0.38, n);
      band('iron', 0, 0.47, 0, r * 1.02, r, 0.2, n);
      band('acid', 0, 1.07, 0, r * 0.94, r * 0.71, 1.04, n);
      band('graphite', 0, 1.72, 0, r * 0.83, r * 0.74, 0.3, n);
      band('iron', 0, 1.91, 0, r * 0.67, r * 0.65, 0.12, n);
      band('acid', 0, 1.99, 0, r * 0.54, r * 0.54, 0.07, n);
      ring(n / 2, 0, () => {
        box('iron', 0, 2.01, r * 0.52, 0.14, 0.19, r * 0.59);
        if (!low) box('cement', 0, 2.13, r * 0.68, 0.12, 0.09, 0.14);
      });
      band('coal', 0, 2.05, 0, r * 0.38, r * 0.35, 0.1, n);
      at(0, 0, 0, PI / n, () =>
        ring(n, 0, () => beam('graphite', [0, 0.49, r * 0.96], [0, 1.69, r * 0.72], 0.15, 0.18)),
      );
    });
  }
  for (const s of sides) {
    box('coal', s * 4.46, 4.72, -1.85, 1.62, 0.45, 2.93);
    for (let i = 0; i < (low ? 5 : 9); i++)
      box('iron', s * 4.46, 4.98, -3 + i * (low ? 0.57 : 0.29), 1.42, 0.14, 0.14);
    band('iron', s * 4.89, 4.73, 2.56, 0.29, 0.24, 0.49, 8);
    band('signal', s * 4.89, 5.1, 2.56, 0.19, 0.16, 0.29, 8);
  }
}
