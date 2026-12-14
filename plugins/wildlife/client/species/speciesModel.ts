import type { VertexFinish } from '../../../../client/src/render/rigFinish.ts';
import type {
  Bone,
  BufferGeometry,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
} from 'three';
import type { MoverGait } from '../../../../client/src/plugins/kit/moverGait.ts';

export type WildlifeGait = MoverGait | 'stepUp' | 'stepDown';

export interface SpeciesModelPool {
  keepGeometry<T extends BufferGeometry>(geometry: T): T;
  lambert(color: number, options?: { flatShading?: boolean }): MeshLambertMaterial;
  unlit(color: number): MeshBasicMaterial;
  part(geometry: BufferGeometry, material: Material, x: number, y: number, z: number): Mesh;
  rigged(): { root: Group; rig: Group };
}

export type SpeciesJoints = Readonly<Record<string, Bone>>;

export interface AuthoredSpecies {
  readonly root: Object3D;
  readonly joints: Readonly<Record<string, Object3D>>;
  animate(joints: SpeciesJoints, seconds: number, phase: number, gait: WildlifeGait): void;
  readonly finish?: (part: BufferGeometry) => VertexFinish;
  readonly posesByGait?: boolean;
  /**
   * Gaits whose pose depends on phase alone, never seconds or prior state; their captured poses
   * persist across frames. Requires `posesByGait`.
   */
  readonly staticGaits?: readonly MoverGait[];
  /** Climbs are leaps: the pose pitches the body along the arc; phase is leap progress. */
  readonly ownsClimbPitch?: boolean;
}

export type SpeciesModelBuilder = (pool: SpeciesModelPool) => AuthoredSpecies;

export const TWO_PI = Math.PI * 2;
