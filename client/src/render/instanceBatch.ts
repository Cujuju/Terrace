import type { InstancedMesh } from 'three';

/** Only for leaves with no other visibility gate or render callbacks. Three prepares draw state even at zero instances. */
export function setInstanceCount(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
}
