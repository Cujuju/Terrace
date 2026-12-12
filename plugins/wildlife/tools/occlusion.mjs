import { Box3, Vector3 } from 'three';
const { sin, cos, abs, sqrt, PI } = Math;
// Offline only. Bake visibility into linear vertex colours, retaining some blue in shadow.
export function occlusion(g) {
  const contrast = 1.23,
    { position: p, color: c, normal: n } = g.attributes;
  const box = new Box3().setFromBufferAttribute(p),
    ctr = box.getCenter(new Vector3());
  const size = 256,
    world = box.getSize(new Vector3()).length(),
    scale = (size - 2) / world,
    faces = g.index?.array || Uint32Array.from({ length: p.count }, (_, i) => i);
  const depth = new Float32Array(size * size),
    px = new Float32Array(p.count),
    py = px.slice(),
    pz = px.slice(),
    weight = px.slice(),
    hit = px.slice();
  const d = new Vector3(),
    r = new Vector3(),
    s = new Vector3(),
    v = new Vector3();
  // A Fibonacci sphere of orthographic depth maps. Bias scales with the projected pixel footprint.
  const samples = 52,
    goldenAngle = PI * (3 - sqrt(5)),
    slopeBias = 0.66,
    falloff = 0.018;
  for (let a = 0; a < samples; a++) {
    const h = (2 * (a + 0.5)) / samples - 1,
      az = a * goldenAngle,
      xy = sqrt(1 - h * h);
    d.set(xy * cos(az), h, xy * sin(az));
    r.set(-sin(az), 0, cos(az));
    s.crossVectors(d, r);
    depth.fill(-Infinity);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).sub(ctr).multiplyScalar(scale);
      px[i] = v.dot(r) + size / 2;
      py[i] = v.dot(s) + size / 2;
      pz[i] = v.dot(d);
    }
    for (let t = 0; t < faces.length; t += 3) {
      const i = faces[t],
        j = faces[t + 1],
        k = faces[t + 2];
      const x = px[i],
        y = py[i],
        u = px[j] - x,
        v = py[j] - y,
        w = px[k] - x,
        h = py[k] - y;
      const det = u * h - v * w;
      if (abs(det) < 0.001) continue;
      const endX = Math.max(x, px[j], px[k]),
        endY = Math.max(y, py[j], py[k]);
      for (let b = Math.ceil(Math.min(y, py[j], py[k])); b <= endY; b++)
        for (let a = Math.ceil(Math.min(x, px[j], px[k])); a <= endX; a++) {
          const l = ((a - x) * h - (b - y) * w) / det,
            m = ((b - y) * u - (a - x) * v) / det;
          if (l >= 0 && m >= 0 && l + m <= 1) {
            const key = b * size + a;
            depth[key] = Math.max(depth[key], pz[i] + l * (pz[j] - pz[i]) + m * (pz[k] - pz[i]));
          }
        }
    }
    for (let i = 0; i < p.count; i++) {
      const facing = v.fromBufferAttribute(n, i).dot(d);
      if (facing <= 0) continue;
      const dz = depth[Math.round(py[i]) * size + Math.round(px[i])] - pz[i];
      weight[i] += facing;
      if (dz > slopeBias / facing) hit[i] += facing / (1 + dz * falloff);
    }
  }
  for (let i = 0; i < c.count; i++) {
    const f = Math.max(0.21, 1 - (contrast * hit[i]) / (weight[i] || 1));
    c.setXYZ(i, c.getX(i) * f, c.getY(i) * f, c.getZ(i) * Math.pow(f, 0.85));
  }
}
