import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { kit } from './masonry.mjs';
import { atlas, vaultPaint } from './surfaces.mjs';
import { temple, ricks } from './landmarks.mjs';
import { house } from './houses.mjs';
import { tower, works } from './town.mjs';
import { sourceMaterialDigest } from '../../../scripts/pack-plain-buildings.mjs';
import { baseModelOf, BUILDING_MODEL_FOOTPRINT_RADIUS_CELLS } from '../../../plugins/structures/buildingKinds.ts';
import { buildingDrawScale } from '../../../plugins/structures/client/buildingScale.ts';
import { Matrix4, BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { occlusion } from '../../../plugins/wildlife/tools/occlusion.mjs';
import { AUTHORED_RADII } from '../../../plugins/structures/client/authoredRadii.ts';
import { coast } from './coast.mjs';
const cli = createRequire(import.meta.resolve('@gltf-transform/cli'));
const { Document, NodeIO, VertexLayout } = cli('@gltf-transform/core');
const { ALL_EXTENSIONS, KHRMeshQuantization } = cli('@gltf-transform/extensions');
const { MeshoptEncoder } = cli('meshoptimizer');
const { weld, reorder, compactPrimitive } = cli('@gltf-transform/functions');
await MeshoptEncoder.ready;
const maxIndex = 0xffff;
const minimumNormalLength = 0.98;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).setVertexLayout(VertexLayout.SEPARATE);
const styles = {
  temple,
  'stone-cottage': house,
  'timber-house': house,
  'renaissance-workshop': house,
  longhouse: house,
  'medieval-dovecote': tower,
  watchtower: tower,
  'industrial-pump-house': works,
  'roman-granary': works,
  ricks,
};
const [source, data, ...selection] = process.argv.slice(2);
if (!source || !data || resolve(source) === resolve(data))
  throw Error('Expected original exports root and output root');
const excluded = new Set(['durands', 'flipper-shrimp']);
const ids = ['temple', ...Object.keys(BUILDING_MODEL_FOOTPRINT_RADIUS_CELLS).filter((id) => !excluded.has(id))];
const names = ids.filter((id) => id === baseModelOf(id) && (!selection.length || selection.includes(id)));
if (selection.some((id) => !names.includes(id))) throw Error('Unknown architecture selection');
const tileResolution = { original: 256, low: 128 };
const tiers = Object.keys(tileResolution);
const paints = new Map();
for (const tier of tiers) {
  const tile = tileResolution[tier];
  const [paint, glow] = await atlas(tile);
  paints.set(tier, { paint, glow, vault: await vaultPaint(tile, paint) });
}
function assetPath(id, tier) {
  return join('plugins', id === 'temple' ? 'temples' : 'structures', 'client/assets/authored', tier, id + '.glb');
}
for (const name of names) {
  const original = await io.read(join(source, assetPath(name, 'original')));
  const src = original.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('POSITION');
  const extent = new Vector3(...src.getMax([])).sub(new Vector3(...src.getMin([])));
  const variants = [name, ...ids.filter((id) => id !== name && baseModelOf(id) === name)];
  const models = tiers.flatMap((tier) =>
    variants.map((id) => makeModel(name, id, tier, extent, src.getMin([])[0])),
  );
  // The worst corner across all variants sets a single fit. Keep authored volume constant for buildingDrawScale.
  const fit = Math.min(
    1,
    ...models.map(({ id, radius }) => (name === 'temple' ? 1 : AUTHORED_RADII[id] / radius)),
  );
  for (const model of models) await writeModel(model, fit, name);
}
function makeModel(name, id, tier, extent, left) {
  const plain = id !== name;
  const kitModel = kit(tier === 'low');
  const draw = styles[name] ?? coast;
  if (name === 'temple') kitModel.at(0, 0, 0, Math.PI / 2, () => draw(kitModel, name));
  else draw(kitModel, name, plain);
  const { positions, uv, colors, indices } = kitModel;
  const geo = new BufferGeometry().setIndex(indices);
  for (const [key, items, n] of [
    ['position', positions, 3],
    ['color', colors, 3],
    ['uv', uv, 2],
  ])
    geo.setAttribute(key, new Float32BufferAttribute(items, n));
  geo.computeBoundingBox();
  const bounds = geo.boundingBox,
    mid = bounds.getCenter(new Vector3()),
    size = bounds.getSize(new Vector3());
  const pos = geo.attributes.position;
  let radius = 0;
  if (name === 'temple') {
    geo
      .translate(-bounds.min.x, -bounds.min.y, -mid.z)
      .scale(extent.x / size.x, extent.y / size.y, extent.z / size.z)
      .translate(left, 0, 0);
  } else {
    geo.translate(-mid.x, -bounds.min.y, -mid.z).scale(extent.x / size.x, extent.y / size.y, extent.z / size.z);
    for (let i = 0; i < pos.count; i++) radius = Math.max(radius, Math.hypot(pos.getX(i), pos.getZ(i)));
  }
  return { geo, id, tier, kitModel, radius };
}
async function writeModel({ geo, id, tier, kitModel }, fit, name) {
  const { uv, colors } = kitModel;
  const { paint, glow, vault } = paints.get(tier);
  const pos = geo.attributes.position;
  geo.scale(fit, 1 / (fit * fit), fit);
  geo.computeBoundingBox();
  const height = geo.boundingBox.max.y;
  if (name !== 'temple') buildingDrawScale(id, [{ geometry: geo, localMatrices: [new Matrix4()] }]);
  geo.computeVertexNormals();
  occlusion(geo);
  const doc = new Document(),
    buf = doc.createBuffer(),
    mesh = doc.createMesh(id),
    prim = doc.createPrimitive();
  const output = join(data, assetPath(id, tier));
  if (id !== name) {
    const base = join(dirname(output), name + '.glb');
    doc.getRoot().setExtras({ sharedMaterialSha256: sourceMaterialDigest(base) });
  } else {
    const texture = (img) => doc.createTexture().setImage(img).setMimeType('image/png');
    const mat = doc
      .createMaterial(name)
      .setMetallicFactor(0)
      .setRoughnessFactor(0.83)
      .setBaseColorTexture(texture(name === 'ricks' ? vault : paint));
    if (name === 'ricks') mat.setEmissiveTexture(texture(glow)).setEmissiveFactor([1, 1, 1]);
    prim.setMaterial(mat);
  }
  doc.createScene().addChild(doc.createNode(id).setMesh(mesh));
  const accessor = (data, type, norm = false) =>
    doc.createAccessor().setBuffer(buf).setArray(data).setType(type).setNormalized(norm);
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  if (pos.count - 1 > maxIndex) throw Error('Building needs wider indices: ' + id);
  const color = geo.attributes.color.array,
    rgba = new Uint8Array(pos.count * 4);
  // Blend occlusion with local paint. Darken the lowest fifth where the foundation meets soil.
  const shadowWeight = 0.7,
    footBrightness = 0.68,
    soilHeight = height / 5;
  for (let i = 0; i < pos.count; i++) {
    const above = Math.min(1, Math.max(0, pos.getY(i) / soilHeight));
    for (let j = 0; j < 3; j++)
      rgba[4 * i + j] = Math.round(
        255 *
          Math.min(
            1,
            (footBrightness + (1 - footBrightness) * above) *
              (shadowWeight * color[i * 3 + j] + (1 - shadowWeight) * colors[i * 3 + j]),
          ),
      );
    rgba[4 * i + 3] = 255;
  }
  const normals = geo.attributes.normal.array;
  for (let i = 0; i < pos.count; i++)
    if (Math.hypot(...normals.subarray(i * 3, i * 3 + 3)) < minimumNormalLength)
      throw Error('Degenerate face ' + id + ' ' + i);
  prim
    .setAttribute('POSITION', accessor(pos.array, 'VEC3'))
    .setAttribute(
      'NORMAL',
      accessor(
        Int8Array.from(normals, (n) => Math.round(127 * n)),
        'VEC3',
        true,
      ),
    )
    .setAttribute(
      'TEXCOORD_0',
      accessor(
        Uint16Array.from(uv, (n) => Math.round(65535 * n)),
        'VEC2',
        true,
      ),
    )
    .setAttribute('COLOR_0', accessor(rgba, 'VEC4', true))
    .setIndices(accessor(Uint16Array.from(kitModel.exterior()), 'SCALAR'));
  compactPrimitive(prim);
  mesh.addPrimitive(prim);
  await doc.transform(weld(), reorder({ encoder: MeshoptEncoder, target: 'performance' }));
  mkdirSync(dirname(output), { recursive: true });
  await io.write(output, doc);
  console.log(tier, id, prim.getIndices().getCount() / 3, prim.getAttribute('POSITION').getCount());
}
