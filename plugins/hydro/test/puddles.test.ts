import { DataTexture, InstancedMesh, Texture } from 'three';
import { expect, it, vi } from 'vitest';
import { createPuddles, PUDDLE_MASK_CELLS, type PuddleInstance } from '../client/puddles.ts';

const ON_STEP_TEXEL = 255;

function patch(wetness: number, onStepSamples: readonly number[]): PuddleInstance {
  const onStep = new Uint8Array(PUDDLE_MASK_CELLS);
  for (const sample of onStepSamples) onStep[sample] = 1;
  return { x: 0, z: 0, drawnY: 0, wetness, onStep };
}

it('uploads puddle masks only when active texture bytes change or first draw needs them', () => {
  const puddles = createPuddles();
  const needsUpdate = vi.spyOn(Texture.prototype, 'needsUpdate', 'set');
  try {
    const mesh = puddles.root.children[0];
    if (!(mesh instanceof InstancedMesh)) throw new Error('Expected a puddle mesh');
    const wetness = mesh.geometry.getAttribute('aWetness');

    puddles.apply([patch(1, [])]);
    const [texture] = needsUpdate.mock.contexts;
    if (!(texture instanceof DataTexture)) throw new Error('Expected a puddle mask texture');
    expect(texture.version).toBe(1);

    const bytes = texture.image.data;
    const slot = (index: number) => bytes.subarray(index * PUDDLE_MASK_CELLS, (index + 1) * PUDDLE_MASK_CELLS);
    expect(slot(0)).toEqual(new Uint8Array(PUDDLE_MASK_CELLS));

    puddles.apply([patch(1, [0]), patch(1, [1])]);
    const steadyVersion = texture.version;
    puddles.update(1);
    puddles.apply([patch(0.5, [0]), patch(0.75, [1])]);
    expect(wetness.getX(0)).toBe(0.5);
    expect(wetness.getX(1)).toBe(0.75);
    expect(texture.version, 'byte-identical masks should leave the texture version stable').toBe(steadyVersion);

    puddles.apply([patch(0.5, [2]), patch(0.75, [1])]);
    expect(texture.version).toBe(steadyVersion + 1);
    const editedSlot = new Uint8Array(PUDDLE_MASK_CELLS);
    editedSlot[2] = ON_STEP_TEXEL;
    const retainedSlot = new Uint8Array(PUDDLE_MASK_CELLS);
    retainedSlot[1] = ON_STEP_TEXEL;
    expect(slot(0)).toEqual(editedSlot);
    expect(slot(1)).toEqual(retainedSlot);

    puddles.apply([patch(0.75, [1])]);
    expect(mesh.count).toBe(1);
    expect(texture.version).toBe(steadyVersion + 2);
    expect(slot(0)).toEqual(retainedSlot);
    expect(slot(1)).toEqual(retainedSlot);

    puddles.apply([patch(0.5, [1])]);
    expect(texture.version).toBe(steadyVersion + 2);
    puddles.apply([]);
    expect(mesh.count).toBe(0);
    expect(texture.version).toBe(steadyVersion + 2);
  } finally {
    needsUpdate.mockRestore();
    puddles.dispose();
  }
});
