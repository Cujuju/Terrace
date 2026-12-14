import { Color, Vector3 } from 'three';
import { palette, atlasUV } from './surfaces.mjs';

const { cos, sin, PI, min, abs } = Math;
export function kit(low) {
  const positions = [],
    uv = [],
    colors = [],
    indices = [];
  const sides = [-1, 1];
  let frame = [0, 0, 0, 0];
  function point([x, y, z]) {
    const [a, b, c, t] = frame;
    return [a + x * cos(t) + z * sin(t), b + y, c + z * cos(t) - x * sin(t)];
  }
  function at(x, y, z, t, fn) {
    const old = frame;
    frame = [...point([x, y, z]), frame[3] + t];
    fn();
    frame = old;
  }
  function face(paint, verts, u = 1, v = 1) {
    const [kind, tint] = palette[paint].split(' '),
      rgb = new Color('#' + tint).toArray();
    const start = positions.length / 3;
    const variation = 0.94 + 0.06 * Math.sin(start * 12.41);

    for (let j = 0; j < verts.length; j++) {
      const s = j === 0 || j === 3 ? 0 : verts.length === 3 && j === 2 ? 0.5 : 1,
        t = j > 1 ? 1 : 0;
      positions.push(...point(verts[j]));
      uv.push(...atlasUV(kind, s * u, t * v));
      colors.push(...rgb.map((c) => c * variation));
    }
    indices.push(start, start + 1, start + 2);
    if (verts.length === 4) indices.push(start, start + 2, start + 3);
  }
  // A triangle entirely inside a solid convex course cannot contribute from any view.
  const solids = [];
  function exterior() {
    const visible = [];
    for (let i = 0; i < indices.length; i += 3) {
      const tri = indices.slice(i, i + 3);
      if (!solids.some((inside) => tri.every(inside))) visible.push(...tri);
    }
    return visible;
  }
  function course(m, x, y, z, w, h, d, W = w, D = d, cap = true) {
    if (cap) {
      const [X, Y, Z] = point([x, y, z]),
        c = cos(frame[3]),
        s = sin(frame[3]);
      const inset = 1e-6;
      solids.push((index) => {
        const i = index * 3,
          dy = positions[i + 1] - Y;
        if (abs(dy) >= h / 2 - inset) return false;
        const dx = positions[i] - X,
          dz = positions[i + 2] - Z,
          t = dy / h + 0.5;
        return (
          abs(dx * c - dz * s) < (w + t * (W - w)) / 2 - inset &&
          abs(dz * c + dx * s) < (d + t * (D - d)) / 2 - inset
        );
      });
    }
    const corners = (width, depth, Y) =>
      [
        [-width, depth],
        [width, depth],
        [width, -depth],
        [-width, -depth],
      ].map(([a, b]) => [x + a / 2, Y, z + b / 2]);
    const base = corners(w, d, y - h / 2),
      top = corners(W, D, y + h / 2);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4,
        span = i % 2 ? d : w,
        pattern = [
          'brick',
          'stone',
          'flint',
          'basalt',
          'limestone',
          'aqua',
          'roman',
          'boards',
          'paint',
          'barn',
        ].includes(m);
      face(m, [base[i], base[j], top[j], top[i]], pattern ? min(1, span / 6) : 1, pattern ? min(1, h / 5) : 1);
    }
    if (cap) face(m, top);
    if (y - h / 2 > 0.001 && cap) face(m, base.reverse());
  }
  function band(m, x, y, z, r, R, h, n = low ? 8 : 12, cap = true) {
    const pt = (i, a, b) => [x + sin(((i - 0.5) * 2 * PI) / n) * a, b, z + cos(((i - 0.5) * 2 * PI) / n) * a];
    const a = (i) => pt(i, r, y - h / 2),
      b = (i) => pt(i, R, y + h / 2);
    for (let i = 0; i < n; i++) {
      const u = min(1, (r * 2 * PI) / n / 3);
      if (R === 0) face(m, [a(i), a(i + 1), [x, y + h / 2, z]], u);
      else face(m, [a(i), a(i + 1), b(i + 1), b(i)], u, min(1, h / 4));
    }
    if (cap && R > 0) for (let i = 1; i < n - 1; i++) face(m, [b(0), b(i), b(i + 1)]);
  }
  function beam(m, a, b, width, depth = width) {
    const A = new Vector3(...a),
      B = new Vector3(...b),
      axis = B.clone().sub(A).normalize();
    const normal = Math.abs(axis.z) < 0.96 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
    const U = axis.clone().cross(normal).normalize(),
      V = U.clone().cross(axis);
    const end = (p) =>
      [
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
      ].map(([u, v]) =>
        p
          .clone()
          .addScaledVector(U, (u * width) / 2)
          .addScaledVector(V, (v * depth) / 2)
          .toArray(),
      );
    const l = end(A),
      r = end(B);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face(m, [l[i], l[j], r[j], r[i]]);
    }
    face(m, r);
    face(m, l.reverse());
  }
  function panel(m, x, y, z, w, h, u = 1, v = 1) {
    face(
      m,
      [
        [x - w / 2, y - h / 2, z],
        [x + w / 2, y - h / 2, z],
        [x + w / 2, y + h / 2, z],
        [x - w / 2, y + h / 2, z],
      ],
      u,
      v,
    );
  }
  function ring(n, r, fn) {
    for (let i = 0; i < n; i++) {
      const angle = (2 * PI * i) / n;
      at(r * sin(angle), 0, r * cos(angle), angle, () => fn(i));
    }
  }
  function hip(m, y, w, d, h, W, D, cap = true) {
    course(m, 0, y + h / 2, 0, w, h, d, W, D, cap);
  }
  function roof(m, x, y, z, w, d, rise) {
    const W = w / 2,
      D = d / 2;
    for (const s of sides) {
      const eave = (X) => x + s * X;
      const pts = [
        [eave(W), y, z + s * D],
        [eave(W), y, z - s * D],
        [x, y + rise, z - s * D],
        [x, y + rise, z + s * D],
      ];
      face(m, pts);
      face('pitch', pts.map(([X, Y, Z]) => [X, Y - 0.095, Z]).reverse());
      course('beam', eave(W), y - 0.05, z, 0.14, 0.17, d + 0.08);
      for (const t of sides) beam('beam', [eave(W), y, z + t * D], [x, y + rise, z + t * D], 0.15, 0.16);
    }
    course('beam', x, y + rise, z, 0.22, 0.18, d + 0.35);
  }
  function gable(m, x, y, z, w, d, rise) {
    for (const s of sides)
      face(m, [
        [x - (s * w) / 2, y, z + (s * d) / 2],
        [x + (s * w) / 2, y, z + (s * d) / 2],
        [x, y + rise, z + (s * d) / 2],
      ]);
  }
  function window(x, y, z, w, h, shutters = false) {
    if (low) panel('pitch', x, y, z + 0.074, w + 0.18, h + 0.2);
    else course('pitch', x, y, z, w + 0.18, h + 0.2, 0.15);
    panel('glass', x, y, z + 0.081, w, h);
    course('edge', x, y - h / 2 - 0.1, z + 0.05, w + 0.38, 0.13, 0.29);
    if (!low) course('beam', x, y + h / 2 + 0.1, z + 0.05, w + 0.34, 0.12, 0.24);
    if (shutters)
      for (const s of sides) {
        if (low) panel('shutter', x + s * w * 0.79, y, z + 0.09, w * 0.4, h + 0.05);
        else course('shutter', x + s * w * 0.79, y, z + 0.02, w * 0.4, h + 0.05, 0.14);
      }
  }
  function door(x, y, z, w, h, m = 'door') {
    course('pitch', x, y + h / 2, z, w + 0.32, h + 0.15, 0.24);
    panel(m, x, y + h / 2, z + 0.126, w, h);
    for (const s of sides) course('beam', x + s * (w / 2 + 0.1), y + h / 2, z + 0.12, 0.18, h + 0.14, 0.22);
    course('edge', x, y + h + 0.12, z + 0.1, w + 0.65, 0.23, 0.32);
    for (const f of [0.21, 0.78]) panel('iron', x, y + f * h, z + 0.135, w * 0.96, 0.12);
    course('gold', x + w * 0.29, y + h * 0.47, z + 0.16, 0.13, 0.13, 0.15);
  }
  function stairs(x, y, z, w, h, d, count, paint = 'stone') {
    for (let i = 0; i < count; i++) {
      const t = i / count,
        Y = y + t * h,
        Z = z - t * d,
        H = h / count,
        D = d / count;
      panel(paint, x, Y + H / 2, Z, w, H, 1, 0.085);
      face('chalk', [
        [x - w / 2, Y + H, Z],
        [x + w / 2, Y + H, Z],
        [x + w / 2, Y + H, Z - D],
        [x - w / 2, Y + H, Z - D],
      ]);
    }
    for (const s of sides) {
      const X = x + (s * w) / 2;
      beam(paint, [X, y, z], [X, y + h, z - d], 0.23, 0.3);
      const cheek = [
        [X, y, z],
        [X, y, z - d],
        [X, y + h, z - d],
      ];
      face(paint, s === 1 ? cheek : cheek.reverse());
    }
  }
  return {
    positions,
    uv,
    colors,
    indices,
    exterior,
    low,
    sides,
    at,
    ring,
    hip,
    face,
    box: course,
    band,
    beam,
    panel,
    roof,
    gable,
    window,
    door,
    stairs,
  };
}
