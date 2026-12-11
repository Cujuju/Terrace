import type { InstancedBufferAttribute, InstancedMesh } from 'three';
import { StorageInstancedBufferAttribute, type Node } from 'three/webgpu';
import { instanceIndex, storage } from 'three/tsl';

const MATRIX_ELEMENTS = 16;

// three applies the instance matrix before the position slot and exposes no node for it. Storage
// backing gives three's instancing and this node one shared GPU buffer.
export function instanceMatrix(mesh: InstancedMesh): Node<'mat4'> {
  const current = mesh.instanceMatrix;
  const matrices =
    current instanceof StorageInstancedBufferAttribute
      ? current
      : new StorageInstancedBufferAttribute(current.array as Float32Array, MATRIX_ELEMENTS);
  // Replaces the attribute object: code still holding the old one would update a dead copy.
  mesh.instanceMatrix = matrices;
  return storage(matrices, 'mat4', matrices.count).element(instanceIndex);
}

/** Bind after instanceMatrix. Each update replaces the entire live prefix, including after a culled frame. */
export function createInstanceUpload(mesh: InstancedMesh, ...attributes: InstancedBufferAttribute[]): (count: number) => void {
  const writes = [mesh.instanceMatrix, ...attributes].map((attribute) => ({
    attribute,
    range: { start: 0, count: 0 },
  }));
  return (count) => {
    mesh.count = count;
    if (count === 0) return;
    for (const { attribute, range } of writes) {
      // Three clears ranges after upload. Reuse the record instead of allocating one every frame.
      range.count = count * attribute.itemSize;
      attribute.clearUpdateRanges();
      attribute.updateRanges.push(range);
      attribute.needsUpdate = true;
    }
  };
}
