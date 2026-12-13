import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseModelOf } from '../plugins/structures/buildingKinds.ts';

const GLB_HEADER = 12;
const CHUNK_HEADER = 8;
const JSON_START = GLB_HEADER + CHUNK_HEADER;
const ALIGNMENT = 4;
const TEXTURE_EXTENSION = 'KHR_texture_basisu';

function readModel(path) {
  const file = readFileSync(path);
  const end = JSON_START + file.readUInt32LE(GLB_HEADER);
  if (file.toString('ascii', 0, 4) !== 'glTF' || file.readUInt32LE(4) !== 2 ||
      file.toString('ascii', end + 4, end + CHUNK_HEADER) !== 'BIN\0' ||
      file.readUInt32LE(end) !== file.length - end - CHUNK_HEADER) {
    throw new Error(`Expected a GLB 2 file with a single binary chunk at ${path}`);
  }
  const json = JSON.parse(file.toString('utf8', JSON_START, end));
  const bin = file.subarray(end + CHUNK_HEADER);
  const images = (json.images ?? []).map(({ bufferView }) => {
    const { byteOffset, byteLength } = json.bufferViews[bufferView];
    return bin.subarray(byteOffset, byteOffset + byteLength);
  });
  return { file, json, bin, images };
}

const materialKeys = ['materials', 'textures', 'samplers'];

function materialDigest({ json, images }) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(materialKeys.map((key) => json[key])));
  hash.update(JSON.stringify(images.map((image) => image.length)));
  for (const image of images) hash.update(image);
  return hash.digest('hex');
}

export function sourceMaterialDigest(path) {
  return materialDigest(readModel(path));
}

function pack(path, source) {
  const model = readModel(path);
  const { file, json, bin, images } = model;
  const packed = !json.materials && !json.images;
  const digest = sourceMaterialDigest(source);
  const original = packed ? json.extras?.sharedMaterialSha256 : materialDigest(model);
  if (original !== digest) {
    throw new Error(`Material mismatch at ${path}. Refresh both exports before packing.`);
  }
  if (packed) return;

  // The authored exporter places all geometry first, then one buffer view per KTX2 map.
  const first = json.bufferViews.length - images.length;
  const primitives = json.meshes.flatMap((mesh) => mesh.primitives);
  if (!images.length || json.buffers.length !== 1 || primitives.length !== 1 || primitives[0].material !== 0 ||
      json.images.some((image, i) => image.bufferView !== first + i || image.mimeType !== 'image/ktx2') ||
      json.accessors.some((a) => a.bufferView >= first || a.sparse) ||
      json.extensionsUsed.some((ext) => ext !== TEXTURE_EXTENSION)) {
    throw new Error(`Unexpected authored layout at ${path}`);
  }
  const geometryLength = json.bufferViews[first].byteOffset;
  if (json.bufferViews.slice(0, first).some((view) => (view.byteOffset ?? 0) + view.byteLength > geometryLength)) {
    throw new Error(`Geometry overlaps the texture payload at ${path}`);
  }
  json.bufferViews.length = first;
  json.buffers[0].byteLength = geometryLength;
  json.extras = { ...json.extras, sharedMaterialSha256: digest };
  for (const key of [...materialKeys, 'images', 'extensionsUsed', 'extensionsRequired']) delete json[key];
  delete primitives[0].material;

  const data = Buffer.from(JSON.stringify(json));
  const padded = Math.ceil(data.length / ALIGNMENT) * ALIGNMENT;
  const end = JSON_START + padded;
  const glb = Buffer.alloc(end + CHUNK_HEADER + geometryLength, ' ');
  file.copy(glb, 0, 0, JSON_START);
  glb.writeUInt32LE(glb.length, GLB_HEADER - 4);
  glb.writeUInt32LE(padded, GLB_HEADER);
  data.copy(glb, JSON_START);
  glb.writeUInt32LE(geometryLength, end);
  glb.write('BIN\0', end + 4);
  bin.copy(glb, end + CHUNK_HEADER, 0, geometryLength);
  writeFileSync(path, glb);
}

if (import.meta.main) {
  const root = process.argv[2] ?? join(import.meta.dirname, '../plugins/structures/client/assets/authored');
  for (const quality of ['low', 'original']) {
    const dir = join(root, quality);
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.glb')) continue;
      const id = name.slice(0, -'.glb'.length);
      const source = baseModelOf(id);
      if (source !== id) pack(join(dir, name), join(dir, source + '.glb'));
    }
  }
}
