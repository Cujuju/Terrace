import { describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';

const fromEquirectangular = vi.fn(() => ({ texture: { id: 'env-tex' }, dispose: vi.fn() }));
const compileEquirectangularShader = vi.fn();
const pmremDispose = vi.fn();

vi.mock('three/webgpu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three/webgpu')>();
  class FakePMREMGenerator {
    compileEquirectangularShader = compileEquirectangularShader;
    fromEquirectangular = fromEquirectangular;
    dispose = pmremDispose;
  }
  return { ...actual, PMREMGenerator: FakePMREMGenerator };
});

import type { Renderer } from 'three/webgpu';
import {
  createSkyEnvironment,
  SKY_ENVIRONMENT_REFRESH_MS,
} from '../src/render/skyEnvironment.ts';
import type { SkyRigState } from '../src/plugins/types.ts';

function sky(sunIntensity: number): SkyRigState {
  return {
    sunDirection: new Vector3(0.4, 0.8, 0.4),
    sunColor: 0xffffff,
    sunIntensity,
    hemisphereSkyColor: 0x87ceeb,
    hemisphereGroundColor: 0x334422,
    hemisphereIntensity: 0.6,
    ambientColor: 0xffffff,
    ambientIntensity: 0.2,
    backgroundColor: 0x87ceeb,
  };
}

describe('SkyEnvironment active predicate', () => {
  it('skips PMREM refreshes while inactive, catches up on activation, then throttles', () => {
    fromEquirectangular.mockClear();
    const renderer = { toneMapping: 0, toneMappingExposure: 1 } as unknown as Renderer;
    const env = createSkyEnvironment(renderer, sky(1), 0);
    expect(fromEquirectangular).toHaveBeenCalledTimes(1);

    let active = false;
    env.setActivePredicate(() => active);

    env.retint(sky(2));
    env.flush(SKY_ENVIRONMENT_REFRESH_MS * 2);
    expect(fromEquirectangular).toHaveBeenCalledTimes(1);

    // Becoming active catches up immediately without waiting another refresh interval.
    active = true;
    env.flush(SKY_ENVIRONMENT_REFRESH_MS * 2 + 10);
    expect(fromEquirectangular).toHaveBeenCalledTimes(2);

    // While active, subsequent updates stay throttled by SKY_ENVIRONMENT_REFRESH_MS.
    env.retint(sky(3));
    env.flush(SKY_ENVIRONMENT_REFRESH_MS * 2 + 100);
    expect(fromEquirectangular).toHaveBeenCalledTimes(2);

    env.flush(SKY_ENVIRONMENT_REFRESH_MS * 3 + 10);
    expect(fromEquirectangular).toHaveBeenCalledTimes(3);
    env.dispose();
  });
});
