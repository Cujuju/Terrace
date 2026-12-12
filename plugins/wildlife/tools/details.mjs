import { Vector3, Color } from 'three';
import {
  OrganicSurface,
  ink,
  ease,
  band,
  saturate as sat,
} from '../../../client/src/render/organicSurface.ts';
const { sin, cos, PI, pow, abs } = Math;
const tau = 2 * PI;
const tint = (hex) => new Color(hex);
const V = (...xyz) => new Vector3(...xyz);
function replace(doc, node, surface) {
  const primitive = node.getMesh().listPrimitives()[0];
  const geometry = surface.geometry();
  const buffer = primitive.getIndices().getBuffer();

  const set = (attribute, type, data) =>
    primitive.setAttribute(attribute, doc.createAccessor().setBuffer(buffer).setType(type).setArray(data));
  for (const name of ['position', 'normal', 'color'])
    set(name === 'color' ? 'COLOR_0' : name.toUpperCase(), 'VEC3', geometry.attributes[name].array);
  primitive.setIndices(
    doc.createAccessor().setBuffer(buffer).setType('SCALAR').setArray(geometry.index.array),
  );
  if (primitive.getAttribute('TEXCOORD_0')) {
    // Stay within the original jaw and ivory swatches while preserving tangent space.
    const [u, v] = primitive.getAttribute('TEXCOORD_0').getElement(0, []);
    const patch = 1 / 64;
    const { position } = geometry.attributes;
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const uv = new Float32Array(position.count * 2);
    for (let i = 0; i < position.count; i++) {
      const x = (position.getX(i) - min.x) / (max.x - min.x);
      const y = (position.getY(i) - min.y) / (max.y - min.y);
      const z = (position.getZ(i) - min.z) / (max.z - min.z);
      uv[2 * i] = u + patch * (z + 0.1 * x - 0.55);
      uv[2 * i + 1] = v + patch * (0.66 * y + 0.34 * x - 0.5);
    }
    set('TEXCOORD_0', 'VEC2', uv);
  }
  return set;
}

export function mouth(doc) {
  const jaw = new OrganicSurface(),
    teeth = new OrganicSurface();
  jaw.sweep(
    [
      [0.145, -0.19, -0.139],
      [0.255, -0.195, -0.168],
      [0.363, -0.185, -0.147],
      [0.433, -0.153, -0.081],
      [0.451, -0.134, 0],
      [0.433, -0.153, 0.081],
      [0.363, -0.185, 0.147],
      [0.255, -0.195, 0.168],
      [0.145, -0.19, 0.139],
    ],
    (t) => 0.042 - 0.014 * sin(PI * t),
    (t, n) => ink(0x191522, 0x51303b, 0.51 + 0.43 * n.y),
    24,
    9,
  );
  jaw.grid(
    9,
    12,
    false,
    (t, u) => {
      const a = PI * (u - 0.5),
        back = 0.15 + 0.058 * cos(a);
      const x = back + t * (0.444 - back) * cos(a),
        y = -0.263 + t * (0.051 + 0.099 * cos(a)) - 0.015 * sin(PI * t);
      return jaw.vertex(V(x, y, (0.11 + 0.052 * t) * sin(a)), ink(0x231324, 0x6f2d39, 0.16 + 0.54 * t));
    },
    true,
  );
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; j++) {
      const d = j / 5,
        z = 0.014 + d * 0.136,
        x = 0.419 - 0.11 * d * d;
      const y = 0.035 + 0.017 * d;
      const l = 0.453 - 0.103 * d * d,
        base = -0.134 - 0.051 * d * d;
      jaw.sweep(
        [
          [l, base, s * z],
          [l + 0.004, base + 0.04, s * z],
          [l - 0.034, base + 0.089 + 0.021 * cos(j * 3), s * z * 0.91],
        ],
        (t) => 0.014 * (1 - t) + 0.0004,
        (t) => ink(0x6b5949, 0xe8daa8, t),
        4,
        5,
      );
      teeth.sweep(
        [
          [x - 0.028, y, s * z],
          [x, 0.003, s * z],
          [x - 0.013, -0.058 + 0.015 * cos(j * 2), s * z * 0.92],
        ],
        (t) => 0.012 * (1 - t) + 0.0004,
        (t) => ink(0x695949, 0xe8daa8, t),
        4,
        5,
      );
    }
  }

  const nodes = doc.getRoot().listNodes();
  replace(
    doc,
    nodes.find((n) => n.getName() === 'jaw'),
    jaw,
  );
  replace(
    doc,
    nodes.find((n) => n.getName() === 'upper_teeth'),
    teeth,
  );
}

export function wolfFur(doc, compactPrimitive) {
  const original = doc
    .getRoot()
    .listNodes()
    .find((n) => n.getName() === 'Wolf_Main');
  const bones = original.getSkin().listJoints();
  const names = bones.map((n) => n.getName());
  function index(name) {
    const joint = names.indexOf(name);
    if (joint < 0) throw Error('Missing joint ' + name);
    return joint;
  }
  // Remove only the distal brush. The tail root remains part of the rump.
  for (const node of doc.getRoot().listNodes()) {
    if (!node.getSkin()) continue;
    for (const primitive of node.getMesh().listPrimitives()) {
      const ids = primitive.getAttribute('JOINTS_0');
      const faces = primitive.getIndices(),
        data = faces.getArray();
      faces.setArray(
        data.filter((_, i) => !/^Tail[3-8]/.test(names[ids.getElement(data[i - (i % 3)], [])[0]])),
      );
      compactPrimitive(primitive);
    }
  }
  const joints = [],
    weights = [],
    coat = new OrganicSurface();
  const tail = bones
    .filter((bone) => /^Tail\d+$/.test(bone.getName()))
    .map((bone) => ({ joint: index(bone.getName()), x: bone.getWorldTranslation()[0] }))
    .sort((a, b) => b.x - a.x);
  const tip = doc.getRoot().listNodes().find((node) => node.getName() === 'tail_tip');
  const length = tail[0].x - tip.getWorldTranslation()[0];
  coat.grid(17, 10, true, (t, u) => {
    const x = tail[0].x - length * t,
      y = 0.238 - 0.103 * pow(t, 1.46) + 0.013 * cos(t * PI * 1.35);
    const joint = Math.max(
      0,
      Math.min(
        tail.length - 2,
        tail.findLastIndex((bone) => bone.x >= x),
      ),
    );
    const a = tau * u,
      r =
        (0.012 + 0.026 * pow(sin(PI * t), 0.68) + 0.019 * band(t - 0.12, 0.2) + 0.003 * cos(a * 3 + t * 4)) *
          pow(sat((1 - t) * 6), 0.65) +
        0.001;
    const p = V(x + 0.15 * r * cos(a), y + r * cos(a), r * 0.79 * sin(a));
    const shade = ink(0x393638, 0xd9c6aa, sat(-cos(a) + 0.13 * sin(t * 25 + u * 19)) * 0.68);
    shade.lerp(tint(0x1a1e28), 0.85 * ease(0.55, 0.83, t));
    coat.vertex(p, shade);
    const from = tail[joint], to = tail[joint + 1];
    const mix = ease(-from.x, -to.x, -x);
    joints.push(mix === 1 ? 0 : from.joint, mix === 0 ? 0 : to.joint, 0, 0);
    weights.push(1 - mix, mix, 0, 0);
  });
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const x = 0.241 + j * 0.012;
      coat.sweep(
        [
          [x, 0.28, s * 0.038],
          [x - 0.007, 0.273, s * 0.059],
          [x - 0.024, 0.244, s * 0.071],
          [x - 0.042, 0.21 + j * 0.015, s * 0.073],
        ],
        (t) => 0.019 * pow(1 - t, 0.78) + 0.0004,
        (t, n) => ink(0x504c45, 0xe4d4bc, 0.45 + 0.23 * t + 0.28 * n.y),
        5,
        6,
      );
    }
  }
  const head = index('head');
  const count = coat.vertexCount;
  for (let i = joints.length / 4; i < count; i++) {
    joints.push(head, 0, 0, 0);
    weights.push(1, 0, 0, 0);
  }
  const primitive = original.getMesh().listPrimitives()[0];
  const mesh = doc.createMesh('Winter coat');
  const node = doc.createNode('Winter coat').setMesh(mesh).setSkin(original.getSkin());
  doc.getRoot().listScenes()[0].addChild(node);
  mesh.addPrimitive(
    doc.createPrimitive().setMaterial(primitive.getMaterial()).setIndices(primitive.getIndices()),
  );
  const set = replace(doc, node, coat);
  set('JOINTS_0', 'VEC4', new Uint16Array(joints));
  set('WEIGHTS_0', 'VEC4', new Float32Array(weights));
}
