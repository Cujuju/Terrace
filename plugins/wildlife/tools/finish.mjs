// Offline final pass over the exported GLBs. Work in model space, then return each part to its original bind space.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BufferGeometry, Color, Float32BufferAttribute, Matrix3, Matrix4, Vector2, Vector3 } from 'three';
import { occlusion } from './occlusion.mjs';
import { angler, deer, fish, ray, shark, softNormals, wolf } from './pigments.mjs';

// Use the same glTF reader and extensions as the repository's pinned export CLI.
const cli = createRequire(import.meta.resolve('@gltf-transform/cli'));
const { NodeIO, VertexLayout } = cli('@gltf-transform/core');
const { ALL_EXTENSIONS } = cli('@gltf-transform/extensions');
const { prune } = cli('@gltf-transform/functions');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).setVertexLayout(VertexLayout.SEPARATE);
const [source, maps, output] = process.argv.slice(2);
if (!output || resolve(source) === resolve(output))
  throw Error('Expected source, maps and separate output directories');

const profiles = {
  fish: {
    paint: fish,
    atlas: 'scales',
    decals: ['gill_line', 'lateral_line_port', 'lateral_line_starboard'],
  },
  angelfish: { paint: (vertex) => fish(vertex, true), atlas: 'scales', decals: ['mouth'] },
  ray: { paint: ray, atlas: 'disc' },
  shark: { paint: shark },
  deepsea: { paint: angler },
  'grazer-deer': { paint: deer, fur: true },
  wolf: { paint: wolf, fur: true },
};

function binding(node, primitive) {
  const skin = node.getSkin();
  if (!skin) {
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    return () => ({ matrix, part: node.getName() });
  }
  const indices = primitive.getAttribute('JOINTS_0');
  const weights = primitive.getAttribute('WEIGHTS_0');
  const joints = skin.listJoints();
  const offsets = joints.map((joint, i) =>
    new Matrix4()
      .fromArray(joint.getWorldMatrix())
      .multiply(new Matrix4().fromArray(skin.getInverseBindMatrices().getElement(i, []))),
  );
  return (i) => {
    const bones = indices.getElement(i, []);
    const matrix = new Matrix4();
    matrix.elements.fill(0);
    for (const [slot, weight] of weights.getElement(i, []).entries()) {
      const offset = offsets[bones[slot]].elements;
      for (let k = 0; k < offset.length; k++) matrix.elements[k] += weight * offset[k];
    }
    return { matrix, part: joints[bones[0]].getName() };
  };
}

function paintModel(doc, profile) {
  const positions = [],
    normals = [],
    colours = [],
    faces = [],
    vertices = [];
  const materials = new Set();
  for (const node of doc.getRoot().listNodes()) {
    if (profile.decals?.includes(node.getName())) {
      node.dispose();
      continue;
    }
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const material = primitive.getMaterial();
      if (material.getExtension('KHR_materials_unlit')) continue;
      materials.add(material);
      const position = primitive.getAttribute('POSITION'),
        normal = primitive.getAttribute('NORMAL');
      const sourceColour = primitive.getAttribute('COLOR_0');
      const uv = primitive.getAttribute('TEXCOORD_0');
      const bind = binding(node, primitive);
      const start = vertices.length;
      for (const index of primitive.getIndices().getArray()) faces.push(start + index);
      const rgba = new Uint8Array(position.getCount() * 4);
      for (let i = 0; i < position.getCount(); i++) {
        const { matrix, part } = bind(i);
        const p = new Vector3().fromArray(position.getElement(i, [])).applyMatrix4(matrix);
        const n = new Vector3()
          .fromArray(normal.getElement(i, []))
          .applyNormalMatrix(new Matrix3().getNormalMatrix(matrix));
        const rgb = new Color().fromArray(material.getBaseColorFactor());
        if (sourceColour) rgb.multiply(new Color().fromArray(sourceColour.getElement(i, [])));
        const projected = new Vector2();
        profile.paint({ p, n, rgb, part, uv: projected });
        if (profile.atlas) uv.setElement(i, projected.toArray());
        positions.push(...p.toArray());
        normals.push(...n.toArray());
        colours.push(...rgb.toArray());
        vertices.push({ matrix, position, normal, rgba, i });
      }
      primitive.setAttribute(
        'COLOR_0',
        doc
          .createAccessor()
          .setType('VEC4')
          .setNormalized(true)
          .setArray(rgba)
          .setBuffer(position.getBuffer()),
      );
    }
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(faces);
  for (const [name, data] of Object.entries({ position: positions, normal: normals, color: colours }))
    geometry.setAttribute(name, new Float32BufferAttribute(data, 3));
  if (profile.fur) softNormals(geometry);
  if (profile.atlas !== 'scales') occlusion(geometry);
  const attr = geometry.attributes;
  for (const [index, { matrix, position, normal, rgba, i }] of vertices.entries()) {
    const p = new Vector3().fromBufferAttribute(attr.position, index).applyMatrix4(matrix.clone().invert());
    position.setElement(i, p.toArray());
    if (profile.fur) {
      const n = new Vector3()
        .fromBufferAttribute(attr.normal, index)
        .applyNormalMatrix(new Matrix3().setFromMatrix4(matrix).transpose());
      normal.setElement(i, n.toArray());
    }
    const rgb = new Color().fromBufferAttribute(attr.color, index);
    rgba.set([...rgb.toArray().map((c) => Math.round(255 * Math.min(1, Math.max(0, c)))), 255], 4 * i);
  }
  for (const material of materials) {
    material.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0);
    if (profile.fur) material.setRoughnessFactor(0.79);
    if (profile.atlas === 'scales') material.setNormalScale(0.58);
    if (profile.atlas === 'disc')
      material
        .setNormalTexture(null)
        .setMetallicRoughnessTexture(null)
        .setRoughnessFactor((0.5 * 224) / 255);
  }
}

for (const [name, profile] of Object.entries(profiles)) {
  const file = name + '.glb';
  const doc = await io.read(join(source, file));
  const nodes = doc.getRoot().listNodes();
  for (const decal of profile.decals ?? []) {
    if (!nodes.some((node) => node.getName() === decal))
      throw Error(file + ' requires the original export with ' + decal);
  }
  paintModel(doc, profile);
  await doc.transform(prune({ keepLeaves: true, keepAttributes: true }));
  if (profile.atlas)
    for (const texture of doc.getRoot().listTextures()) {
      texture.setImage(readFileSync(join(maps, texture.getName() + '.ktx2')));
    }
  await io.write(join(output, file), doc);
  console.log(file);
}
