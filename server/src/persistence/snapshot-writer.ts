
import { Worker } from 'node:worker_threads';
import { logError, logWarn } from '../log.ts';
import type { PackedColumnSpans } from './codec.ts';

export const PENDING_JOBS_INDEX = 0;
const PENDING_JOBS_SLOTS = 1;
const BYTES_PER_INT32 = 4;
const SETTLE_POLL_MS = 250;
// Far above the slowest write (SQLite busy_timeout of 5 s per statement plus a
// full-world blob): only a worker that died outside its handler stalls this long.
const SETTLE_STALL_LIMIT_MS = 60_000;

const RECYCLED_HEIGHT_BUFFERS = 2;

/** Every token's mask concatenated into one transferable buffer, in the map's order. */
export interface PackedTokenMasks {
  readonly tokens: readonly string[];
  readonly lengths: Uint32Array;
  readonly bytes: Uint8Array;
}

export function packTokenMasks(
  masks: ReadonlyMap<string, Uint8Array> | undefined,
): PackedTokenMasks | undefined {
  if (masks === undefined) return undefined;
  const tokens: string[] = [];
  const lengths = new Uint32Array(masks.size);
  let totalBytes = 0;
  for (const mask of masks.values()) totalBytes += mask.byteLength;
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const [token, mask] of masks) {
    lengths[tokens.length] = mask.byteLength;
    tokens.push(token);
    bytes.set(mask, offset);
    offset += mask.byteLength;
  }
  return { tokens, lengths, bytes };
}

export interface SnapshotWriteJob {
  readonly worldSize: number;
  readonly name: string;
  readonly cells: Int16Array;
  readonly mask: Uint8Array;
  readonly columnSpans: PackedColumnSpans | undefined;
  readonly slicesJson: readonly (readonly [string, string])[];
  readonly tokenMasks: PackedTokenMasks | undefined;
  readonly simMillis: number | undefined;
  readonly genesisMillis: number | undefined;
}
export type SnapshotWriterRequest =
  | {
      readonly kind: 'write';
      readonly dbPath: string;
      readonly retention: number;
      readonly job: SnapshotWriteJob;
    }
  | { readonly kind: 'close'; readonly dbPath: string };

export interface SnapshotWriterReply {
  readonly error: string | null;
  readonly cells?: ArrayBuffer;
}
export type SnapshotSettledCallback = (error: string | null) => void;
// Each typed array owns its whole buffer, so the job is at most seven transfers.
function transferListOf(job: SnapshotWriteJob): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [job.cells.buffer as ArrayBuffer, job.mask.buffer as ArrayBuffer];
  const spans = job.columnSpans;
  if (spans !== undefined) {
    buffers.push(
      spans.cellIndices.buffer as ArrayBuffer,
      spans.spanCounts.buffer as ArrayBuffer,
      spans.values.buffer as ArrayBuffer,
    );
  }
  const masks = job.tokenMasks;
  if (masks !== undefined) buffers.push(masks.lengths.buffer as ArrayBuffer, masks.bytes.buffer as ArrayBuffer);
  return buffers;
}
export class SnapshotWriterThread {
  private readonly worker: Worker;
  private readonly pending: Int32Array;
  private readonly callbacks: (SnapshotSettledCallback | null)[] = [];
  private readonly recycled: ArrayBuffer[] = [];
  private dead = false;
  constructor(worker: Worker, pending: Int32Array) {
    this.worker = worker;
    this.pending = pending;
    this.worker.on('message', (reply: SnapshotWriterReply) => {
      const callback = this.callbacks.shift() ?? null;
      if (reply.cells !== undefined && this.recycled.length < RECYCLED_HEIGHT_BUFFERS) {
        this.recycled.push(reply.cells);
      }
      if (Atomics.load(this.pending, PENDING_JOBS_INDEX) <= 0) this.worker.unref();
      if (callback !== null) callback(reply.error);
    });
    this.worker.on('error', (error: Error) => {
      this.die(error.message);
    });
    this.worker.on('exit', (code: number) => {
      this.die(`exit code ${String(code)}`);
    });
  }

  private die(reason: string): void {
    if (this.dead) return;
    this.dead = true;
    logError(`snapshot writer thread stopped (${reason}); writing snapshots inline`);
    Atomics.store(this.pending, PENDING_JOBS_INDEX, 0);
    Atomics.notify(this.pending, PENDING_JOBS_INDEX);
    for (const callback of this.callbacks.splice(0)) callback?.(reason);
  }

  scratchHeights(cells: number): Int16Array {
    const wanted = cells * Int16Array.BYTES_PER_ELEMENT;
    for (let i = 0; i < this.recycled.length; i++) {
      if (this.recycled[i]!.byteLength !== wanted) continue;
      const [buffer] = this.recycled.splice(i, 1);
      return new Int16Array(buffer!);
    }
    this.recycled.length = 0;
    return new Int16Array(cells);
  }

  /** Allocates and page-touches one recycled height buffer unless one of this size is cached. */
  warmScratchHeights(cells: number): void {
    const wanted = cells * Int16Array.BYTES_PER_ELEMENT;
    if (this.recycled.some((buffer) => buffer.byteLength === wanted)) return;
    const heights = new Int16Array(cells);
    heights.fill(0);
    if (this.recycled.length >= RECYCLED_HEIGHT_BUFFERS) this.recycled.shift();
    this.recycled.push(heights.buffer);
  }
  get alive(): boolean {
    return !this.dead;
  }

  enqueue(
    dbPath: string,
    retention: number,
    job: SnapshotWriteJob,
    onSettled?: SnapshotSettledCallback,
  ): void {
    this.post({ kind: 'write', dbPath, retention, job }, onSettled ?? null, transferListOf(job));
  }
  closeDatabase(dbPath: string): void {
    if (this.dead) return;
    this.post({ kind: 'close', dbPath }, null, []);
    this.settle();
  }
  // Blocks the event loop, so the worker's error/exit events cannot fire here;
  // a stall with no progress is therefore treated as the worker's death.
  settle(): void {
    let last = Atomics.load(this.pending, PENDING_JOBS_INDEX);
    let progressAt = Date.now();
    for (;;) {
      const left = Atomics.load(this.pending, PENDING_JOBS_INDEX);
      if (left <= 0) return;
      if (left !== last) {
        last = left;
        progressAt = Date.now();
      } else if (Date.now() - progressAt >= SETTLE_STALL_LIMIT_MS) {
        void this.worker.terminate();
        this.die(`no progress for ${String(SETTLE_STALL_LIMIT_MS)} ms`);
        return;
      }
      Atomics.wait(this.pending, PENDING_JOBS_INDEX, left, SETTLE_POLL_MS);
    }
  }
  private post(
    request: SnapshotWriterRequest,
    onSettled: SnapshotSettledCallback | null,
    transfer: ArrayBuffer[],
  ): void {
    Atomics.add(this.pending, PENDING_JOBS_INDEX, 1);
    this.callbacks.push(onSettled);
    this.worker.ref();
    try {
      this.worker.postMessage(request, transfer);
    } catch (error) {
      // Nothing was queued: unwind so settle() and reply matching stay exact.
      this.callbacks.pop();
      Atomics.sub(this.pending, PENDING_JOBS_INDEX, 1);
      Atomics.notify(this.pending, PENDING_JOBS_INDEX);
      if (Atomics.load(this.pending, PENDING_JOBS_INDEX) <= 0) this.worker.unref();
      throw error;
    }
  }
}

let thread: SnapshotWriterThread | null = null;
let startFailed = false;
export function snapshotWriterThread(): SnapshotWriterThread | null {
  if (startFailed) return null;
  if (thread !== null) return thread.alive ? thread : null;
  try {
    const pending = new Int32Array(
      new SharedArrayBuffer(PENDING_JOBS_SLOTS * BYTES_PER_INT32),
    );
    const worker = new Worker(new URL('./snapshot-writer.worker.ts', import.meta.url), {
      workerData: { pending },
    });

    worker.unref();
    thread = new SnapshotWriterThread(worker, pending);
    return thread;
  } catch (error) {
    startFailed = true;
    logWarn(`could not start the snapshot writer thread: ${String(error)}`);
    return null;
  }
}
