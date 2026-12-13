import type { DataArrayTexture, Texture } from 'three';
import type { Renderer } from 'three/webgpu';
import { rendererBackendName } from './rendererBackend.ts';

// Three's WebGPU backend uploads ordinary data textures in full and array textures one layer at a time.

interface BackendTextureData {
  readonly texture?: GPUTexture;
  /** Absent on Three's shared placeholder texture. */
  readonly initialized?: boolean;
}

interface WebGpuBackendInternals {
  readonly device?: GPUDevice | null;
  get(object: object): BackendTextureData;
}

export interface TextureRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Writes `region` of the texture's own row-major `data` straight to its GPU texture.
 * False without a WebGPU texture yet: the caller falls back to `needsUpdate`.
 */
export function writeTextureRegion(
  renderer: Renderer,
  texture: Texture,
  data: Uint8Array,
  bytesPerTexel: number,
  rowTexels: number,
  region: TextureRegion,
): boolean {
  if (rendererBackendName(renderer) !== 'webgpu') return false;
  const backend = renderer.backend as unknown as WebGpuBackendInternals;
  const device = backend.device;
  const gpuTexture = backend.get(texture).texture;
  if (device == null || gpuTexture === undefined) return false;
  // Packed first: the browser stages every byte the source layout spans, whole rows included.
  const rowBytes = region.width * bytesPerTexel;
  const packed = new Uint8Array(rowBytes * region.height);
  for (let row = 0; row < region.height; row++) {
    const from = ((region.y + row) * rowTexels + region.x) * bytesPerTexel;
    packed.set(data.subarray(from, from + rowBytes), row * rowBytes);
  }
  device.queue.writeTexture(
    { texture: gpuTexture, origin: { x: region.x, y: region.y } },
    packed,
    { offset: 0, bytesPerRow: rowBytes, rowsPerImage: region.height },
    { width: region.width, height: region.height },
  );
  return true;
}

const RGBA_FLOAT_BYTES = 4 * Float32Array.BYTES_PER_ELEMENT;

/** Writes adjacent dirty RGBA32F layers together. Returns false before any write if Three must handle the upload. */
export function writeFloatRgbaLayers(
  renderer: Renderer,
  texture: DataArrayTexture,
  flaggedLayers: Uint8Array,
): boolean {
  if (rendererBackendName(renderer) !== 'webgpu') return false;
  const backend = renderer.backend as unknown as WebGpuBackendInternals;
  const device = backend.device;
  const { texture: gpuTexture, initialized } = backend.get(texture);
  const { data, width, height, depth } = texture.image;
  if (
    device == null ||
    gpuTexture === undefined ||
    initialized !== true ||
    !(data instanceof Float32Array) ||
    data.byteLength !== width * height * depth * RGBA_FLOAT_BYTES ||
    flaggedLayers.length !== depth ||
    texture.flipY ||
    texture.generateMipmaps ||
    gpuTexture.format !== 'rgba32float' ||
    gpuTexture.width !== width ||
    gpuTexture.height !== height ||
    gpuTexture.depthOrArrayLayers !== depth
  ) {
    return false;
  }
  const layerBytes = data.byteLength / depth;
  const destination = { texture: gpuTexture, origin: { x: 0, y: 0, z: 0 } };
  const layout = { offset: 0, bytesPerRow: layerBytes / height, rowsPerImage: height };
  const size = { width, height, depthOrArrayLayers: 0 };
  let layer = 0;
  while (layer < depth) {
    if (flaggedLayers[layer] === 0) {
      layer++;
      continue;
    }
    const first = layer;
    while (layer < depth && flaggedLayers[layer] !== 0) layer++;
    destination.origin.z = first;
    layout.offset = data.byteOffset + first * layerBytes;
    size.depthOrArrayLayers = layer - first;
    device.queue.writeTexture(destination, data.buffer, layout, size);
  }
  return true;
}
