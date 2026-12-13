// Offline pass on the packed exports. Source and output mirror the repository directory layout.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { BufferGeometry, Color, Float32BufferAttribute, Matrix3, Matrix4, Vector3 } from 'three';
import { occlusion } from '../../plugins/wildlife/tools/occlusion.mjs';
import { baseModelOf } from '../../plugins/structures/buildingKinds.ts';
import { sharedMaterialDigest } from '../../scripts/pack-plain-buildings.mjs';
import { cockpitPosts, dormers, gunwales, rigging } from './modelJoinery.mjs';
import { templeMesh } from './templeMesh.mjs';
import { canopy, cutSail, fairPlanking, finishBoat, finishSaucer, skiffWood } from './modelDetails.mjs';

const cli = createRequire(import.meta.resolve('@gltf-transform/cli'));
const { NodeIO, VertexLayout, Logger } = cli('@gltf-transform/core');
const { ALL_EXTENSIONS, KHRMeshQuantization } = cli('@gltf-transform/extensions');
const { prune, joinPrimitives, compactPrimitive, weld, reorder } = cli('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptSimplifier } = cli('meshoptimizer');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).setVertexLayout(VertexLayout.SEPARATE);
const [source, output] = process.argv.slice(2);
if (!output || resolve(source) === resolve(output)) throw Error('Expected separate input and output trees');
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);

// Collapse shallow arcs, protecting silhouettes, painted seams and the extents used for gameplay fitting.
function simplify(prim, ratio, error) {
  const indices = prim.getIndices(),
    pos = prim.getAttribute('POSITION');
  const normals = prim.getAttribute('NORMAL'),
    uv = prim.getAttribute('TEXCOORD_0');
  const count = pos.getCount(),
    min = pos.getMin([]),
    max = pos.getMax([]);
  const locked = new Uint8Array(count);
  const normalWeight = 0.045,
    uvWeight = 0.1;
  const weights = [normalWeight, normalWeight, normalWeight];
  if (uv) weights.push(uvWeight, uvWeight);
  const attributes = new Float32Array(count * weights.length);
  for (let i = 0; i < count; i++) {
    const vertex = pos.getElement(i, []);
    if (vertex.some((value, axis) => value === min[axis] || value === max[axis])) locked[i] = 1;
    const at = i * weights.length;
    attributes.set(normals.getElement(i, []), at);
    if (uv) attributes.set(uv.getElement(i, []), at + 3);
  }
  const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
    Uint32Array.from(indices.getArray()),
    pos.getArray(),
    3,
    attributes,
    weights.length,
    weights,
    locked,
    Math.floor((indices.getCount() * ratio) / 3) * 3,
    error,
  );
  indices.setArray(new Uint16Array(reduced));
  compactPrimitive(prim);
}

function packAttributes(doc, prim) {
  const uv = prim.getAttribute('TEXCOORD_0');
  if (uv && uv.getArray().every((v) => v >= 0 && v <= 1)) {
    uv.setArray(Uint16Array.from(uv.getArray(), (v) => Math.round(v * 65535))).setNormalized(true);
  }
  const tangent = prim.getAttribute('TANGENT');
  if (tangent) {
    // A collapsed UV island can leave a zero tangent. Use a perpendicular direction with the original handedness.
    const normal = prim.getAttribute('NORMAL');
    for (let i = 0; i < tangent.getCount(); i++) {
      const [x, y, z, w] = tangent.getElement(i, []);
      if (x !== 0 || y !== 0 || z !== 0) continue;
      const n = new Vector3().fromArray(normal.getElement(i, []));
      const axis = Math.abs(n.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
      tangent.setElement(i, [...axis.cross(n).normalize().toArray(), w]);
    }
    doc.createExtension(KHRMeshQuantization).setRequired(true);
    tangent.setArray(Int8Array.from(tangent.getArray(), (v) => Math.round(v * 127))).setNormalized(true);
  }
}

// Only solid non-emissive paints can share a finish. Keep signage, glass, lights and decals independent.
function groupPaint(doc, mesh) {
  const finishes = [
    ['Enamel', 0.28, ['Coral', 'Teal', 'Belly', 'Peach', 'Shell', 'Dolphin']],
    ['Foliage', 0.65, ['Leaf', 'Leaf light', 'Algae']],
  ];
  for (const [name, roughness, names] of finishes) {
    const parts = mesh.listPrimitives().filter((p) => names.includes(p.getMaterial().getName()));
    const paint = doc.createMaterial(name).setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(roughness);
    for (const part of parts) {
      const mat = part.getMaterial();
      if (mat.getBaseColorTexture() || mat.getEmissiveFactor().some(Boolean) || mat.getAlphaMode() !== 'OPAQUE') {
        throw Error('Unexpected paint finish ' + mat.getName());
      }
      const tint = mat.getBaseColorFactor(),
        color = part.getAttribute('COLOR_0');
      for (let i = 0; i < color.getCount(); i++) {
        color.setElement(
          i,
          color.getElement(i, []).map((channel, k) => channel * tint[k]),
        );
      }
      part.setMaterial(paint).setAttribute('TEXCOORD_0', null);
    }
    mesh.addPrimitive(joinPrimitives(parts));
    for (const part of parts) mesh.removePrimitive(part);
  }
}

function paint(doc, id, pieces) {
  const points = [],
    normals = [],
    colors = [],
    faces = [];
  const building = (pieces.length === 1 && id !== 'skiff') || id === 'flipper-shrimp';
  const saucer = id.startsWith('saucer-');
  const spans = [];
  for (const { node, prim } of pieces) {
    const part = node.getName();
    const pos = prim.getAttribute('POSITION'),
      norm = prim.getAttribute('NORMAL');
    const original = prim.getAttribute('COLOR_0');
    const material = prim.getMaterial();
    const world = new Matrix4().fromArray(node.getWorldMatrix());
    const normalMatrix = new Matrix3().getNormalMatrix(world);
    const start = points.length / 3;
    if (part === 'sail' || part === 'ring' || part === 'lights' || material?.getAlphaMode() === 'BLEND') continue;
    if (saucer && part === 'dome') {
      material.setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.15).setMetallicFactor(0.42);
    }
    // Never stamp a moving oar or rotor's rest shadow onto the stationary surfaces.
    const moves = part.startsWith('oar_') || part.endsWith('_rotor');
    if (!moves) for (const index of prim.getIndices().getArray()) faces.push(start + index);
    const height = Math.max(Number.EPSILON, pos.getMax([])[1]);
    const rim = pos.getMax([])[0];
    for (let i = 0; i < pos.getCount(); i++) {
      const p = new Vector3().fromArray(pos.getElement(i, [])).applyMatrix4(world);
      const n = new Vector3().fromArray(norm.getElement(i, [])).applyNormalMatrix(normalMatrix);
      const rgb = new Color();
      if (building) {
        // Cool damp masonry at the footing, warmer timber out of the splash zone.
        const skirt = Math.max(0, 1 - p.y / (height * 0.19));
        const sheltered = Math.max(0, -n.y);
        rgb.setRGB(1 - 0.35 * skirt, 1 - 0.29 * skirt, 1 - 0.28 * skirt).multiplyScalar(1 - sheltered * 0.24);
        if (original) rgb.multiply(new Color().fromArray(original.getElement(i, [])));
      } else if (id === 'skiff') {
        skiffWood(rgb.fromArray(original.getElement(i, [])), p, n);
      } else if (id === 'war-boat') {
        finishBoat(part, p, n, rgb);
      } else if (saucer) {
        finishSaucer(rim, part, p, n, rgb, id);
      } else {
        const exposure = (n.y + 1) / 2;
        rgb.setRGB(0.55 + 0.43 * exposure, 0.61 + 0.36 * exposure, 0.69 + 0.28 * exposure);
      }
      points.push(...p.toArray());
      normals.push(...n.toArray());
      colors.push(...rgb.toArray());
    }
    spans.push({ prim, start, pos, moves });
  }
  const geometry = new BufferGeometry().setIndex(faces);
  for (const [key, data] of Object.entries({ position: points, normal: normals, color: colors })) {
    geometry.setAttribute(key, new Float32BufferAttribute(data, 3));
  }
  occlusion(geometry);
  const shaded = geometry.attributes.color.array;
  for (const { prim, start, pos, moves } of spans) {
    const strength = moves ? 0 : id === 'flipper-shrimp' ? 0.5 : 0.66;
    const rgba = new Uint8ClampedArray(pos.getCount() * 4);
    for (let i = 0; i < pos.getCount(); i++) {
      const at = (i + start) * 3;
      for (let c = 0; c < 3; c++)
        rgba[i * 4 + c] = 255 * (colors[at + c] + strength * (shaded[at + c] - colors[at + c]));
      rgba[i * 4 + 3] = 255;
    }
    prim.setAttribute(
      'COLOR_0',
      doc
        .createAccessor()
        .setBuffer(pos.getBuffer())
        .setType('VEC4')
        .setNormalized(true)
        .setArray(new Uint8Array(rgba.buffer)),
    );
  }
}

async function finish(path) {
  const id = basename(path, '.glb'),
    base = baseModelOf(id);
  const doc = await io.read(join(source, path));
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  const root = doc.getRoot(),
    extras = root.getExtras();
  if (extras.finishedModel) throw Error('Already finished ' + path);
  if (id !== base) {
    const sibling = join(dirname(path), base + '.glb');
    if (extras.sharedMaterialSha256 !== sharedMaterialDigest(join(source, sibling)))
      throw Error('Stale plain material ' + id);
    extras.sharedMaterialSha256 = sharedMaterialDigest(join(output, sibling));
  }
  root.setExtras({ ...extras, finishedModel: true });
  const pieces = root
    .listNodes()
    .flatMap((node) => (node.getMesh()?.listPrimitives() ?? []).map((prim) => ({ node, prim })));
  for (const { node, prim } of pieces) {
    const name = node.getName();
    dormers(doc, prim, id);
    if (id === 'temple') templeMesh(doc, prim, basename(dirname(path)) === 'low');
    if (id === 'apache' && name === 'fuselage') {
      simplify(prim, 0.9, 0.001);
      cockpitPosts(prim);
    }
    if (name === 'sail') await cutSail(doc, prim);
    if (id === 'skiff') gunwales(prim);
    if (id === 'skiff' || (id === 'war-boat' && name === 'hull')) fairPlanking(prim);
    if (id.startsWith('saucer-')) {
      if (!prim.getMaterial().getBaseColorTexture()) prim.setAttribute('TEXCOORD_0', null);
      if (name === 'dome') canopy(prim, id);
      else simplify(prim, 0.38, 0.009);
    } else if (id === 'flipper-shrimp' && prim.getMaterial().getAlphaMode() === 'OPAQUE') {
      simplify(prim, 0.6, 0.003);
    } else if (id === 'war-boat' && name === 'hull') simplify(prim, 0.76, 0.003);
  }
  if (id === 'war-boat') {
    const piece = (name) => pieces.find(({ node }) => node.getName() === name).prim;
    rigging(piece('mast'), piece('sail'));
  }
  paint(doc, id, pieces);
  if (id === 'flipper-shrimp') groupPaint(doc, root.listMeshes()[0]);
  for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) packAttributes(doc, prim);
  await doc.transform(
    prune({ keepLeaves: true, keepAttributes: true }),
    weld(),
    reorder({ encoder: MeshoptEncoder, target: 'performance' }),
  );
  const dest = join(output, path);
  mkdirSync(dirname(dest), { recursive: true });
  await io.write(dest, doc);
  console.log(path);
}

for (const name of [
  'boats/client/assets/war-boat.glb',
  'structures/client/assets/skiff.glb',
  ...['a', 'b', 'c'].map((code) => 'saucers/client/assets/saucer-' + code + '.glb'),
])
  await finish(join('plugins', name));
await finish('client/src/assets/apache/apache.glb');
for (const plugin of ['structures', 'temples'])
  for (const quality of ['low', 'original']) {
    const dir = join('plugins', plugin, 'client/assets/authored', quality);
    // Base materials must be written before the matching plain geometry.
    const names = readdirSync(join(source, dir)).filter((name) => name.endsWith('.glb'));
    names.sort((a, b) => Number(a.endsWith('-plain.glb')) - Number(b.endsWith('-plain.glb')));
    for (const name of names) await finish(join(dir, name));
  }
