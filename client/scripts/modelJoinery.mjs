import { CylinderGeometry, Float32BufferAttribute, Vector3 } from 'three';

function append(prim, mesh, swatch) {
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
