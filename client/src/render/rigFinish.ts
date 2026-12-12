import { Color, Mesh, Vector3, type Object3D } from 'three';
import type { RigBlueprint } from './rigSkin.ts';

export type VertexFinish = (position: Vector3, normal: Vector3, color: Color) => void;

// After batching, rigid vertices still identify their source mesh. Edit the private bind pose, never a shared template.
export function finishRigidParts(
  root: Object3D,
  blueprint: RigBlueprint,
  select: (mesh: Mesh) => VertexFinish | undefined,
): void {
  const finishes: (VertexFinish | undefined)[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh) finishes[blueprint.jointIndex(node)] = select(node);
  });
  const p = new Vector3();
  const n = new Vector3();
  const rgb = new Color();
  for (const { geometry } of blueprint.surfaces) {
    const { skinIndex, position, normal, color } = geometry.attributes;
    let reshaped = false;
    for (let i = 0; i < position.count; i++) {
      const finish = finishes[skinIndex.getX(i)];
      if (!finish) continue;
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      rgb.fromBufferAttribute(color, i);
      finish(p, n, rgb);
      color.setXYZ(i, rgb.r, rgb.g, rgb.b);
      if (p.x === position.getX(i) && p.y === position.getY(i) && p.z === position.getZ(i)) continue;
      position.setXYZ(i, p.x, p.y, p.z);
      reshaped = true;
    }
    if (reshaped) geometry.computeVertexNormals();
  }
}
