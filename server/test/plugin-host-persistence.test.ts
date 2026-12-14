import { CHUNK_SIZE } from '@terrace/shared';
import { describe, expect, it, vi } from 'vitest';
import { PluginHost } from '../src/plugins/host.ts';
import { serializeSliceEnvelope, wrapSlice } from '../src/plugins/slice-envelope.ts';
import type { TerracePlugin } from '../src/plugins/types.ts';
import { asLoadedPlugin, worldWithUnlockedChunks } from './support/harness.ts';

const WORLD_SIZE = CHUNK_SIZE * 2;
const SLICE_VERSION = 2;

function hostFor(plugins: readonly TerracePlugin[]): PluginHost {
  return new PluginHost(worldWithUnlockedChunks(WORLD_SIZE, [[0, 0]]), plugins.map(asLoadedPlugin));
}

function livePlugin(name: string, state: () => unknown, version: () => number = () => SLICE_VERSION): TerracePlugin {
  return { name, persistence: { get version() { return version(); }, save: state, load() {} } };
}

describe('serializeSliceEnvelope', () => {
  it.each([{ a: 1, b: [true, null, 'x'] }, 'text', 0, null, [{ nested: { deep: 1.5 } }]])(
    'is byte-identical to stringifying the wrapped envelope (%j)',
    (data) => {
      expect(serializeSliceEnvelope(SLICE_VERSION, data)).toBe(JSON.stringify(wrapSlice(SLICE_VERSION, data)));
    },
  );
});

describe('PluginHost serialized persistence', () => {
  it('captures each save once as detached JSON text and still offers the parsed form', () => {
    const state = { trees: [1, 2] };
    const save = vi.fn(() => state);
    const host = hostFor([livePlugin('flora', save)]);
    const serialized = host.collectSerializedPersistence();
    expect(save).toHaveBeenCalledTimes(1);
    state.trees.push(3);
    expect(serialized.get('flora')).toBe('{"v":2,"data":{"trees":[1,2]}}');
    expect(host.collectPersistence()).toEqual({ flora: { v: SLICE_VERSION, data: { trees: [1, 2, 3] } } });
  });

  it('reports unchanged for equal text and reordered keys, changed for a new value', () => {
    let state: Record<string, number> = { a: 1, b: 2 };
    const host = hostFor([livePlugin('p', () => state)]);
    host.notePersistenceSaved(host.collectSerializedPersistence());
    expect(host.persistenceChanged(host.collectSerializedPersistence())).toBe(false);
    state = { b: 2, a: 1 };
    expect(host.persistenceChanged(host.collectSerializedPersistence())).toBe(false);
    expect(host.persistenceChanged(host.collectPersistence())).toBe(false);
    state = { a: 1, b: 3 };
    expect(host.persistenceChanged(host.collectSerializedPersistence())).toBe(true);
    expect(host.persistenceChanged(new Map())).toBe(true);
  });

  it('ignores a confirmation older than the latest one', () => {
    let n = 1;
    const host = hostFor([livePlugin('p', () => ({ n }))]);
    const older = host.collectSerializedPersistence();
    const olderGeneration = host.beginPersistenceSave();
    n = 2;
    const newer = host.collectSerializedPersistence();
    host.notePersistenceSaved(newer, host.beginPersistenceSave());
    host.notePersistenceSaved(older, olderGeneration);
    expect(host.persistenceChanged(newer)).toBe(false);
    expect(host.persistenceChanged(older)).toBe(true);
  });

  it('does not let a later mutation of the saved map reach the persisted record', () => {
    const host = hostFor([livePlugin('p', () => ({ n: 1 }))]);
    const saved = new Map(host.collectSerializedPersistence());
    host.notePersistenceSaved(saved);
    saved.set('p', '{"v":2,"data":{"n":9}}');
    expect(host.persistenceChanged(host.collectSerializedPersistence())).toBe(false);
  });

  const cycle = (): unknown => {
    const node: { self?: unknown } = {};
    node.self = node;
    return node;
  };
  it.each<[string, () => unknown, number]>([
    ['a cycle', cycle, SLICE_VERSION],
    ['a BigInt', () => ({ n: 1n }), SLICE_VERSION],
    ['a function', () => () => 1, SLICE_VERSION],
    ['a Symbol', () => Symbol('s'), SLICE_VERSION],
    ['toJSON returning undefined', () => ({ toJSON: () => undefined }), SLICE_VERSION],
    ['a zero version', () => ({ n: 2 }), 0],
    ['a fractional version', () => ({ n: 2 }), 1.5],
    ['a throwing save', () => { throw new Error('boom'); }, SLICE_VERSION],
  ])('isolates %s and keeps the last good slice', (_label, bad, badVersion) => {
    let broken = false;
    const host = hostFor([
      livePlugin('fragile', () => (broken ? bad() : { n: 1 }), () => (broken ? badVersion : SLICE_VERSION)),
      livePlugin('steady', () => ({ ok: true })),
    ]);
    const good = host.collectSerializedPersistence();
    broken = true;
    const after = host.collectSerializedPersistence();
    expect(host.faultCount('fragile')).toBe(1);
    expect(host.faultCount('steady')).toBe(0);
    expect(after).toEqual(good);
  });
});

describe('PluginHost restore immutability', () => {
  const envelope = { v: 1, data: { n: 1, list: [1] } };
  type Slice = { n: number; list: number[] };

  it.each<['refuse' | 'throw']>([['refuse'], ['throw']])(
    'keeps parked bytes intact when load() mutates its argument and then %ss',
    (outcome) => {
      const host = hostFor([{ name: 'p', persistence: { version: 1, save: () => ({ fresh: true }), load(data) {
        (data as Slice).list.push(99);
        (data as Slice).n = 42;
        if (outcome === 'throw') throw new Error('bad slice');
        return 'refuse';
      } } }]);
      const input = { p: structuredClone(envelope) };
      host.restorePersistence(input);
      expect(host.isSliceParked('p')).toBe(true);
      expect(input.p).toEqual(envelope);
      expect(host.collectPersistence()).toEqual({ p: envelope });
      expect(host.persistenceChanged(host.collectSerializedPersistence())).toBe(false);
    },
  );
});
