import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import DatabaseConstructor from 'better-sqlite3';
import { createChunkMask, SPAN_STRIDE } from '@terrace/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeColumnSpans, encodePackedColumnSpans, packColumnSpans } from '../src/persistence/codec.ts';
import { SnapshotStore, type DeferredSnapshotInput } from '../src/persistence/snapshot-store.ts';
import {
  packTokenMasks,
  PENDING_JOBS_INDEX,
  snapshotWriterThread,
  SnapshotWriterThread,
  type SnapshotWriteJob,
} from '../src/persistence/snapshot-writer.ts';
import { buildThumbnail } from '../src/persistence/thumbnail.ts';
import { makeTempRoot, removeTempRoot } from './support/tempRoot.ts';

const WORKER_URL = new URL('../src/persistence/snapshot-writer.worker.ts', import.meta.url);
const WORLD_SIZE = 32;
const OTHER_WORLD_SIZE = 16;
const RETENTION = 10;
// The span-table record: int32 cell index, uint16 span count, then int16 values.
const RECORD_HEADER_BYTES = 6;
const BYTES_PER_VALUE = 2;
// Production scale from the #658 baseline (15,050 layered columns).
const LARGE_COLUMN_COUNT = 15_050;
const LARGE_WORLD_CELLS = 512 * 512;
// Coprime with LARGE_WORLD_CELLS, so `i * stride % cells` visits distinct cells out of order.
const SHUFFLE_STRIDE = 7919;
const HEIGHT_MARKER = 1234;

/** Independent encoder for the on-disk span table, written from the format, not the codec. */
function referenceSpanTable(spans: ReadonlyMap<number, Int16Array>): Buffer {
  const parts = [...spans.keys()].sort((a, b) => a - b).map((cell) => {
    const values = spans.get(cell)!;
    const record = Buffer.alloc(RECORD_HEADER_BYTES + values.length * BYTES_PER_VALUE);
    record.writeInt32LE(cell, 0);
    record.writeUInt16LE(values.length / SPAN_STRIDE, 4);
    values.forEach((value, k) => record.writeInt16LE(value, RECORD_HEADER_BYTES + k * BYTES_PER_VALUE));
    return record;
  });
  return Buffer.concat(parts);
}

function shuffledSpans(columns: number, worldCells: number): Map<number, Int16Array> {
  const spans = new Map<number, Int16Array>();
  for (let i = 0; i < columns; i++) {
    const spanCount = 2 + (i % 3);
    const values = new Int16Array(spanCount * SPAN_STRIDE);
    for (let k = 0; k < values.length; k++) values[k] = ((i * 31 + k * 17) % 2000) - 1000;
    spans.set((i * SHUFFLE_STRIDE) % worldCells, values);
  }
  return spans;
}

describe('packed column spans', () => {
  it('keeps undefined and empty apart, and encodes empty as a zero-length blob', () => {
    expect(packColumnSpans(undefined)).toBeUndefined();
    const empty = packColumnSpans(new Map())!;
    expect([empty.cellIndices.length, empty.spanCounts.length, empty.values.length]).toEqual([0, 0, 0]);
    expect(encodePackedColumnSpans(empty)).toEqual(Buffer.alloc(0));
  });

  it.each([
    ['unsorted multi-span columns', shuffledSpans(5, WORLD_SIZE * WORLD_SIZE)],
    ['a production-scale column count', shuffledSpans(LARGE_COLUMN_COUNT, LARGE_WORLD_CELLS)],
  ])('matches the on-disk format byte for byte (%s)', (_label, spans) => {
    const expected = referenceSpanTable(spans);
    expect(encodePackedColumnSpans(packColumnSpans(spans)!).equals(expected)).toBe(true);
    expect(encodeColumnSpans(spans).equals(expected)).toBe(true);
  });

  it('packs in map order without sorting, detached from the source arrays', () => {
    const spans = new Map([[9, new Int16Array([1, 2, 3, 4])], [2, new Int16Array([5, 6, 7, 8, 9, 10])]]);
    const packed = packColumnSpans(spans)!;
    spans.get(9)!.fill(0);
    expect([...packed.cellIndices]).toEqual([9, 2]);
    expect([...packed.spanCounts]).toEqual([2, 3]);
    expect([...packed.values]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe('packed token masks', () => {
  it('keeps undefined and empty apart and round-trips several tokens in order', () => {
    expect(packTokenMasks(undefined)).toBeUndefined();
    expect(packTokenMasks(new Map())).toMatchObject({ tokens: [], lengths: new Uint32Array(0) });
    const masks = new Map([['b', new Uint8Array([1, 2, 3])], ['a', new Uint8Array([])], ['c', new Uint8Array([9])]]);
    const packed = packTokenMasks(masks)!;
    masks.get('b')!.fill(0);
    expect(packed.tokens).toEqual(['b', 'a', 'c']);
    expect([...packed.lengths]).toEqual([3, 0, 1]);
    expect([...packed.bytes]).toEqual([1, 2, 3, 9]);
  });
});

function input(size: number, name: string): DeferredSnapshotInput & { pluginSlices: Record<string, unknown> } {
  const cells = new Int16Array(size * size);
  for (let i = 0; i < cells.length; i++) cells[i] = (i * 13) % 400;
  return {
    worldSize: size, name, cells, simMillis: 4321, genesisMillis: 99,
    mask: createChunkMask(size).fill(0b1010_0101),
    columnSpans: shuffledSpans(6, size * size),
    tokenMasks: new Map([['zed', createChunkMask(size).fill(3)], ['amy', createChunkMask(size).fill(7)]]),
    pluginSlices: { flora: { v: 2, data: { trees: [1, 2, 3] } }, chronicle: { v: 1, data: 'entries' } },
  };
}

function rowsOf(path: string): unknown {
  const db = new DatabaseConstructor(path, { readonly: true });
  try {
    return {
      snapshots: db.prepare(
        `SELECT schema_version, world_size, world_name, sim_millis, genesis_millis,
                heightmap, mask, thumbnail, column_spans FROM snapshots ORDER BY id`,
      ).all(),
      slices: db.prepare('SELECT plugin, data FROM plugin_slices ORDER BY snapshot_id, plugin').all(),
      tokenMasks: db.prepare('SELECT token, mask FROM token_masks ORDER BY snapshot_id, token').all(),
    };
  } finally {
    db.close();
  }
}

// Raw rows: the fixture spans are not valid columns, so `loadLatest` would refuse them.
function namesOf(path: string): string[] {
  const db = new DatabaseConstructor(path, { readonly: true });
  try {
    return (db.prepare('SELECT world_name FROM snapshots ORDER BY id').all() as { world_name: string }[])
      .map((row) => row.world_name);
  } finally {
    db.close();
  }
}

function deferred(store: SnapshotStore, source: DeferredSnapshotInput): Promise<string | null> {
  return new Promise((resolve) => store.saveSnapshotDeferred(source, resolve));
}

const roots: string[] = [];
const threads: Worker[] = [];
afterEach(async () => {
  for (const worker of threads.splice(0)) await worker.terminate();
  for (const root of roots.splice(0)) removeTempRoot(root);
});

function dbPaths(): { blocking: string; background: string } {
  const root = makeTempRoot('terrace-snapshot-writer-');
  roots.push(root);
  return { blocking: join(root, 'blocking.db'), background: join(root, 'background.db') };
}

describe('deferred snapshot writes through the real worker', () => {
  it('writes rows byte-identical to a blocking save, isolated from later mutation', async () => {
    expect(snapshotWriterThread()?.alive).toBe(true);
    const paths = dbPaths();
    const pristine = input(WORLD_SIZE, 'Equal');
    const blocking = SnapshotStore.open(paths.blocking);
    blocking.saveSnapshot({ ...pristine, thumbnail: buildThumbnail(pristine.cells, WORLD_SIZE) });
    blocking.close();

    const live = input(WORLD_SIZE, 'Equal');
    const slicesJson = Object.entries(live.pluginSlices).map(([plugin, data]) => [plugin, JSON.stringify(data)] as const);
    const store = SnapshotStore.open(paths.background);
    const settled = deferred(store, { ...live, pluginSlices: undefined, slicesJson });
    live.cells.fill(0);
    live.mask.fill(0);
    for (const values of live.columnSpans!.values()) values.fill(0);
    for (const mask of live.tokenMasks!.values()) mask.fill(0);
    (live.pluginSlices.flora as { data: { trees: number[] } }).data.trees.push(4);
    expect(await settled).toBeNull();
    store.close();

    expect(rowsOf(paths.background)).toEqual(rowsOf(paths.blocking));
  });

  it('settles queued writes in FIFO order before reads and closes cleanly', async () => {
    const path = dbPaths().background;
    const store = SnapshotStore.open(path);
    const order: string[] = [];
    const names = ['one', 'two', 'three'];
    const settled = names.map((name) => deferred(store, input(WORLD_SIZE, name)).then((error) => {
      order.push(name);
      return error;
    }));
    expect(store.countSnapshots()).toBe(names.length);
    expect(await Promise.all(settled)).toEqual([null, null, null]);
    expect(order).toEqual(names);
    store.close();
    expect(namesOf(path)).toEqual(names);
  });
});

function ownThread(): { thread: SnapshotWriterThread; pending: Int32Array; dbPath: string } {
  const pending = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const worker = new Worker(WORKER_URL, { workerData: { pending } });
  threads.push(worker);
  const dbPath = dbPaths().background;
  SnapshotStore.open(dbPath).close();
  return { thread: new SnapshotWriterThread(worker, pending), pending, dbPath };
}

function job(cells: Int16Array, size: number, name: string): SnapshotWriteJob {
  const source = input(size, name);
  return {
    worldSize: size, name, cells, mask: source.mask, slicesJson: [],
    columnSpans: packColumnSpans(source.columnSpans), tokenMasks: packTokenMasks(source.tokenMasks),
    simMillis: undefined, genesisMillis: undefined,
  };
}

function enqueue(thread: SnapshotWriterThread, dbPath: string, writeJob: SnapshotWriteJob): Promise<string | null> {
  return new Promise((resolve) => thread.enqueue(dbPath, RETENTION, writeJob, resolve));
}

describe('SnapshotWriterThread', () => {
  it('recycles a height buffer for the same size and drops it for another', async () => {
    const { thread, dbPath } = ownThread();
    const cells = WORLD_SIZE * WORLD_SIZE;
    const sent = thread.scratchHeights(cells).fill(HEIGHT_MARKER);
    expect(await enqueue(thread, dbPath, job(sent, WORLD_SIZE, 'a'))).toBeNull();
    expect(sent.length).toBe(0);
    expect(thread.scratchHeights(cells)[0]).toBe(HEIGHT_MARKER);
    expect(thread.scratchHeights(cells)[0]).toBe(0);

    const again = thread.scratchHeights(cells).fill(HEIGHT_MARKER);
    expect(await enqueue(thread, dbPath, job(again, WORLD_SIZE, 'b'))).toBeNull();
    expect(thread.scratchHeights(OTHER_WORLD_SIZE * OTHER_WORLD_SIZE)[0]).toBe(0);
    expect(thread.scratchHeights(cells)[0]).toBe(0);
    thread.closeDatabase(dbPath);
  });

  it('warms one buffer per size without evicting a cached buffer of another size', async () => {
    const { thread, dbPath } = ownThread();
    const cells = WORLD_SIZE * WORLD_SIZE;
    const sent = thread.scratchHeights(cells).fill(HEIGHT_MARKER);
    expect(await enqueue(thread, dbPath, job(sent, WORLD_SIZE, 'a'))).toBeNull();
    thread.warmScratchHeights(cells);
    thread.warmScratchHeights(OTHER_WORLD_SIZE * OTHER_WORLD_SIZE);
    expect(thread.scratchHeights(cells)[0]).toBe(HEIGHT_MARKER);
    expect(thread.scratchHeights(OTHER_WORLD_SIZE * OTHER_WORLD_SIZE)).toHaveLength(OTHER_WORLD_SIZE * OTHER_WORLD_SIZE);
    thread.closeDatabase(dbPath);
  });

  it('unwinds a failed postMessage without corrupting later writes or settle()', async () => {
    const { thread, pending, dbPath } = ownThread();
    const calls: (string | null)[] = [];
    const cells = new Int16Array(WORLD_SIZE * WORLD_SIZE);
    const unclonable = { ...job(cells, WORLD_SIZE, 'bad'), name: (() => 'bad') as unknown as string };
    expect(() => thread.enqueue(dbPath, RETENTION, unclonable, (error) => calls.push(error))).toThrow();
    expect(Atomics.load(pending, PENDING_JOBS_INDEX)).toBe(0);
    thread.settle();

    const next = new Int16Array(WORLD_SIZE * WORLD_SIZE).fill(HEIGHT_MARKER);
    expect(await enqueue(thread, dbPath, job(next, WORLD_SIZE, 'after'))).toBeNull();
    expect(calls).toEqual([]);
    thread.closeDatabase(dbPath);
    expect(namesOf(dbPath)).toEqual(['after']);
  });
});
