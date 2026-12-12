import { Float32BufferAttribute, type Color, type Vector3 } from 'three';
import { OrganicSurface, ease } from '../../../client/src/render/organicSurface.ts';

// Local bone slots are remapped by bakeRig. The template worker transfers float attributes.
export class CthulhuSkin extends OrganicSurface {
  private joints: number[] = [];
  private weights: number[] = [];
  private bind(from: number, to: number, mix: number) {
    this.joints.push(from, to, 0, 0);
    this.weights.push(1 - mix, mix, 0, 0);
  }
  point(p: Vector3, color: Color, from: number, to = from, mix = 0) {
    this.bind(from, to, mix);
    this.vertex(p, color);
  }
  curl(
    path: number[][],
    radius: (t: number) => number,
    paint: Parameters<OrganicSurface['sweep']>[2],
    root: number,
    rows: number,
    columns: number,
    tip = root,
  ) {
    this.sweep(
      path,
      radius,
      (t, n, u, p) => {
        this.bind(root, tip, root === tip ? 0 : ease(0.21, 0.67, t));
        return paint(t, n, u, p);
      },
      rows,
      columns,
    );
  }
  override geometry() {
    const geometry = super.geometry();
    geometry.setAttribute('skinIndex', new Float32BufferAttribute(this.joints, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(this.weights, 4));
    return geometry;
  }
}
