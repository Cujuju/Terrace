import { InstancedBufferAttribute, type InstancedMesh } from 'three';
import { StorageInstancedBufferAttribute } from 'three/webgpu';
import { STRUCTURES_CELL_KEY_STRIDE, structureKey } from '../protocol.ts';
import type { StructurePlacement } from './models.ts';

interface Slot {
  readonly key: number;
  current?: StructurePlacement;
  incoming?: StructurePlacement;
}

// Previews can draw multiple copies at one anchor. Match those by occurrence within the kind.
const CELL_KEY_SPACE = STRUCTURES_CELL_KEY_STRIDE ** 2;

function sameTransform(a: StructurePlacement, b: StructurePlacement): boolean {
  return a.x === b.x && a.z === b.z && a.groundY === b.groundY && a.scale === b.scale && a.yaw === b.yaw;
}

export class BuildingSlots {
  private readonly byCell = new Map<number, Slot>();
  private readonly live: Slot[] = [];
  private readonly additions: Slot[] = [];
  private incomingCount = 0;

  readonly matrices: number[] = [];
  readonly colors: number[] = [];
  readonly cells: number[] = [];

  get count(): number {
    return this.live.length;
  }

  at(index: number): StructurePlacement {
    return this.live[index].current!;
  }

  include(placement: StructurePlacement): void {
    let key = structureKey(placement.cellX, placement.cellY);
    let slot = this.byCell.get(key);
    while (slot?.incoming !== undefined) {
      key += CELL_KEY_SPACE;
      slot = this.byCell.get(key);
    }
    if (slot === undefined) {
      slot = { key };
      this.byCell.set(key, slot);
      this.additions.push(slot);
    }
    slot.incoming = placement;
    this.incomingCount++;
  }

  reconcile(): void {
    this.matrices.length = this.colors.length = this.cells.length = 0;
    const count = this.incomingCount;
    // Fill holes with arrivals first. Only survivors beyond the new end must move.
    for (let i = this.live.length - 1; i >= count; i--) {
      const slot = this.live[i];
      if (slot.incoming === undefined) this.byCell.delete(slot.key);
      else this.additions.push(slot);
    }
    let added = 0;
    for (let i = 0; i < count; i++) {
      const old = this.live[i];
      let slot = old;
      if (old?.incoming === undefined) {
        if (old !== undefined) this.byCell.delete(old.key);
        slot = this.live[i] = this.additions[added++];
        this.cells.push(i);
      }
      const previous = old?.current;
      const next = slot.incoming!;
      slot.incoming = undefined;
      const moved = previous === undefined || !sameTransform(previous, next);
      const recolored = previous?.race !== next.race;
      if (moved) this.matrices.push(i);
      if (recolored) this.colors.push(i);
      if (slot !== old || moved || recolored) slot.current = { ...next };
    }
    this.live.length = count;
    this.incomingCount = this.additions.length = 0;
  }
}

const RGB_COMPONENTS = 3;
interface MatrixBuffer {
  readonly buffer?: unknown;
}

const firstUploads = new WeakMap<InstancedBufferAttribute, MatrixBuffer>();

export function prepareBuildingMesh(mesh: InstancedMesh, tinted: boolean): void {
  // Three's uniform matrix path ignores ranges. Storage keeps the original matrix array and uses ranged writes.
  const { array, itemSize, count } = mesh.instanceMatrix;
  const matrices = new StorageInstancedBufferAttribute(array, itemSize);
  mesh.instanceMatrix = matrices;
  if (tinted) mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * RGB_COMPONENTS), RGB_COMPONENTS);

  // WebGPU maps the whole buffer at creation without clearing ranges. compileAsync can defer creation past onAfterRender.
  const before = mesh.onBeforeRender;
  mesh.onBeforeRender = (renderer, ...args) => {
    const { backend } = renderer as unknown as { backend?: { get(attribute: InstancedBufferAttribute): MatrixBuffer } };
    if (backend !== undefined) firstUploads.set(matrices, backend.get(matrices));
    mesh.onBeforeRender = before;
    before.call(mesh, renderer, ...args);
  };
}

export function uploadSlots(attribute: InstancedBufferAttribute, slots: number[], instancesPerSlot: number): void {
  if (slots.length === 0) return;
  if (firstUploads.get(attribute)?.buffer !== undefined) {
    attribute.clearUpdateRanges();
    firstUploads.delete(attribute);
  }

  // Ranges stay pending across redraws until Three consumes them, including while culled.
  const ranges = attribute.updateRanges;
  const stride = instancesPerSlot * attribute.itemSize;
  let cursor = 0;
  for (const slot of slots) {
    const start = slot * stride;
    const end = start + stride;
    while (cursor < ranges.length && ranges[cursor].start + ranges[cursor].count < start) cursor++;
    const range = ranges[cursor];
    if (range === undefined || range.start > end) {
      ranges.splice(cursor, 0, { start, count: stride });
      continue;
    }
    const mergedEnd = Math.max(end, range.start + range.count);
    range.start = Math.min(range.start, start);
    range.count = mergedEnd - range.start;
    const next = ranges[cursor + 1];
    if (next !== undefined && next.start === mergedEnd) {
      range.count += next.count;
      ranges.splice(cursor + 1, 1);
    }
  }
  attribute.needsUpdate = true;
}
