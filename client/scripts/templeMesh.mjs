import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from 'three';

// Reuse the largest ashlar island and a dressed limestone strip in the original PBR atlases.
const stone = [0.012, 0.012, 0.183, 0.183];
const dressed = [0.675, 0.657, 0.08, 0.067];
const limestone = 0xffe1ac,
  ochre = 0xd18952,
  jade = 0x46b9ad,
  soot = 0x392e29;
const body = 0xfff0d3,
  gold = 0xffbe56,
  bronze = 0x97623a;

export function templeMesh(doc, prim, low) {
  const points = [],
    colors = [],
    uvs = [],
    indices = [];
  const v = (x, y, z) => new Vector3(x, y, z);
  function quad(a, b, c, d, tint, ashlar = false) {
    const [u, t, w, h] = ashlar ? stone : dressed;
    const width = Math.min(w, a.distanceTo(b) * 0.105);
    const height = Math.min(h, a.distanceTo(d) * 0.105);
    const first = points.length / 3;
    const color = new Color(tint);
    for (const point of [a, b, c, d]) {
      points.push(...point.toArray());
      colors.push(...color.toArray());
    }
    uvs.push(u, t + height, u + width, t + height, u + width, t, u, t);
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  // Rectangular courses with a battered face. Only exposed caps and risers are emitted.
  function course(x, z, y, depth, width, height, tint, batter = 0, ashlar = false, cap = true) {
    const corners = (up, inset) => {
      const a = depth / 2 - inset,
        b = width / 2 - inset;
      return [v(x + a, up, z + b), v(x + a, up, z - b), v(x - a, up, z - b), v(x - a, up, z + b)];
    };
    const bottom = corners(y, 0),
      top = corners(y + height, batter);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quad(bottom[i], bottom[j], top[j], top[i], tint, ashlar);
    }
    if (cap) quad(...top, tint, ashlar);
  }

  const terraces = 5,
    setback = 0.15,
    rise = 0.21,
    foundation = 0.08;
  const summit = foundation + terraces * rise;
  course(0, 0, 0, 2, 2, foundation, limestone, 0.012);
  for (let i = 0; i < terraces; i++) {
    const length = 2 - 2 * i * setback,
      y = foundation + i * rise;
    const wall = 0.153,
      reveal = 0.023,
      cornice = rise - wall - reveal;
    course(0, 0, y, length, length, wall, body, 0.047, true);
    course(0, 0, y + wall, length - 0.09, length - 0.09, reveal, soot, 0, false, false);
    course(0, 0, y + wall + reveal, length - 0.048, length - 0.048, cornice, limestone, 0.008);
    if (!low) {
      // Projecting corner stones interrupt the long inclined faces.
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          const centre = length / 2 - 0.077;
          course(x * centre, z * centre, y, 0.154, 0.154, wall, ochre, 0.026);
        }
    }
  }

  // One uninterrupted ascent with raking side walls, extending to the +X apron.
  const apron = 1.18,
    landing = 0.393,
    halfStair = 0.208;
  const steps = low ? 22 : 32,
    run = (apron - landing) / steps,
    riser = summit / steps;
  for (let i = 0; i < steps; i++) {
    const x = apron - i * run,
      y = i * riser;
    quad(
      v(x, y, halfStair),
      v(x, y, -halfStair),
      v(x, y + riser, -halfStair),
      v(x, y + riser, halfStair),
      limestone,
    );
    quad(
      v(x, y + riser, halfStair),
      v(x, y + riser, -halfStair),
      v(x - run, y + riser, -halfStair),
      v(x - run, y + riser, halfStair),
      body,
      true,
    );
  }
  for (const side of [-1, 1]) {
    const a = side * halfStair,
      b = side * (halfStair + 0.072);
    const near = Math.min(a, b),
      far = Math.max(a, b);
    const rail = riser + 0.036;
    for (const z of [near, far]) {
      const q = [v(apron, 0, z), v(apron, rail, z), v(landing, summit + rail, z), v(landing, 0, z)];
      if (z === near) q.reverse();
      quad(...q, body, true);
    }
    quad(
      v(apron, rail, far),
      v(apron, rail, near),
      v(landing, summit + rail, near),
      v(landing, summit + rail, far),
      ochre,
    );
    quad(v(apron, 0, far), v(apron, 0, near), v(apron, rail, near), v(apron, rail, far), limestone);
    const z = side * 0.244;
    course(1.086, z, 0, 0.188, 0.158, 0.174, limestone, 0.018);
    course(1.086, z, 0.174, 0.178, 0.154, 0.035, ochre);
    course(1.086, z, 0.209, 0.104, 0.105, 0.072, jade, 0.033);
  }

  // Recessed sanctuary, projecting lintels, paired jambs and a stepped roof comb.
  course(-0.056, 0, summit, 0.526, 0.669, 0.343, body, 0.018, true, false);
  course(0.206, 0, summit, 0.014, 0.31, 0.333, 0x1a1615, 0, false, false);
  for (const sign of [-1, 1]) {
    const z = sign * 0.237;
    course(0.267, z, summit, 0.174, 0.18, 0.34, limestone, 0.017, false, false);
    course(0.27, z, summit, 0.196, 0.198, 0.048, ochre);
    course(0.27, z, 1.411, 0.196, 0.198, 0.054, ochre);
    course(0.355, z, 1.209, 0.014, 0.072, 0.163, jade, 0.004);
    for (const x of [-0.248, 0.124]) course(x, sign * 0.323, summit, 0.092, 0.064, 0.34, limestone, 0.009);
  }
  course(0, 0, 1.465, 0.759, 0.765, 0.046, ochre);
  course(0, 0, 1.511, 0.7, 0.72, 0.084, soot, 0, false, false);
  course(0, 0, 1.595, 0.768, 0.786, 0.046, limestone, 0.012);
  course(0, 0, 1.641, 0.549, 0.636, 0.068, bronze, 0.036);
  course(0, 0, 1.709, 0.252, 0.473, 0.054, ochre, 0.01);
  course(0, 0, 1.763, 0.201, 0.284, 0.037, limestone, 0.01);

  // Turquoise and gold lozenges set into the four faces of the dark frieze.
  const y = 1.553,
    count = low ? 9 : 13;
  for (let face = 0; face < 4; face++) {
    const axis = v(0, 1, 0);
    const at = (x, dy, z) => v(x, y + dy, z).applyAxisAngle(axis, (face * Math.PI) / 2);
    const x = face % 2 ? 0.362 : 0.352;
    for (let i = 0; i < count; i++) {
      const z = 0.63 * ((i + 0.5) / count - 0.5);
      const w = 0.28 / count;
      quad(at(x, 0, z + w), at(x, -0.034, z), at(x, 0, z - w), at(x, 0.034, z), i % 2 ? jade : gold);
    }
  }

  const mesh = new BufferGeometry().setIndex(indices);
  mesh.setAttribute('position', new Float32BufferAttribute(points, 3));
  mesh.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  mesh.computeVertexNormals();
  mesh.computeTangents();
  const buffer = prim.getAttribute('POSITION').getBuffer();
  for (const [key, attribute] of Object.entries({
    POSITION: 'position',
    NORMAL: 'normal',
    TEXCOORD_0: 'uv',
    TANGENT: 'tangent',
  })) {
    prim.getAttribute(key).setArray(mesh.attributes[attribute].array);
  }
  prim.getIndices().setArray(mesh.index.array);
  prim.setAttribute(
    'COLOR_0',
    doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(Float32Array.from(colors)),
  );
}
