import { BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, MathUtils, Vector3 } from 'three';

export const saturate = (x: number) => MathUtils.clamp(x, 0, 1);
export const band = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));
export const ease = (start: number, end: number, x: number) => MathUtils.smoothstep(x, start, end);
export const ink = (base: number, tip: number, amount: number) =>
  new Color(base).lerp(new Color(tip), saturate(amount));

type Pigment = (along: number, normal: Vector3, around: number, point: Vector3) => Color;

// Indexed patches in bind space. Closed cross sections share their seam vertices.
export class OrganicSurface {
  private positions: number[] = [];
  private colors: number[] = [];
  private faces: number[] = [];
  get vertexCount() {
    return this.positions.length / 3;
  }

  vertex(point: Vector3, color: Color) {
    this.positions.push(point.x, point.y, point.z);
    this.colors.push(color.r, color.g, color.b);
  }

  grid(
    rows: number,
    columns: number,
    wrap: boolean,
    sample: (v: number, u: number, row: number) => void,
    reverse = false,
  ) {
    const stride = wrap ? columns : columns + 1;
    const start = this.vertexCount;
    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column < stride; column++) sample(row / rows, column / columns, row);
      if (!row) continue;
      const offset = start + (row - 1) * stride;
      for (let column = 0; column < columns; column++) {
        const a = offset + column,
          d = offset + ((column + 1) % stride),
          b = a + stride,
          c = d + stride;
        if (reverse) this.faces.push(a, c, b, a, d, c);
        else this.faces.push(a, b, c, a, c, d);
      }
    }
  }

  sweep(
    points: readonly number[][],
    radius: (along: number) => number,
    pigment: Pigment,
    rows: number,
    columns: number,
    shape?: (p: Vector3, t: number) => void,
  ) {
    const path = new CatmullRomCurve3(points.map((point) => new Vector3().fromArray(point)));
    const frames = path.computeFrenetFrames(rows, false);
    const center = new Vector3(),
      normal = new Vector3(),
      point = new Vector3();
    this.grid(
      rows,
      columns,
      true,
      (t, u, row) => {
        if (u === 0) path.getPointAt(t, center);
        const angle = 2 * Math.PI * u;
        normal
          .copy(frames.normals[row]!)
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(frames.binormals[row]!, Math.sin(angle));
        point.copy(center).addScaledVector(normal, radius(t));
        shape?.(point, t);
        this.vertex(point, pigment(t, normal, u, point));
      },
      true,
    );
  }

  geometry() {
    const g = new BufferGeometry();
    g.setIndex(this.faces);
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    g.computeVertexNormals();
    return g;
  }
}
