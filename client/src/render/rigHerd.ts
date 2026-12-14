import {
  Bone,
  DataArrayTexture,
  FloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  NearestFilter,
  RGBAFormat,
  Sphere,
  Vector3,
} from 'three';
import {
  StorageInstancedBufferAttribute,
  type Node,
  type NodeMaterial,
  type Renderer,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  int,
  ivec2,
  mat4,
  normalLocal,
  textureLoad,
  vec4,
} from 'three/tsl';
import { writeFloatRgbaLayers } from './gpuTextureWrite.ts';
import { setInstanceCount } from './instanceBatch.ts';
import { instanceMatrix as instanceMatrixNode } from './instanceMatrix.ts';
import { compose } from './materialSlots.ts';
import { toNodeMaterial } from './nodeMaterialFrom.ts';
import type { RigBlueprint } from './rigSkin.ts';

const MATRIX_ELEMENTS = 16;
const MATRIX_TEXELS = 4;

const RGBA_COMPONENTS = 4;

const PALETTE_LAYER_HEIGHT = 1;

const POSE_SLOT_ATTRIBUTE = 'rigPoseSlot';

const SKIN_INDEX_ATTRIBUTE = 'skinIndex';

// skinIndex remapped to palette columns. Separate, so instantiateRig still reads blueprint joints.
const POSE_COLUMN_ATTRIBUTE = 'rigPoseColumn';

const TWO_PI = Math.PI * 2;

export interface RigHerdOptions {
  readonly capacity: number;
  readonly poseSlots: number;
  readonly poseVariants?: number;
  readonly staticPoses?: boolean;
  /** In a mixed herd, only these variants depend on slot phase alone. */
  readonly staticPoseVariants?: readonly number[];
  /**
   * Opt-in: the only blueprint joints the caller may pose (root always driven). Others are
   * frozen at bind and ride their nearest driven ancestor; posing them has no effect. Omitted: all.
   */
  readonly drivenJoints?: readonly number[];
  /**
   * Optional lazy pose callback invoked on draw (only when this herd passes frustum culling)
   * right before capturing each requested or never-captured slot.
   */
  readonly poseSlot?: (slot: number) => void;
}

export interface RigHerd {
  readonly meshes: readonly InstancedMesh[];
  /** Every blueprint joint, in blueprint order. Only `drivenJoints` affect captured poses. */
  readonly joints: readonly Bone[];
  readonly posePalette: DataArrayTexture;
  beginFrame(): void;
  poseSlotOf(phase: number, variant?: number): number;
  poseSlotPhase(slot: number): number;
  needsPose(slot: number): boolean;
  requestPose(slot: number): void;
  capturePose(slot: number): void;
  place(slot: number, x: number, y: number, z: number, yaw: number, scale: number): void;
  placeMatrix(slot: number, matrix: Matrix4, reach: number): void;
  endFrame(): void;
  dispose(): void;
}

export function createRigHerd(blueprint: RigBlueprint, options: RigHerdOptions): RigHerd {
  const { capacity, poseSlots, poseVariants = 1, staticPoses = false, poseSlot } = options;
  if (capacity <= 0) throw new Error('createRigHerd: capacity must be positive');
  if (poseSlots <= 0) throw new Error('createRigHerd: poseSlots must be positive');
  if (poseVariants <= 0) throw new Error('createRigHerd: poseVariants must be positive');
  const poseRows = poseSlots * poseVariants;

  const { joints, columns, columnOf } = drivenSkeleton(blueprint, options.drivenJoints);
  const boneCount = columns.length;
  const boneWorlds = columns.map(() => new Matrix4());
  const boneScratch = new Matrix4();
  const skinAttribute = boneCount === blueprint.jointCount ? SKIN_INDEX_ATTRIBUTE : POSE_COLUMN_ATTRIBUTE;

  // One layer per pose slot, so a captured slot uploads its own layer and nothing else.
  const paletteWidth = boneCount * MATRIX_TEXELS;
  const paletteData = new Float32Array(paletteWidth * RGBA_COMPONENTS * poseRows);
  const palette = new DataArrayTexture(paletteData, paletteWidth, PALETTE_LAYER_HEIGHT, poseRows);
  palette.format = RGBAFormat;
  palette.type = FloatType;
  palette.minFilter = NearestFilter;
  palette.magFilter = NearestFilter;
  palette.generateMipmaps = false;

  const captured = new Uint8Array(poseRows);
  const everCaptured = new Uint8Array(poseRows);
  const pendingPose = new Uint8Array(poseRows);
  let anyPendingPose = false;
  const dynamicRows = staticPoses ? [] : dynamicPoseRows(captured, poseSlots, options.staticPoseVariants);
  let capturedThisFrame = 0;

  // Captured slots the GPU has not received. Kept across frames the herd is not drawn.
  const unsent = new Uint8Array(poseRows);
  let anyUnsent = false;

  function capturePoseInternal(slot: number): void {
    let target = slot * boneCount * MATRIX_ELEMENTS;
    for (let i = 0; i < boneCount; i++) {
      const column = columns[i]!;
      const bone = column.bone;
      bone.updateMatrix();
      const world = boneWorlds[i]!;
      if (column.parent < 0) world.copy(bone.matrix);
      else if (column.restOffset === null) {
        world.multiplyMatrices(boneWorlds[column.parent]!, bone.matrix);
      } else {
        world.multiplyMatrices(boneWorlds[column.parent]!, column.restOffset).multiply(bone.matrix);
      }
      boneScratch.multiplyMatrices(world, blueprint.boneInverses[column.joint]!);
      boneScratch.toArray(paletteData, target);
      target += MATRIX_ELEMENTS;
    }
    captured[slot] = 1;
    everCaptured[slot] = 1;
    unsent[slot] = 1;
    anyUnsent = true;
    capturedThisFrame++;
  }

  // All surfaces share the palette. Three types this hook for WebGLRenderer, but passes our WebGPURenderer.
  function sendPosesOnDraw(renderer: unknown): void {
    if (anyPendingPose && poseSlot !== undefined) {
      anyPendingPose = false;
      for (let slot = 0; slot < poseRows; slot++) {
        if (pendingPose[slot] === 0) continue;
        pendingPose[slot] = 0;
        if (captured[slot] === 0) {
          poseSlot(slot);
          capturePoseInternal(slot);
        }
      }
    }
    if (!anyUnsent) return;
    // A pending native upload already owns the next write, so unsent slots join it.
    const written =
      palette.layerUpdates.size === 0 &&
      writeFloatRgbaLayers(renderer as Renderer, palette, unsent);
    if (!written) {
      for (let slot = 0; slot < poseRows; slot++) {
        if (unsent[slot] !== 0) palette.addLayerUpdate(slot);
      }
      palette.needsUpdate = true;
    }
    unsent.fill(0);
    anyUnsent = false;
  }

  const instanceMatrix = new StorageInstancedBufferAttribute(capacity, MATRIX_ELEMENTS);
  const instanceMatrices = instanceMatrix.array as Float32Array;

  const poseSlotAttribute = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  const slotValues = poseSlotAttribute.array as Float32Array;

  const bounds = new Sphere(new Vector3(0, 0, 0), 0);
  const meshes: InstancedMesh[] = [];
  const materials: NodeMaterial[] = [];
  for (const surface of blueprint.surfaces) {
    if (surface.geometry.getAttribute(POSE_SLOT_ATTRIBUTE) !== undefined) {
      throw new Error('createRigHerd: this blueprint already drives a herd');
    }
    surface.geometry.setAttribute(POSE_SLOT_ATTRIBUTE, poseSlotAttribute);
    if (skinAttribute === POSE_COLUMN_ATTRIBUTE) {
      const source = surface.geometry.getAttribute(SKIN_INDEX_ATTRIBUTE);
      const remapped = source.clone();
      for (let v = 0; v < source.count; v++) {
        for (let i = 0; i < source.itemSize; i++) {
          remapped.setComponent(v, i, columnOf[source.getComponent(v, i)]!);
        }
      }
      surface.geometry.setAttribute(POSE_COLUMN_ATTRIBUTE, remapped);
    }

    const material = toNodeMaterial(surface.material.clone());
    materials.push(material);
    const mesh = new InstancedMesh(surface.geometry, material, capacity);
    mesh.matrixAutoUpdate = false;
    mesh.instanceMatrix = instanceMatrix;
    mesh.onBeforeRender = sendPosesOnDraw;
    poseSkin(material, mesh, palette, skinAttribute);
    setInstanceCount(mesh, 0);
    mesh.boundingSphere = bounds;
    meshes.push(mesh);
  }

  let count = 0;
  let minX = 0;
  let minY = 0;
  let minZ = 0;
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  let maxScale = 0;

  function noteBounds(x: number, y: number, z: number, scale: number): void {
    if (count === 0) {
      minX = maxX = x;
      minY = maxY = y;
      minZ = maxZ = z;
    } else {
      if (x < minX) minX = x;
      else if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      else if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      else if (z > maxZ) maxZ = z;
    }
    if (scale > maxScale) maxScale = scale;
  }

  return {
    meshes,
    joints,
    posePalette: palette,

    beginFrame(): void {
      count = 0;
      maxScale = 0;
      if (capturedThisFrame > 0) {
        for (const rows of dynamicRows) rows.fill(0);
        capturedThisFrame = 0;
      }
      if (anyPendingPose) {
        pendingPose.fill(0);
        anyPendingPose = false;
      }
    },

    poseSlotOf(phase: number, variant: number = 0): number {
      const cycles = phase / TWO_PI;
      const fraction = cycles - Math.floor(cycles);
      const withinVariant = Math.floor(fraction * poseSlots);
      const slot =
        withinVariant < 0 ? 0 : withinVariant >= poseSlots ? poseSlots - 1 : withinVariant;
      const band = variant > 0 && variant < poseVariants ? Math.floor(variant) : 0;
      return band * poseSlots + slot;
    },

    poseSlotPhase(slot: number): number {
      return ((slot % poseSlots) / poseSlots) * TWO_PI;
    },

    needsPose(slot: number): boolean {
      return captured[slot] === 0;
    },

    requestPose(slot: number): void {
      if (captured[slot] === 0) {
        pendingPose[slot] = 1;
        anyPendingPose = true;
      }
    },

    capturePose: capturePoseInternal,

    place(slot: number, x: number, y: number, z: number, yaw: number, scale: number): void {
      if (count >= capacity) return;
      if (poseSlot !== undefined && everCaptured[slot] === 0) {
        pendingPose[slot] = 1;
        anyPendingPose = true;
      }
      const cos = Math.cos(yaw) * scale;
      const sin = Math.sin(yaw) * scale;
      const at = count * MATRIX_ELEMENTS;
      instanceMatrices[at] = cos;
      instanceMatrices[at + 1] = 0;
      instanceMatrices[at + 2] = -sin;
      instanceMatrices[at + 3] = 0;
      instanceMatrices[at + 4] = 0;
      instanceMatrices[at + 5] = scale;
      instanceMatrices[at + 6] = 0;
      instanceMatrices[at + 7] = 0;
      instanceMatrices[at + 8] = sin;
      instanceMatrices[at + 9] = 0;
      instanceMatrices[at + 10] = cos;
      instanceMatrices[at + 11] = 0;
      instanceMatrices[at + 12] = x;
      instanceMatrices[at + 13] = y;
      instanceMatrices[at + 14] = z;
      instanceMatrices[at + 15] = 1;
      slotValues[count] = slot;
      noteBounds(x, y, z, scale);
      count++;
    },

    placeMatrix(slot: number, matrix: Matrix4, reach: number): void {
      if (count >= capacity) return;
      if (poseSlot !== undefined && everCaptured[slot] === 0) {
        pendingPose[slot] = 1;
        anyPendingPose = true;
      }
      const at = count * MATRIX_ELEMENTS;
      instanceMatrices.set(matrix.elements, at);
      slotValues[count] = slot;
      noteBounds(matrix.elements[12]!, matrix.elements[13]!, matrix.elements[14]!, reach);
      count++;
    },

    endFrame(): void {
      const halfX = (maxX - minX) / 2;
      const halfY = (maxY - minY) / 2;
      const halfZ = (maxZ - minZ) / 2;
      bounds.center.set(minX + halfX, minY + halfY, minZ + halfZ);
      bounds.radius =
        count === 0
          ? 0
          : Math.sqrt(halfX * halfX + halfY * halfY + halfZ * halfZ) +
            blueprint.bounds.radius * maxScale;

      for (const mesh of meshes) setInstanceCount(mesh, count);
      if (count === 0) return;
      instanceMatrix.clearUpdateRanges();
      instanceMatrix.addUpdateRange(0, count * MATRIX_ELEMENTS);
      instanceMatrix.needsUpdate = true;
      poseSlotAttribute.clearUpdateRanges();
      poseSlotAttribute.addUpdateRange(0, count);
      poseSlotAttribute.needsUpdate = true;
    },

    dispose(): void {
      palette.dispose();
      for (const material of materials) material.dispose();
      for (const mesh of meshes) mesh.dispose();
    },
  };
}

// Precompute contiguous views into the capture flags. Fully animated herds still clear once.
function dynamicPoseRows(captured: Uint8Array, poseSlots: number, fixed: readonly number[] = []): Uint8Array[] {
  if (fixed.length === 0) return [captured];
  const poseVariants = captured.length / poseSlots;
  const ranges: Uint8Array[] = [];
  let start = 0;
  for (const variant of [...fixed].sort((a, b) => a - b)) {
    if (!Number.isInteger(variant) || variant < 0 || variant >= poseVariants) {
      throw new Error(`createRigHerd: static variant ${variant} is not one of ${poseVariants} variants`);
    }
    const end = variant * poseSlots;
    if (start < end) ranges.push(captured.subarray(start, end));
    start = end + poseSlots;
  }
  if (start < captured.length) ranges.push(captured.subarray(start));
  return ranges;
}

interface PoseColumn {
  readonly joint: number;
  readonly bone: Bone;
  readonly parent: number;
  /** Bind-pose product of static joints between the parent column and this joint; null when adjacent. */
  readonly restOffset: Matrix4 | null;
}

// A static joint's skin matrix, world·inverseBind, equals its nearest driven ancestor's: the
// static chain between them cancels. So it shares that ancestor's palette column.
function drivenSkeleton(blueprint: RigBlueprint, declared: readonly number[] | undefined) {
  const jointCount = blueprint.jointCount;
  const driven = new Set<number>(declared ?? blueprint.bones.keys());
  for (const joint of driven) {
    if (!Number.isInteger(joint) || joint < 0 || joint >= jointCount) {
      throw new Error(`createRigHerd: driven joint ${joint} is not in the blueprint`);
    }
  }

  const joints: Bone[] = [];
  const columns: PoseColumn[] = [];
  const columnOf = new Int32Array(jointCount);
  const staticChain: (Matrix4 | null)[] = new Array<Matrix4 | null>(jointCount).fill(null);

  // Bones are stored parent-first, so a parent's column and chain are known before its children.
  blueprint.bones.forEach((descriptor, joint) => {
    const parent = descriptor.parent;
    const bone = new Bone();
    bone.position.copy(descriptor.position);
    const { x, y, z, w } = descriptor.quaternion;
    bone.quaternion.set(x, y, z, w);
    bone.scale.copy(descriptor.scale);
    joints.push(bone);
    if (parent >= 0 && !driven.has(joint)) {
      columnOf[joint] = columnOf[parent]!;
      bone.updateMatrix();
      const above = staticChain[parent];
      staticChain[joint] = above === null ? bone.matrix.clone() : above.clone().multiply(bone.matrix);
      return;
    }
    columnOf[joint] = columns.length;
    columns.push({
      joint,
      bone,
      parent: parent < 0 ? -1 : columnOf[parent]!,
      restOffset: parent < 0 ? null : staticChain[parent] ?? null,
    });
  });

  return { joints, columns, columnOf };
}

// One bone matrix, from the layer this instance names and the bone named by one
// component of skinIndex. Four RGBA texels, column-major.
function poseBone(palette: DataArrayTexture, bone: Node<'float'>, layer: Node<'int'>) {
  const column = int(bone).mul(MATRIX_TEXELS);
  const texel = (offset: number) =>
    textureLoad(palette, ivec2(column.add(offset), 0)).depth(layer);
  return mat4(texel(0), texel(1), texel(2), texel(3));
}

// Swimmers can reweight vertices after baking. Inspect the final binding once before constructing the shader.
function hasOneInfluence(mesh: InstancedMesh): boolean {
  const weights = mesh.geometry.getAttribute('skinWeight');
  for (let i = 0; i < weights.count; i++) {
    if (weights.getX(i) !== 1 || weights.getY(i) !== 0 || weights.getZ(i) !== 0 || weights.getW(i) !== 0) return false;
  }
  return true;
}

// Decide at shader construction. Rigid pieces bind entirely to index.x and need one palette matrix.
function poseMatrix(palette: DataArrayTexture, skinAttribute: string, rigid: boolean) {
  const layer = int(attribute<'float'>(POSE_SLOT_ATTRIBUTE, 'float'));
  const index = attribute<'vec4'>(skinAttribute, 'vec4');
  if (rigid) return poseBone(palette, index.x, layer);
  const weight = attribute<'vec4'>('skinWeight', 'vec4');
  return poseBone(palette, index.x, layer)
    .mul(weight.x)
    .add(poseBone(palette, index.y, layer).mul(weight.y))
    .add(poseBone(palette, index.z, layer).mul(weight.z))
    .add(poseBone(palette, index.w, layer).mul(weight.w));
}

// three has already placed positionLocal by the instance matrix when the slot runs, so the
// pose is applied to the raw vertex and the instance transform re-applied outside it.
function poseSkin(
  material: NodeMaterial,
  mesh: InstancedMesh,
  palette: DataArrayTexture,
  skinAttribute: string,
): void {
  const rigid = hasOneInfluence(mesh);
  compose(material, 'position', () =>
    Fn(() => {
      const pose = poseMatrix(palette, skinAttribute, rigid);
      const instance = instanceMatrixNode(mesh);
      const normal = attribute<'vec3'>('normal', 'vec3');
      normalLocal.assign(instance.mul(pose.mul(vec4(normal, 0))).xyz);
      return instance.mul(pose.mul(vec4(attribute<'vec3'>('position', 'vec3'), 1))).xyz;
    })(),
  );
}
