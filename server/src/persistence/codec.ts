import {
  canonicaliseColumn,
  floorBandOfHeight,
  parsePackedSpans,
  SPAN_STRIDE,
  type Span,
} from '@terrace/shared';
import {
  LEGACY_BAND_SCHEME_VERSION,
  migrateFloorBand,
  migrateHeight,
  migrateSpan,
} from './band-scheme-migration.ts';

const BYTES_PER_HEIGHT = 2;

const HOST_IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function swapBytesInPlace(bytes: Uint8Array): void {
  for (let i = 0; i + 1 < bytes.length; i += BYTES_PER_HEIGHT) {
    const low = bytes[i];
    bytes[i] = bytes[i + 1];
    bytes[i + 1] = low;
  }
}

export function encodeHeights(cells: Int16Array): Buffer {
  const buffer = Buffer.copyBytesFrom(cells);
  if (!HOST_IS_LITTLE_ENDIAN) swapBytesInPlace(buffer);
  return buffer;
}

export function decodeHeights(
  blob: Uint8Array,
  expectedCells: number,
  schemaVersion: number,
): Int16Array {
  const expectedBytes = expectedCells * BYTES_PER_HEIGHT;
  if (blob.byteLength !== expectedBytes) {
    throw new RangeError(
      `snapshot heightmap is ${blob.byteLength} bytes, expected ${expectedBytes} (${expectedCells} cells)`,
    );
  }

  const bytes = new Uint8Array(expectedBytes);
  bytes.set(blob);
  if (!HOST_IS_LITTLE_ENDIAN) swapBytesInPlace(bytes);
  const cells = new Int16Array(bytes.buffer, 0, expectedCells);
  if (schemaVersion <= LEGACY_BAND_SCHEME_VERSION) {
    // UNWIND-schema-migration: schema 1/2 height migration.
    for (let i = 0; i < cells.length; i++) cells[i] = migrateHeight(cells[i]!);
  }
  return cells;
}

const VALUES_PER_SPAN = SPAN_STRIDE;

const BYTES_PER_CELL_INDEX = 4;

const BYTES_PER_SPAN_COUNT = 2;

const BYTES_PER_SPAN_RECORD_HEADER = BYTES_PER_CELL_INDEX + BYTES_PER_SPAN_COUNT;

const BYTES_PER_PACKED_SPAN = VALUES_PER_SPAN * BYTES_PER_HEIGHT;

/** Schema 1 packed a span's floor as a raw height; schema 2 packs it as a band. */
export const RAW_FLOOR_SCHEMA_VERSION = 1;

/** A record on disk holds a layered column; one span lives in the heightmap instead. */
const MIN_SPANS_PER_RECORD = 2;

/**
 * UNWIND-schema-migration: schema 1 repair path. Repair reproduces what v1 drew.
 */
function repairRawFloorColumn(
  packedBands: readonly number[],
  context: string,
  cellIndex: number,
): Span[] {
  const spans: Span[] = [];
  for (let k = 0; k < packedBands.length; k += SPAN_STRIDE) {
    spans.push({ floorBand: packedBands[k]!, ceiling: packedBands[k + 1]! });
  }
  try {
    return canonicaliseColumn(spans);
  } catch (cause) {
    throw new RangeError(
      `${context}: schema ${RAW_FLOOR_SCHEMA_VERSION} cell ${cellIndex} does not repair into a ` +
        `column (${(cause as Error).message}); refusing to restore a corrupt world`,
      { cause },
    );
  }
}

/** Flat, transferable form of a column-span map, in the map's own iteration order. */
export interface PackedColumnSpans {
  readonly cellIndices: Int32Array;
  readonly spanCounts: Uint16Array;
  readonly values: Int16Array;
}

/** A record header stores its span count as a uint16. */
const MAX_SPANS_PER_RECORD = 0xffff;

/** One linear pass; sorting is left to `encodePackedColumnSpans`, which runs off the main thread. */
export function packColumnSpans(
  spans: ReadonlyMap<number, Int16Array> | undefined,
): PackedColumnSpans | undefined {
  if (spans === undefined) return undefined;
  let totalValues = 0;
  for (const packed of spans.values()) totalValues += packed.length;

  const cellIndices = new Int32Array(spans.size);
  const spanCounts = new Uint16Array(spans.size);
  const values = new Int16Array(totalValues);
  let entry = 0;
  let offset = 0;
  for (const [cellIndex, packed] of spans) {
    const spanCount = packed.length / VALUES_PER_SPAN;
    if (spanCount > MAX_SPANS_PER_RECORD) {
      throw new RangeError(`cell ${cellIndex} has ${spanCount} spans; a record holds at most ${MAX_SPANS_PER_RECORD}`);
    }
    cellIndices[entry] = cellIndex;
    spanCounts[entry] = spanCount;
    values.set(packed, offset);
    offset += packed.length;
    entry++;
  }
  return { cellIndices, spanCounts, values };
}

/** The span table blob: records in ascending cell order, each `int32 cell, uint16 count, int16 values`. */
export function encodePackedColumnSpans(packed: PackedColumnSpans): Buffer {
  const { cellIndices, spanCounts, values } = packed;
  const entries = cellIndices.length;
  if (entries === 0) return Buffer.alloc(0);

  const valueOffsets = new Uint32Array(entries);
  for (let entry = 0, offset = 0; entry < entries; entry++) {
    valueOffsets[entry] = offset;
    offset += spanCounts[entry]! * VALUES_PER_SPAN;
  }
  const order = new Uint32Array(entries);
  for (let entry = 0; entry < entries; entry++) order[entry] = entry;
  order.sort((a, b) => cellIndices[a]! - cellIndices[b]!);

  const totalBytes = entries * BYTES_PER_SPAN_RECORD_HEADER + values.length * BYTES_PER_HEIGHT;
  const buffer = Buffer.allocUnsafe(totalBytes);
  let offset = 0;
  for (const entry of order) {
    const spanCount = spanCounts[entry]!;
    buffer.writeInt32LE(cellIndices[entry]!, offset);
    offset += BYTES_PER_CELL_INDEX;
    buffer.writeUInt16LE(spanCount, offset);
    offset += BYTES_PER_SPAN_COUNT;
    const first = valueOffsets[entry]!;
    const end = first + spanCount * VALUES_PER_SPAN;
    for (let k = first; k < end; k++) {
      buffer.writeInt16LE(values[k]!, offset);
      offset += BYTES_PER_HEIGHT;
    }
  }
  return buffer;
}

export function encodeColumnSpans(
  columnSpans: ReadonlyMap<number, Int16Array>,
): Buffer {
  return encodePackedColumnSpans(packColumnSpans(columnSpans)!);
}

export function decodeColumnSpans(
  blob: Uint8Array,
  expectedCells: number,
  context: string,
  schemaVersion: number,
): Map<number, Span[]> {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const spansByCell = new Map<number, Span[]>();
  const rawFloors = schemaVersion === RAW_FLOOR_SCHEMA_VERSION;

  let offset = 0;
  let previousCellIndex = -1;
  while (offset < blob.byteLength) {
    if (blob.byteLength - offset < BYTES_PER_SPAN_RECORD_HEADER) {
      throw new RangeError(
        `${context}: span table ends ${blob.byteLength - offset} bytes into a ` +
          `${BYTES_PER_SPAN_RECORD_HEADER}-byte record header; refusing to restore a corrupt world`,
      );
    }
    const cellIndex = view.getInt32(offset, true);
    offset += 4;
    const spanCount = view.getUint16(offset, true);
    offset += 2;
    if (cellIndex < 0 || cellIndex >= expectedCells) {
      throw new RangeError(
        `${context}: span table names cell ${cellIndex}, outside this ` +
          `${expectedCells}-cell world; refusing to restore a corrupt world`,
      );
    }
    if (cellIndex <= previousCellIndex) {
      throw new RangeError(
        `${context}: span table is not in ascending cell order (${cellIndex} after ` +
          `${previousCellIndex}); refusing to restore a corrupt world`,
      );
    }
    previousCellIndex = cellIndex;
    if (spanCount < MIN_SPANS_PER_RECORD) {
      throw new RangeError(
        `${context}: span table holds ${spanCount} span(s) for cell ${cellIndex}; a column on ` +
          `disk has at least two, or no record at all. Refusing to restore a corrupt world`,
      );
    }
    const spanBytes = spanCount * BYTES_PER_PACKED_SPAN;
    if (blob.byteLength - offset < spanBytes) {
      throw new RangeError(
        `${context}: span table ends early in cell ${cellIndex}'s ` +
          `${spanCount}-span record; refusing to restore a corrupt world`,
      );
    }
    const flat: number[] = [];
    for (let k = 0; k < spanCount; k++) {
      const floor = view.getInt16(offset, true);
      offset += BYTES_PER_HEIGHT;
      const ceiling = view.getInt16(offset, true);
      offset += BYTES_PER_HEIGHT;
      flat.push(rawFloors ? floorBandOfHeight(floor) : floor, ceiling);
    }
    let packed: readonly number[] = flat;
    let premigrated = false;
    if (rawFloors) {
      const repaired = repairRawFloorColumn(flat, context, cellIndex);
      // One span at bedrock is not layered; the heightmap already holds its ceiling.
      if (repaired.length < MIN_SPANS_PER_RECORD) continue;
      packed = repaired.flatMap((span) => [span.floorBand, span.ceiling]);
    } else if (schemaVersion <= LEGACY_BAND_SCHEME_VERSION) {
      // UNWIND-schema-migration: old rows store old bands and levels; migrate before the strict parse.
      const migrated: number[] = [];
      for (let k = 0; k < flat.length; k += SPAN_STRIDE) {
        const span = migrateSpan(flat[k]!, flat[k + 1]!);
        migrated.push(span.floorBand, span.ceiling);
      }
      packed = migrated;
      premigrated = true;
    }
    const parsed = parsePackedSpans(packed);
    if (parsed === null) {
      throw new RangeError(
        `${context}: span table holds a malformed ${spanCount}-span list for cell ` +
          `${cellIndex}; refusing to restore a corrupt world`,
      );
    }
    spansByCell.set(
      cellIndex,
      schemaVersion <= LEGACY_BAND_SCHEME_VERSION && !premigrated
        ? parsed.map((span) => ({
            floorBand: migrateFloorBand(span.floorBand),
            ceiling: migrateHeight(span.ceiling),
          }))
        : parsed,
    );
  }
  return spansByCell;
}
