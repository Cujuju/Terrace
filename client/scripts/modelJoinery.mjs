import { BufferGeometry, CylinderGeometry, Float32BufferAttribute, Ray, Vector3 } from 'three';

function append(prim, mesh, swatch, shades) {
  const position = prim.getAttribute('POSITION');
  const start = position.getCount();
  const uv = new Float32BufferAttribute(new Float32Array(mesh.attributes.position.count * 2), 2);
  const sampleRadius = 0.0003;
  for (let i = 0; i < uv.count; i++) {
    const angle = (i * Math.PI) / 2;
    uv.setXY(i, swatch[0] + sampleRadius * Math.cos(angle), swatch[1] + sampleRadius * Math.sin(angle));
  }
  mesh.setAttribute('uv', uv);
  if (prim.getAttribute('TANGENT')) mesh.computeTangents();
  const fields = { POSITION: 'position', NORMAL: 'normal', TEXCOORD_0: 'uv', TANGENT: 'tangent' };
  for (const [key, field] of Object.entries(fields)) {
    const attr = prim.getAttribute(key);
    if (attr) attr.setArray(Float32Array.from([...attr.getArray(), ...mesh.attributes[field].array]));
  }
  const index = prim.getIndices();
  index.setArray(Uint16Array.from([...index.getArray(), ...Array.from(mesh.index.array, (i) => i + start)]));
  if (shades) {
    const colors = prim.getAttribute('COLOR_0');
    colors.setArray(Float32Array.from([...colors.getArray(), ...shades]));
  }
}

// The sheet leads from each clew to the aft rail. The backstays run outside the sail to the same station.
export function rigging(mast, sail) {
  const spar = mast.getAttribute('POSITION');
  const cloth = sail.getAttribute('POSITION');
  const peak = new Vector3(0.05, spar.getMax([])[1] - 0.015, 0);
  const ropeRadius = 0.0022,
    strands = 4;
  const ropeSwatch = mast.getAttribute('TEXCOORD_0').getElement(0, []);
  for (const side of [-1, 1]) {
    const foot = cloth.getMin([])[1];
    const corner = Array.from({ length: cloth.getCount() }, (_, i) => cloth.getElement(i, [])).find(
      ([, y, z]) => y === foot && z * side > 0,
    );
    if (!corner) throw Error('Sail clew missing');
    const rail = new Vector3(-0.3, 0.207, side * 0.0965);
    for (const end of [peak, new Vector3().fromArray(corner)]) {
      const line = new CylinderGeometry(ropeRadius, ropeRadius, rail.distanceTo(end), strands, 1, true);
      const axis = end.clone().sub(rail).normalize();
      const centre = end.clone().lerp(rail, 0.5);
      line.rotateX(Math.PI / 2).lookAt(axis);
      line.translate(...centre.toArray());
      append(mast, line, ropeSwatch);
    }
  }
}

// Pick the actual roof slope in each export. A small projecting gable gives the attic window depth.
export function dormers(doc, prim, id) {
  const attic = {
    'stone-cottage': [0.132],
    'timber-house': [0.072],
    'renaissance-workshop': [-0.14, 0.14],
  }[id];
  if (!attic) return;
  const pos = prim.getAttribute('POSITION'),
    tex = prim.getAttribute('TEXCOORD_0');
  const index = prim.getIndices().getArray();
  const alongX = id === 'timber-house';
  const local = (x, y, z) => (alongX ? [z, y, -x] : [x, y, z]);
  const halfSpan = pos.getMax([])[alongX ? 2 : 0];
  prim.setAttribute(
    'COLOR_0',
    doc
      .createAccessor()
      .setBuffer(pos.getBuffer())
      .setType('VEC3')
      .setArray(new Float32Array(pos.getCount() * 3).fill(1)),
  );
  function hit(x, z) {
    const ray = new Ray(new Vector3(...local(x, pos.getMax([])[1] + 1, z)), new Vector3(0, -1, 0));
    let y = -Infinity,
      sample;
    for (let i = 0; i < index.length; i += 3) {
      const corners = Array.from(index.subarray(i, i + 3), (j) => new Vector3().fromArray(pos.getElement(j, [])));
      const p = ray.intersectTriangle(...corners, false, new Vector3());
      if (!p || p.y <= y) continue;
      y = p.y;
      sample = [0, 1].map(
        (k) =>
          (tex.getElement(index[i], [])[k] +
            tex.getElement(index[i + 1], [])[k] +
            tex.getElement(index[i + 2], [])[k]) /
          3,
      );
    }
    if (!sample) throw Error('Missing roof on ' + id);
    return { y, sample };
  }
  for (const sign of [-1, 1])
    for (const z of attic) {
      const x = halfSpan * 0.7,
        back = halfSpan * 0.15;
      const { y, sample } = hit(sign * x, z);
      const rise = (hit(sign * back, z).y - y) * 0.87;
      if (rise <= 0) throw Error('Expected a rising roof on ' + id);
      const width = halfSpan * 0.144;
      const points = [],
        colors = [],
        indices = [];
      const v = (depth, up, across) =>
        local(sign * (x - depth * (x - back)), y + up * rise, z + sign * width * across);
      const wall = [0.8, 0.68, 0.54],
        slate = [0.53, 0.56, 0.64],
        glass = [0.036, 0.06, 0.078];
      function face(tint, ...vertices) {
        const i = points.length / 3;
        for (const vertex of vertices) {
          points.push(...vertex);
          colors.push(...tint);
        }
        indices.push(i, i + 1, i + 2);
        if (vertices.length === 4) indices.push(i, i + 2, i + 3);
      }
      face(wall, v(0, -0.14, 1), v(0, -0.14, -1), v(0, 0.61, -1), v(0, 0.61, 1));
      face(wall, v(0, 0.61, 1), v(0, 0.61, -1), v(0, 1, 0));
      for (const s of [-1, 1]) {
        const side = [v(0, -0.14, s), v(0, 0.61, s), v(1, 0.61, s), v(1, -0.14, s)];
        const roof = [v(-0.08, 0.56, s * 1.13), v(-0.08, 1, 0), v(1, 1, 0), v(1, 0.56, s * 1.13)];
        face(wall, ...(s > 0 ? side : side.reverse()));
        face(slate, ...(s > 0 ? roof : roof.reverse()));
        const a = s > 0 ? 0.69 : -0.075,
          b = s > 0 ? 0.075 : -0.69;
        face(glass, v(-0.007, 0.09, a), v(-0.007, 0.09, b), v(-0.007, 0.55, b), v(-0.007, 0.55, a));
      }
      const dormer = new BufferGeometry().setIndex(indices);
      dormer.setAttribute('position', new Float32BufferAttribute(points, 3));
      dormer.computeVertexNormals();
      append(prim, dormer, sample, colors);
    }
}

// A projecting rubbing strake follows the skiff's existing sheer line, including the rising stem.
export function gunwales(prim) {
  const pos = prim.getAttribute('POSITION'),
    norm = prim.getAttribute('NORMAL'),
    paint = prim.getAttribute('COLOR_0');
  const vertex = Array.from(pos.getArray()),
    normal = Array.from(norm.getArray());
  const colors = Array.from(paint.getArray()),
    indices = Array.from(prim.getIndices().getArray());
  const railFloor = 0.076,
    outward = 0.8;
  const profile = [
    [0, 0],
    [0.003, -0.002],
    [0.001, -0.008],
    [-0.004, -0.01],
  ];
  for (const side of [-1, 1]) {
    const stations = new Map();
    for (let i = 0; i < pos.getCount(); i++) {
      const [x, y, z] = pos.getElement(i, []);
      const [, ny, nz] = norm.getElement(i, []);
      if (y > railFloor && nz * side > outward && z * side > 0 && ny < 0) stations.set(x, [x, y, z]);
    }
    const path = [...stations.values()].sort((a, b) => a[0] - b[0]);
    if (path.length < 2) throw Error('Missing skiff sheer');
    for (const [i, [x, y, z]] of path.entries()) {
      const start = vertex.length / 3;
      for (const [j, [overhang, drop]] of profile.entries()) {
        vertex.push(x, y + drop, z + side * overhang);
        const angle = (j * Math.PI) / (profile.length - 1);
        normal.push(0, Math.cos(angle), side * Math.sin(angle));
        colors.push(65535, 65535, 65535, 65535);
        if (i === 0 || j === 0) continue;
        const b = start + j,
          a = b - profile.length;
        const quads = [a - 1, a, b, a - 1, b, b - 1];
        indices.push(...(side > 0 ? quads : quads.reverse()));
      }
    }
  }
  pos.setArray(Float32Array.from(vertex));
  norm.setArray(Float32Array.from(normal));
  paint.setArray(Uint16Array.from(colors));
  prim.getIndices().setArray(Uint16Array.from(indices));
}

// Centre posts follow the split between the two painted panes in the helicopter's olive atlas.
export function cockpitPosts(body) {
  const postX = 0.131,
    sideGlass = 0.0324,
    sill = 0.05,
    lintel = 0.102;
  const postRadius = 0.0027,
    facets = 4;
  const olive = [0.875, 0.125];
  for (const sign of [-1, 1]) {
    const post = new CylinderGeometry(postRadius, postRadius, lintel - sill, facets, 1, true);
    post.translate(postX, (lintel + sill) / 2, sign * sideGlass);
    append(body, post, olive);
  }
}
