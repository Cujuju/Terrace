import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioContext as ThreeAudioContext } from 'three';
import { BoundedAudioListener, MAX_AUDIO_RAMP_SECONDS } from '../src/audio/audioGraph.ts';

interface ParamSpy {
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}

function makeParam(): ParamSpy {
  return {
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  };
}

function makeFakeAudioContext(initialState: AudioContextState = 'suspended') {
  const params = {
    positionX: makeParam(),
    positionY: makeParam(),
    positionZ: makeParam(),
    forwardX: makeParam(),
    forwardY: makeParam(),
    forwardZ: makeParam(),
    upX: makeParam(),
    upY: makeParam(),
    upZ: makeParam(),
  };
  const fake = {
    state: initialState,
    currentTime: 0,
    destination: {},
    listener: params,
    createGain: () => ({
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }),
  };
  ThreeAudioContext.setContext(fake as unknown as AudioContext);
  return { fake, params };
}

describe('BoundedAudioListener', () => {
  afterEach(() => {
    ThreeAudioContext.setContext(null as unknown as AudioContext);
  });

  it('skips AudioParam scheduling while suspended and snaps cleanly on resume', () => {
    const { fake, params } = makeFakeAudioContext('suspended');
    const listener = new BoundedAudioListener();
    listener.position.set(1, 2, 3);

    for (let i = 0; i < 10; i++) listener.updateMatrixWorld(true);
    expect(params.positionX.setValueAtTime).not.toHaveBeenCalled();
    expect(params.positionX.linearRampToValueAtTime).not.toHaveBeenCalled();

    fake.state = 'running';
    fake.currentTime = 1.5;
    listener.updateMatrixWorld(true);
    expect(params.positionX.setValueAtTime).toHaveBeenCalledTimes(1);
    expect(params.positionX.setValueAtTime).toHaveBeenCalledWith(1, 1.5);
    expect(params.positionX.linearRampToValueAtTime).not.toHaveBeenCalled();
  });

  it('skips redundant writes when stationary, clamps ramp delta on move, and cancels same-quantum overlap', () => {
    const { fake, params } = makeFakeAudioContext('running');
    const listener = new BoundedAudioListener();
    fake.currentTime = 2.0;
    listener.position.set(4, 5, 6);
    listener.updateMatrixWorld(true);
    expect(params.positionX.setValueAtTime).toHaveBeenCalledTimes(1);

    // Stationary frames do no Web Audio work.
    fake.currentTime = 2.1;
    listener.updateMatrixWorld(true);
    listener.updateMatrixWorld(true);
    expect(params.positionX.setValueAtTime).toHaveBeenCalledTimes(1);
    expect(params.positionX.linearRampToValueAtTime).not.toHaveBeenCalled();

    // Moving after a large wall-clock gap clamps the ramp to MAX_AUDIO_RAMP_SECONDS.
    const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    try {
      listener.position.set(9, 5, 6);
      fake.currentTime = 2.2;
      listener.updateMatrixWorld(true);
      expect(params.positionX.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
      expect(params.positionX.linearRampToValueAtTime).toHaveBeenCalledWith(
        9,
        2.2 + MAX_AUDIO_RAMP_SECONDS,
      );
      expect(listener.timeDelta).toBe(MAX_AUDIO_RAMP_SECONDS);

      // Moving again within the same audio quantum cancels prior scheduled values at currentTime.
      listener.position.set(10, 5, 6);
      listener.updateMatrixWorld(true);
      expect(params.positionX.cancelScheduledValues).toHaveBeenCalledWith(2.2);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
