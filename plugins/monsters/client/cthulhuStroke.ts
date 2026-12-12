import { Bone, Vector3, type Object3D } from 'three';

const { PI, sin, cos } = Math;

const STROKE_RADIANS_PER_SECOND = 1.83;

export function strokeBones(side: number) {
  const root = new Bone();
  function hinge(parent: Bone, pivot: Vector3) {
    const joint = new Bone();
    joint.position.copy(pivot).sub(parent.getWorldPosition(new Vector3()));
    parent.add(joint);
    return joint;
  }
  const v = (x: number, y: number, z: number) => new Vector3(x, y, side * z);
  const shoulder = hinge(root, v(0.01, 5.72, 2.27)),
    elbow = hinge(shoulder, v(0.23, 4.08, 3.68));
  const wrist = hinge(elbow, v(2.32, 3.46, 3.89));
  const grip = hinge(wrist, v(3.54, 2.9, 3.67));
  const hip = hinge(root, v(-0.25, 3.63, 1.19)),
    knee = hinge(hip, v(1.14, 2.18, 1.92));
  const heel = hinge(knee, v(-0.25, 0.72, 2.07));

  return { root, shoulder, elbow, wrist, grip, hip, knee, heel };
}

type Stroke<T> = Record<keyof ReturnType<typeof strokeBones>, T>;
export function mapStroke<T, U>(bones: Stroke<T>, map: (bone: T) => U): Stroke<U> {
  return {
    root: map(bones.root),
    shoulder: map(bones.shoulder),
    elbow: map(bones.elbow),
    wrist: map(bones.wrist),
    grip: map(bones.grip),
    hip: map(bones.hip),
    knee: map(bones.knee),
    heel: map(bones.heel),
  };
}
export function swim(
  { shoulder, elbow, wrist, grip, hip, knee, heel }: Stroke<Object3D>,
  side: number,
  t: number,
) {
  const stroke = STROKE_RADIANS_PER_SECOND * t + side * PI * 0.5;
  const pull = sin(stroke),
    sweep = cos(stroke),
    reach = sin(stroke - 0.72);
  shoulder.rotation.set(side * (0.075 + 0.15 * sweep), side * (0.08 + 0.21 * pull), 0.04 + 0.155 * pull);
  elbow.rotation.set(0, side * (-0.103 + 0.36 * reach), 0.125 + 0.155 * reach);
  wrist.rotation.set(
    -side * (0.11 - 0.21 * sweep),
    side * 0.22 * cos(stroke - 0.86),
    -0.075 + 0.255 * sin(stroke - 1.35),
  );
  grip.rotation.z = -0.155 + 0.41 * cos(stroke - 0.31);
  hip.rotation.set(side * 0.13 * sweep, side * (0.02 + 0.08 * reach), -0.22 * pull);
  knee.rotation.z = -0.14 + 0.29 * reach;
  heel.rotation.z = -0.087 + 0.225 * pull - 0.14 * sweep;
}
export type StrokeSlots = Stroke<number>;
