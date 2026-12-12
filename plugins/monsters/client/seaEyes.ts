import type { MeshLambertNodeMaterial } from 'three/webgpu';
import type { VertexFinish } from '../../../client/src/render/rigFinish.ts';
import { Color, MathUtils, Group, Mesh, SphereGeometry, Vector3 } from 'three';
import type { ModelWorkshop } from './geometry.ts';

const SLIT_DEPTH = 0.23;
const SLIT_HALF_HEIGHT = 0.19;
const SLIT_HALF_WIDTH = 0.78;
const SLIT_CENTER = 0.88;
const LID_SEGMENTS = 10;
const LID_RINGS = 6;
const PUPIL_COLOR = 0x08060a;

// Pupils bake into the existing opaque body surface.
export function seaEyeDetail(workshop: ModelWorkshop, radius: number) {
  const geometry = workshop.keepGeometry(new SphereGeometry(radius, LID_SEGMENTS, LID_RINGS));
  const pupil = workshop.lambert(PUPIL_COLOR);
  const detail = (position: Vector3, center: Vector3): Group => {
    const eye = new Group();
    eye.position.copy(position);
    eye.rotation.y = -Math.atan2(position.z - center.z, position.x - center.x);
    const slit = new Mesh(geometry, pupil);
    slit.position.x = radius * SLIT_CENTER;
    slit.scale.set(SLIT_DEPTH, SLIT_HALF_HEIGHT, SLIT_HALF_WIDTH);
    eye.add(slit);
    return eye;
  };
  return { detail, pupil };
}

const CATCHLIGHT = new Color(0xffefd8);
const GLOW_FRACTION = 0.065;

export function irisFinish(material: MeshLambertNodeMaterial, iris: Color, bearing: number): VertexFinish {
  material.emissive.multiplyScalar(GLOW_FRACTION);
  const forward = Math.cos(bearing);
  const lateral = Math.sin(bearing);
  return (_p, n, rgb) => {
    // Wrap the iris around both sides of the curved eye, including the rim seen from above.
    const facing = n.x * forward + Math.abs(n.z) * lateral;
    const tangent = n.x * lateral - Math.abs(n.z) * forward;
    const angle = Math.atan2(n.y, tangent);
    const streaks = Math.sin(18 * angle) * Math.sin(13 * angle) * 0.3;
    const glint = Math.hypot(n.y - 0.42, tangent - 0.26) / 0.13;
    const light = 0.78 + 0.42 * MathUtils.smoothstep(facing, 0.25, 0.8) + streaks;
    rgb.copy(iris).multiplyScalar(light * MathUtils.smoothstep(facing, 0.43, 0.79));
    rgb.lerp(CATCHLIGHT, Math.exp(-glint * glint) * 0.88);
  };
}
