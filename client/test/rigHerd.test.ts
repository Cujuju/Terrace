import { describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  BufferAttribute,
  DataArrayTexture,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Vector3,
  type Material,
} from 'three';
import { bakeRig, type RigBlueprint } from '../src/render/rigSkin.ts';
import { createRigHerd } from '../src/render/rigHerd.ts';

const MATRIX_ELEMENTS = 16;

// RGBA float32 palette texels.
const RGBA_BYTES_PER_TEXEL = 16;

const PLACEMENT_EPSILON = 1e-6;

function bakeTestRig(splitSurfaces = false): RigBlueprint {
  const root = new Group();
  const body = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshLambertMaterial({ color: 0x88aa66 }));
  root.add(body);

  const joint = new Group();
  joint.position.set(0, 0.4, 0);
  root.add(joint);
  const limb = new Mesh(
    new BoxGeometry(0.1, 0.4, 0.1),
    new MeshLambertMaterial({ color: 0x6d5334, flatShading: splitSurfaces }),
  );
  limb.position.set(0, 0.2, 0);
  joint.add(limb);

  return bakeRig(root);
}

function instanceMatrixAt(
  herd: ReturnType<typeof createRigHerd>,
  index: number,
): number[] {
  const array = herd.meshes[0]!.instanceMatrix.array as Float32Array;
  return Array.from(array.subarray(index * MATRIX_ELEMENTS, (index + 1) * MATRIX_ELEMENTS));
}

function paletteOf(herd: ReturnType<typeof createRigHerd>): DataArrayTexture {
  const palette = herd.posePalette;
  if (!(palette instanceof DataArrayTexture)) throw new Error('the herd exposed no pose palette');
  return palette;
}

// Calls each surface's draw hook the way three's renderObject does.
function drawHerd(herd: ReturnType<typeof createRigHerd>, renderer: unknown): void {
  for (const mesh of herd.meshes) (mesh.onBeforeRender as (renderer: unknown) => void)(renderer);
}

const WEBGL_RENDERER = { backend: {} };

describe('placeMatrix', () => {
  it('carries a transform place() has no arguments for', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 4, poseSlots: 8 });
    herd.beginFrame();
    herd.capturePose(0);

    const tilted = new Matrix4().makeRotationFromEuler(new Euler(0.21, -0.6, 0.13, 'XYZ'));
    tilted.setPosition(3, -1.5, 7);
    herd.placeMatrix(0, tilted, 1);
    herd.endFrame();

    expect(herd.meshes[0]!.count).toBe(1);
    instanceMatrixAt(herd, 0).forEach((value, index) => {
      expect(value).toBeCloseTo(tilted.elements[index]!, 5);
    });

    herd.dispose();
  });

  it('copies the matrix, so the caller may reuse its scratch', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 4, poseSlots: 8 });
    herd.beginFrame();
    herd.capturePose(0);

    const scratch = new Matrix4().setPosition(1, 0, 0);
    herd.placeMatrix(0, scratch, 1);
    scratch.setPosition(9, 9, 9);
    herd.placeMatrix(0, scratch, 1);
    herd.endFrame();

    expect(instanceMatrixAt(herd, 0)[12]).toBeCloseTo(1, 5);
    expect(instanceMatrixAt(herd, 1)[12]).toBeCloseTo(9, 5);

    herd.dispose();
  });

  it('agrees with place() on a placement they can both express', () => {
    const yaw = 0.9;
    const scale = 1.7;
    const at = new Vector3(2, 3, -4);

    const byArguments = createRigHerd(bakeTestRig(), { capacity: 2, poseSlots: 8 });
    byArguments.beginFrame();
    byArguments.capturePose(0);
    byArguments.place(0, at.x, at.y, at.z, yaw, scale);
    byArguments.endFrame();

    const byMatrix = createRigHerd(bakeTestRig(), { capacity: 2, poseSlots: 8 });
    byMatrix.beginFrame();
    byMatrix.capturePose(0);
    const composed = new Matrix4()
      .makeRotationFromEuler(new Euler(0, yaw, 0, 'XYZ'))
      .scale(new Vector3(scale, scale, scale))
      .setPosition(at.x, at.y, at.z);
    byMatrix.placeMatrix(0, composed, scale);
    byMatrix.endFrame();

    instanceMatrixAt(byArguments, 0).forEach((value, index) => {
      expect(Math.abs(value - instanceMatrixAt(byMatrix, 0)[index]!)).toBeLessThan(
        PLACEMENT_EPSILON,
      );
    });

    byArguments.dispose();
    byMatrix.dispose();
  });

  it('feeds ONE frustum bound with the individuals place() placed', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 4, poseSlots: 8 });
    herd.beginFrame();
    herd.capturePose(0);
    herd.place(0, -10, 0, 0, 0, 1);
    herd.placeMatrix(0, new Matrix4().setPosition(10, 0, 0), 1);
    herd.endFrame();

    expect(herd.meshes[0]!.boundingSphere!.center.x).toBeCloseTo(0, 5);
    expect(herd.meshes[0]!.boundingSphere!.radius).toBeGreaterThanOrEqual(10);

    herd.dispose();
  });

  it('grows that bound by the reach it is given', () => {
    const radiusAtReach = (reach: number): number => {
      const herd = createRigHerd(bakeTestRig(), { capacity: 2, poseSlots: 8 });
      herd.beginFrame();
      herd.capturePose(0);
      herd.placeMatrix(0, new Matrix4(), reach);
      herd.endFrame();
      const radius = herd.meshes[0]!.boundingSphere!.radius;
      herd.dispose();
      return radius;
    };

    expect(radiusAtReach(3)).toBeGreaterThan(radiusAtReach(1));
  });

  it('drops an individual past capacity rather than overrunning the buffer', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 1, poseSlots: 8 });
    herd.beginFrame();
    herd.capturePose(0);
    herd.placeMatrix(0, new Matrix4().setPosition(1, 0, 0), 1);
    expect(() => herd.placeMatrix(0, new Matrix4().setPosition(2, 0, 0), 1)).not.toThrow();
    herd.endFrame();

    expect(herd.meshes[0]!.count).toBe(1);
    expect(instanceMatrixAt(herd, 0)[12]).toBeCloseTo(1, 5);

    herd.dispose();
  });
});

describe('staticPoses', () => {
  it('keeps a captured row across frames when the caller declares it static', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 2, poseSlots: 8, staticPoses: true });
    herd.beginFrame();
    expect(herd.needsPose(3)).toBe(true);
    herd.capturePose(3);
    herd.endFrame();

    herd.beginFrame();
    expect(herd.needsPose(3)).toBe(false);
    expect(herd.needsPose(4)).toBe(true);

    herd.dispose();
  });

  it('keeps only captured slots of a static variant across an idle frame', () => {
    const herd = createRigHerd(bakeTestRig(), {
      capacity: 2, poseSlots: 8, poseVariants: 3, staticPoseVariants: [1],
    });
    const rows = [herd.poseSlotOf(1, 0), herd.poseSlotOf(1, 1), herd.poseSlotOf(1, 2)];
    herd.beginFrame();
    expect(rows.map(herd.needsPose)).toEqual([true, true, true]);
    for (const row of rows) herd.capturePose(row);
    herd.endFrame();
    const uploaded = herd.posePalette.version;
    herd.beginFrame();
    expect(rows.map(herd.needsPose)).toEqual([true, false, true]);
    expect(herd.needsPose(herd.poseSlotOf(Math.PI, 1))).toBe(true);
    herd.placeMatrix(rows[1]!, new Matrix4(), 1);
    herd.endFrame();
    expect(herd.posePalette.version).toBe(uploaded);
    herd.beginFrame();
    expect(rows.map(herd.needsPose)).toEqual([true, false, true]);

    herd.dispose();
  });

  it('rejects a static variant the herd would alias onto variant 0', () => {
    const options = { capacity: 2, poseSlots: 8, poseVariants: 2 };
    expect(() => createRigHerd(bakeTestRig(), { ...options, staticPoseVariants: [2] })).toThrow(/static variant/);
    expect(() => createRigHerd(bakeTestRig(), { ...options, staticPoseVariants: [0.5] })).toThrow(/static variant/);
  });

  it('re-asks for every row each frame by default', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 2, poseSlots: 8 });
    herd.beginFrame();
    herd.capturePose(3);
    herd.endFrame();

    herd.beginFrame();
    expect(herd.needsPose(3)).toBe(true);

    herd.dispose();
  });

  it('uploads the palette only on a frame that actually captured a row', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 2, poseSlots: 8, staticPoses: true });
    const palette = paletteOf(herd);

    const uploadedAfterFrame = (capture: number | null): number => {
      herd.beginFrame();
      if (capture !== null && herd.needsPose(capture)) herd.capturePose(capture);
      herd.placeMatrix(0, new Matrix4(), 1);
      herd.endFrame();
      drawHerd(herd, WEBGL_RENDERER);
      return palette.version;
    };

    const first = uploadedAfterFrame(0);
    expect(first).toBeGreaterThan(0);
    expect(uploadedAfterFrame(1)).toBeGreaterThan(first);

    const settled = palette.version;
    expect(uploadedAfterFrame(null)).toBe(settled);
    expect(uploadedAfterFrame(null)).toBe(settled);
    expect(uploadedAfterFrame(0)).toBe(settled);

    herd.dispose();
  });
});

const MATRIX_TEXELS = 4;

const SKIN_INFLUENCES = 4;

// Distinct, non-uniform so a mis-mapped column changes the blend.
const INFLUENCE_WEIGHTS = [0.1, 0.2, 0.3, 0.4] as const;

// Float32 palette texels; positions of a sub-metre rig agree far tighter than this.
const SKIN_EPSILON = 1e-5;

const POSE_FRAMES = 4;

// root → mid (static, transformed) → hand (driven) → { tip (static), body mesh (static) }.
function bakeChainRig() {
  const root = new Group();
  const mid = new Group();
  mid.position.set(0, 0.5, 0);
  mid.rotation.set(0, 0, 0.4);
  mid.scale.set(1.2, 0.8, 1);
  root.add(mid);
  const hand = new Group();
  hand.position.set(0.3, 0.2, 0);
  hand.rotation.set(0.3, 0, 0);
  mid.add(hand);
  const tip = new Group();
  tip.position.set(0, 0.25, 0.1);
  tip.rotation.set(0, 0.5, 0);
  hand.add(tip);
  const body = new Mesh(new BoxGeometry(0.2, 0.3, 0.2), new MeshLambertMaterial());
  body.position.set(0, 0.1, 0);
  hand.add(body);

  const blueprint = bakeRig(root);
  const ids = {
    root: blueprint.jointIndex(root),
    mid: blueprint.jointIndex(mid),
    hand: blueprint.jointIndex(hand),
    tip: blueprint.jointIndex(tip),
    body: blueprint.jointIndex(body),
  };

  // Every vertex blends four of the five joints, rotating through them.
  const pool = [ids.root, ids.mid, ids.hand, ids.tip, ids.body];
  const geometry = blueprint.surfaces[0]!.geometry;
  const count = geometry.getAttribute('position').count;
  const indices = new Uint16Array(count * SKIN_INFLUENCES);
  const weights = new Float32Array(count * SKIN_INFLUENCES);
  for (let v = 0; v < count; v++) {
    for (let i = 0; i < SKIN_INFLUENCES; i++) {
      indices[v * SKIN_INFLUENCES + i] = pool[(v + i) % pool.length]!;
      weights[v * SKIN_INFLUENCES + i] = INFLUENCE_WEIGHTS[i]!;
    }
  }
  geometry.setAttribute('skinIndex', new BufferAttribute(indices, SKIN_INFLUENCES));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, SKIN_INFLUENCES));
  return { blueprint, ids };
}

// Only joints a compact herd drives are posed, so both herds see the same skeleton.
function poseFrame(
  herd: ReturnType<typeof createRigHerd>,
  ids: { root: number; hand: number },
  k: number,
): void {
  const root = herd.joints[ids.root]!;
  root.position.set(0.1 * k, 0, -0.05 * k);
  root.rotation.set(0, 0.3 * k, 0);
  const hand = herd.joints[ids.hand]!;
  hand.position.set(0.3, 0.2 + 0.05 * k, 0);
  hand.rotation.set(0.4 * k - 0.5, 0.2, -0.3 * k);
}

// CPU mirror of poseMatrix: weighted palette columns named by indexAttribute.
function skinnedPositions(
  herd: ReturnType<typeof createRigHerd>,
  blueprint: RigBlueprint,
  indexAttribute: string,
  slot: number,
): number[] {
  const { data, width } = paletteOf(herd).image as { data: Float32Array; width: number };
  const rowStart = slot * (width / MATRIX_TEXELS) * MATRIX_ELEMENTS;
  const geometry = blueprint.surfaces[0]!.geometry;
  const positions = geometry.getAttribute('position');
  const index = geometry.getAttribute(indexAttribute);
  const weight = geometry.getAttribute('skinWeight');
  const blended = new Matrix4();
  const vertex = new Vector3();
  const out: number[] = [];
  for (let v = 0; v < positions.count; v++) {
    blended.elements.fill(0);
    for (let i = 0; i < SKIN_INFLUENCES; i++) {
      const at = rowStart + index.getComponent(v, i) * MATRIX_ELEMENTS;
      const w = weight.getComponent(v, i);
      for (let e = 0; e < MATRIX_ELEMENTS; e++) blended.elements[e]! += data[at + e]! * w;
    }
    vertex.fromBufferAttribute(positions, v).applyMatrix4(blended);
    out.push(vertex.x, vertex.y, vertex.z);
  }
  return out;
}

describe('drivenJoints', () => {
  it('skins every animated pose exactly as the full palette does', () => {
    const fullRig = bakeChainRig();
    const compactRig = bakeChainRig();
    const full = createRigHerd(fullRig.blueprint, { capacity: 1, poseSlots: POSE_FRAMES });
    const compact = createRigHerd(compactRig.blueprint, {
      capacity: 1,
      poseSlots: POSE_FRAMES,
      drivenJoints: [compactRig.ids.hand],
    });

    full.beginFrame();
    compact.beginFrame();
    for (let k = 0; k < POSE_FRAMES; k++) {
      poseFrame(full, fullRig.ids, k);
      poseFrame(compact, compactRig.ids, k);
      full.capturePose(k);
      compact.capturePose(k);
    }

    for (let k = 0; k < POSE_FRAMES; k++) {
      const expected = skinnedPositions(full, fullRig.blueprint, 'skinIndex', k);
      const actual = skinnedPositions(compact, compactRig.blueprint, 'rigPoseColumn', k);
      actual.forEach((value, i) => {
        expect(Math.abs(value - expected[i]!)).toBeLessThan(SKIN_EPSILON);
      });
    }

    full.dispose();
    compact.dispose();
  });

  it('sizes the palette to driven columns and remaps without touching blueprint indices', () => {
    const { blueprint, ids } = bakeChainRig();
    const geometry = blueprint.surfaces[0]!.geometry;
    const blueprintIndices = Array.from(geometry.getAttribute('skinIndex').array);

    const herd = createRigHerd(blueprint, { capacity: 1, poseSlots: 1, drivenJoints: [ids.hand] });

    const drivenColumns = 2;
    expect(paletteOf(herd).image.width).toBe(drivenColumns * MATRIX_TEXELS);
    expect(herd.joints).toHaveLength(blueprint.jointCount);
    expect(Array.from(geometry.getAttribute('skinIndex').array)).toEqual(blueprintIndices);

    const columnOf = new Map([
      [ids.root, 0],
      [ids.mid, 0],
      [ids.hand, 1],
      [ids.tip, 1],
      [ids.body, 1],
    ]);
    const remapped = geometry.getAttribute('rigPoseColumn');
    const expectedColumns = blueprintIndices.map((joint) => columnOf.get(joint));
    expect(Array.from(remapped.array)).toEqual(expectedColumns);

    herd.dispose();
  });

  it('keeps the full palette and blueprint skinIndex when every joint is driven', () => {
    const { blueprint } = bakeChainRig();
    const herd = createRigHerd(blueprint, { capacity: 1, poseSlots: 1 });

    expect(paletteOf(herd).image.width).toBe(blueprint.jointCount * MATRIX_TEXELS);
    expect(blueprint.surfaces[0]!.geometry.getAttribute('rigPoseColumn')).toBeUndefined();

    herd.dispose();
  });
});

interface LayerWrite {
  readonly layer: number;
  readonly layers: number;
  readonly offset: number;
  readonly bytesPerRow: number;
  readonly rowsPerImage: number;
}

// A WebGPU renderer whose palette texture three has, or has not yet, created.
function webGpuRenderer(palette: DataArrayTexture, state: { initialized: boolean }) {
  const writes: LayerWrite[] = [];
  const gpuTexture = {
    format: 'rgba32float',
    width: palette.image.width,
    height: palette.image.height,
    depthOrArrayLayers: palette.image.depth,
  };
  const queue = {
    writeTexture(
      destination: { origin: { z: number } },
      data: unknown,
      layout: { offset: number; bytesPerRow: number; rowsPerImage: number },
      size: { depthOrArrayLayers: number },
    ): void {
      expect(data).toBe(palette.image.data!.buffer);
      writes.push({
        layer: destination.origin.z,
        layers: size.depthOrArrayLayers,
        offset: layout.offset,
        bytesPerRow: layout.bytesPerRow,
        rowsPerImage: layout.rowsPerImage,
      });
    },
  };
  const backend = {
    isWebGPUBackend: true,
    device: { queue },
    get: () => ({ texture: gpuTexture, initialized: state.initialized }),
  };
  return { renderer: { backend }, writes };
}

describe('pose palette upload', () => {
  const POSE_SLOTS = 8;

  function captureFrame(herd: ReturnType<typeof createRigHerd>, slots: readonly number[]): void {
    herd.beginFrame();
    for (const slot of slots) herd.capturePose(slot);
    herd.placeMatrix(0, new Matrix4(), 1);
    herd.endFrame();
  }

  it('writes each run of adjacent captured layers once, on draw, across every surface', () => {
    const herd = createRigHerd(bakeTestRig(true), { capacity: 1, poseSlots: POSE_SLOTS });
    expect(herd.meshes).toHaveLength(2);
    const palette = paletteOf(herd);
    const { renderer, writes } = webGpuRenderer(palette, { initialized: true });
    const layerBytes = palette.image.width * RGBA_BYTES_PER_TEXEL;

    captureFrame(herd, [5, 1, 3, 2]);
    expect(writes).toEqual([]);
    drawHerd(herd, renderer);
    drawHerd(herd, renderer);

    expect(writes).toEqual([
      { layer: 1, layers: 3, offset: layerBytes, bytesPerRow: layerBytes, rowsPerImage: 1 },
      { layer: 5, layers: 1, offset: 5 * layerBytes, bytesPerRow: layerBytes, rowsPerImage: 1 },
    ]);
    expect(palette.version).toBe(0);
    expect(palette.layerUpdates.size).toBe(0);
    herd.dispose();
  });

  it('keeps captured slots across frames the herd is not drawn', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 1, poseSlots: POSE_SLOTS });
    const palette = paletteOf(herd);
    const { renderer, writes } = webGpuRenderer(palette, { initialized: true });

    captureFrame(herd, [4]);
    captureFrame(herd, [6]);
    captureFrame(herd, [5]);
    drawHerd(herd, renderer);

    expect(writes.map(({ layer, layers }) => [layer, layers])).toEqual([[4, 3]]);
    herd.dispose();
  });

  it('hands slots to three until it has created the texture, then writes directly', () => {
    const herd = createRigHerd(bakeTestRig(), { capacity: 1, poseSlots: POSE_SLOTS });
    const palette = paletteOf(herd);
    const state = { initialized: false };
    const { renderer, writes } = webGpuRenderer(palette, state);

    captureFrame(herd, [0, 2]);
    drawHerd(herd, renderer);
    expect(writes).toEqual([]);
    expect(palette.version).toBe(1);
    expect(palette.layerUpdates).toEqual(new Set([0, 2]));

    // A later slot joins the pending native upload.
    state.initialized = true;
    captureFrame(herd, [3]);
    drawHerd(herd, renderer);
    expect(writes).toEqual([]);
    expect(palette.layerUpdates).toEqual(new Set([0, 2, 3]));

    palette.clearLayerUpdates();
    captureFrame(herd, [7]);
    drawHerd(herd, renderer);
    expect(writes.map(({ layer, layers }) => [layer, layers])).toEqual([[7, 1]]);
    expect(palette.version).toBe(2);
    herd.dispose();
  });
});

describe('lazy poseSlot', () => {
  it('defers poseSlot until draw and skips posing frames that never draw', () => {
    const posed: number[] = [];
    const herd = createRigHerd(bakeTestRig(), {
      capacity: 2,
      poseSlots: 8,
      poseSlot: (slot) => {
        posed.push(slot);
      },
    });
    const palette = paletteOf(herd);
    const { renderer, writes } = webGpuRenderer(palette, { initialized: true });

    // Undrawn frame: neither poseSlot nor GPU upload runs.
    herd.beginFrame();
    herd.requestPose(2);
    herd.place(2, 0, 0, 0, 0, 1);
    herd.endFrame();
    expect(posed).toEqual([]);
    expect(writes).toEqual([]);

    // Next frame draws slot 3 only; stale slot 2 request from the undrawn frame is cleared.
    herd.beginFrame();
    herd.requestPose(3);
    herd.place(3, 0, 0, 0, 0, 1);
    herd.endFrame();
    expect(posed).toEqual([]);
    drawHerd(herd, renderer);
    expect(posed).toEqual([3]);
    expect(writes.map(({ layer, layers }) => [layer, layers])).toEqual([[3, 1]]);

    herd.dispose();
  });

  it('captures a never-captured slot once on draw when placed without requestPose (holdPose)', () => {
    const posed: number[] = [];
    const herd = createRigHerd(bakeTestRig(), {
      capacity: 2,
      poseSlots: 8,
      poseSlot: (slot) => {
        posed.push(slot);
      },
    });
    const palette = paletteOf(herd);
    const { renderer, writes } = webGpuRenderer(palette, { initialized: true });

    herd.beginFrame();
    herd.place(4, 1, 2, 3, 0, 1);
    herd.endFrame();
    drawHerd(herd, renderer);
    expect(posed).toEqual([4]);
    expect(writes).toHaveLength(1);

    // Subsequent holdPose frame reuses the previously captured slot without re-posing.
    herd.beginFrame();
    herd.place(4, 1, 2, 3, 0, 1);
    herd.endFrame();
    drawHerd(herd, renderer);
    expect(posed).toEqual([4]);
    expect(writes).toHaveLength(1);

    herd.dispose();
  });
});
