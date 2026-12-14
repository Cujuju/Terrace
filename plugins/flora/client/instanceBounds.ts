import { Sphere, type BufferAttribute, type BufferGeometry, type InstancedMesh } from 'three';

export const MATRIX_FLOATS_PER_INSTANCE = 16;

export const COLOR_FLOATS_PER_INSTANCE = 3;

export interface InstanceReach {
  readonly horizontal: number;
  readonly up: number;
  readonly down: number;
}

export function geometryReach(geometry: BufferGeometry): InstanceReach {
  if (geometry.boundingBox === null) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (box === null) return { horizontal: 0, up: 0, down: 0 };

  const horizontal = Math.max(
    Math.hypot(box.min.x, box.min.z),
    Math.hypot(box.min.x, box.max.z),
    Math.hypot(box.max.x, box.min.z),
    Math.hypot(box.max.x, box.max.z),
  );
  return {
    horizontal,
    up: Math.max(0, box.max.y),
    down: Math.max(0, -box.min.y),
  };
}

export function clusteredReach(
  stem: InstanceReach,
  extraHorizontal: number,
  upFactor: number,
): InstanceReach {
  return {
    horizontal: stem.horizontal + extraHorizontal,
    up: stem.up * upFactor,
    down: stem.down * upFactor,
  };
}

export function scaledReach(reach: InstanceReach, scale: number): InstanceReach {
  return {
    horizontal: reach.horizontal * scale,
    up: reach.up * scale,
    down: reach.down * scale,
  };
}

export interface PlacementExtent {
  empty: boolean;
  dirty: boolean;
  count: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  readonly coords: number[];
}

const COORDS_PER_PLACEMENT = 3;

export function createPlacementExtent(): PlacementExtent {
  return {
    empty: true,
    dirty: false,
    count: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    minZ: 0,
    maxZ: 0,
    coords: [],
  };
}

export function clearPlacementExtent(extent: PlacementExtent): void {
  extent.empty = true;
  extent.dirty = false;
  extent.count = 0;
  extent.coords.length = 0;
}

export function includePlacement(
  extent: PlacementExtent,
  x: number,
  y: number,
  z: number,
): void {
  const base = extent.count * COORDS_PER_PLACEMENT;
  extent.coords[base] = x;
  extent.coords[base + 1] = y;
  extent.coords[base + 2] = z;
  extent.count++;

  if (extent.empty) {
    extent.empty = false;
    extent.dirty = false;
    extent.minX = extent.maxX = x;
    extent.minY = extent.maxY = y;
    extent.minZ = extent.maxZ = z;
    return;
  }
  if (extent.dirty) return;
  if (x < extent.minX) extent.minX = x;
  else if (x > extent.maxX) extent.maxX = x;
  if (y < extent.minY) extent.minY = y;
  else if (y > extent.maxY) extent.maxY = y;
  if (z < extent.minZ) extent.minZ = z;
  else if (z > extent.maxZ) extent.maxZ = z;
}

/** Swap-removes `slot` in O(1); marks dirty only when an extremum leaves. */
export function removePlacementAt(extent: PlacementExtent, slot: number): void {
  const last = extent.count - 1;
  if (slot < 0 || slot > last) return;
  const base = slot * COORDS_PER_PLACEMENT;
  const rx = extent.coords[base]!;
  const ry = extent.coords[base + 1]!;
  const rz = extent.coords[base + 2]!;
  if (slot !== last) {
    const lastBase = last * COORDS_PER_PLACEMENT;
    extent.coords[base] = extent.coords[lastBase]!;
    extent.coords[base + 1] = extent.coords[lastBase + 1]!;
    extent.coords[base + 2] = extent.coords[lastBase + 2]!;
  }
  extent.count = last;
  extent.coords.length = last * COORDS_PER_PLACEMENT;
  if (last === 0) {
    extent.empty = true;
    extent.dirty = false;
    return;
  }
  if (
    !extent.dirty &&
    (rx === extent.minX ||
      rx === extent.maxX ||
      ry === extent.minY ||
      ry === extent.maxY ||
      rz === extent.minZ ||
      rz === extent.maxZ)
  ) {
    extent.dirty = true;
  }
}

function tightenExtent(extent: PlacementExtent): void {
  if (!extent.dirty) return;
  extent.dirty = false;
  const coords = extent.coords;
  const total = extent.count * COORDS_PER_PLACEMENT;
  if (total === 0) {
    extent.empty = true;
    return;
  }
  let minX = coords[0]!;
  let maxX = minX;
  let minY = coords[1]!;
  let maxY = minY;
  let minZ = coords[2]!;
  let maxZ = minZ;
  for (let i = COORDS_PER_PLACEMENT; i < total; i += COORDS_PER_PLACEMENT) {
    const x = coords[i]!;
    const y = coords[i + 1]!;
    const z = coords[i + 2]!;
    if (x < minX) minX = x;
    else if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    else if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    else if (z > maxZ) maxZ = z;
  }
  extent.empty = false;
  extent.minX = minX;
  extent.maxX = maxX;
  extent.minY = minY;
  extent.maxY = maxY;
  extent.minZ = minZ;
  extent.maxZ = maxZ;
}

export function writeInstanceSphere(
  mesh: InstancedMesh,
  extent: PlacementExtent,
  reach: InstanceReach,
): void {
  tightenExtent(extent);
  if (mesh.boundingSphere === null) mesh.boundingSphere = new Sphere();
  const sphere = mesh.boundingSphere;
  if (extent.empty) {
    sphere.makeEmpty();
    return;
  }

  const minX = extent.minX - reach.horizontal;
  const maxX = extent.maxX + reach.horizontal;
  const minY = extent.minY - reach.down;
  const maxY = extent.maxY + reach.up;
  const minZ = extent.minZ - reach.horizontal;
  const maxZ = extent.maxZ + reach.horizontal;

  sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
}

export function uploadAllInstances(
  attribute: BufferAttribute,
  instanceCount: number,
  floatsPerInstance: number,
): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, instanceCount * floatsPerInstance);
  attribute.needsUpdate = true;
}

export function uploadInstanceRun(
  attribute: BufferAttribute,
  firstInstance: number,
  instanceCount: number,
  floatsPerInstance: number,
): void {
  if (instanceCount <= 0) return;
  attribute.addUpdateRange(firstInstance * floatsPerInstance, instanceCount * floatsPerInstance);
  attribute.needsUpdate = true;
}
