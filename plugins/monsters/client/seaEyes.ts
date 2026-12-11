import { Group, Mesh, SphereGeometry, Vector3 } from 'three';
import type { ModelWorkshop } from './geometry.ts';

const SLIT_DEPTH = 0.23;
const SLIT_HALF_HEIGHT = 0.19;
const SLIT_HALF_WIDTH = 0.78;
const SLIT_CENTER = 0.88;
const BROW_DEPTH = 0.82;
const BROW_OVERHANG = 0.80;
const BROW_RISE = 0.31;
const BROW_SPAN = 1.24;
const BROW_SLOPE = 0.23;
const LID_SEGMENTS = 10;
const LID_RINGS = 6;
const SOCKET_COLOR = 0x100f19;
const PUPIL_COLOR = 0x08060a;

// Both lids and pupils bake into the existing opaque body surface.
export function seaEyeDetail(workshop: ModelWorkshop, radius: number) {
  const geometry = workshop.keepGeometry(new SphereGeometry(radius, LID_SEGMENTS, LID_RINGS));
  const socket = workshop.lambert(SOCKET_COLOR);
  const pupil = workshop.lambert(PUPIL_COLOR);
  return (position: Vector3, side: number, center: Vector3): Group => {
    const eye = new Group();
    eye.position.copy(position);
    eye.rotation.y = -Math.atan2(position.z - center.z, position.x - center.x);
    const slit = new Mesh(geometry, pupil);
    slit.position.x = radius * SLIT_CENTER;
    slit.scale.set(SLIT_DEPTH, SLIT_HALF_HEIGHT, SLIT_HALF_WIDTH);
    const brow = new Mesh(geometry, socket);
    brow.position.y = radius * BROW_OVERHANG;
    brow.rotation.x = -side * BROW_SLOPE;
    brow.scale.set(BROW_DEPTH, BROW_RISE, BROW_SPAN);
    eye.add(slit, brow);
    return eye;
  };
}
