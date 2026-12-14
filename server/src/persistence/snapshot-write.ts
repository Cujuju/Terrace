// The snapshot write contract shared by the store and the writer worker; keep its imports free of logging and timing.
import type { Database, Statement } from 'better-sqlite3';
import {
  encodeColumnSpans,
  encodeHeights,
  encodePackedColumnSpans,
  type PackedColumnSpans,
} from './codec.ts';
import type { PackedTokenMasks } from './snapshot-writer.ts';

/** Version 2 packs a span as [floorBand, ceiling]; version 1 packed a raw floor. */
export const SNAPSHOT_SCHEMA_VERSION = 3;

export const WORLD_NAME_COLUMN = 'world_name';

export const PINNED_COLUMN = 'pinned';

export const THUMBNAIL_COLUMN = 'thumbnail';

export const SIM_MILLIS_COLUMN = 'sim_millis';

export const GENESIS_MILLIS_COLUMN = 'genesis_millis';

export const COLUMN_SPANS_COLUMN = 'column_spans';

/**
 * Every column `writeSnapshot` fills, in bind order. Anything that copies snapshot rows
 * must carry all of them, so this list is the contract, not the INSERT text.
 */
export const SNAPSHOT_WRITTEN_COLUMNS: readonly string[] = [
  'schema_version',
  'created_at',
  'world_size',
  WORLD_NAME_COLUMN,
  'heightmap',
  'mask',
  THUMBNAIL_COLUMN,
  SIM_MILLIS_COLUMN,
  GENESIS_MILLIS_COLUMN,
  COLUMN_SPANS_COLUMN,
];

/** `[plugin, JSON text]` rows for `plugin_slices`, in insert order. */
export type SerializedSliceEntries = readonly (readonly [string, string])[];

export interface SnapshotTerrainInput {
  readonly worldSize: number;
  readonly name: string;
  readonly cells: Int16Array;
  readonly mask: Uint8Array;
  readonly tokenMasks?: ReadonlyMap<string, Uint8Array>;
  readonly simMillis?: number;
  readonly genesisMillis?: number;
  readonly columnSpans?: ReadonlyMap<number, Int16Array>;
}

/** Plugin slices as live values, or as JSON text already serialized once by the host. */
export type SnapshotSlicesInput =
  | { readonly pluginSlices: Record<string, unknown>; readonly slicesJson?: undefined }
  | { readonly slicesJson: SerializedSliceEntries; readonly pluginSlices?: undefined };

export type DeferredSnapshotInput = SnapshotTerrainInput & SnapshotSlicesInput;

export type SnapshotInput = DeferredSnapshotInput & { readonly thumbnail?: Uint8Array };

export interface SnapshotWriteStatements {
  readonly insertSnapshot: Statement;
  readonly insertSlice: Statement;
  readonly insertTokenMask: Statement;
  readonly pruneOld: Statement;
}

type ColumnSpansSource =
  | { readonly columnSpans?: ReadonlyMap<number, Int16Array> | undefined; readonly packedColumnSpans?: undefined }
  | { readonly packedColumnSpans: PackedColumnSpans | undefined; readonly columnSpans?: undefined };

type TokenMasksSource =
  | { readonly tokenMasks?: ReadonlyMap<string, Uint8Array> | undefined; readonly packedTokenMasks?: undefined }
  | { readonly packedTokenMasks: PackedTokenMasks | undefined; readonly tokenMasks?: undefined };

export type SnapshotWritePayload = {
  readonly worldSize: number;
  readonly name: string;
  readonly cells: Int16Array;
  readonly mask: Uint8Array;
  readonly slicesJson: SerializedSliceEntries;
  readonly simMillis?: number | undefined;
  readonly genesisMillis?: number | undefined;
  readonly thumbnail?: Uint8Array | undefined;
} & ColumnSpansSource &
  TokenMasksSource;

export function prepareSnapshotWriteStatements(db: Database): SnapshotWriteStatements {
  return {
    insertSnapshot: db.prepare(
      `INSERT INTO snapshots (${SNAPSHOT_WRITTEN_COLUMNS.join(', ')})
       VALUES (${SNAPSHOT_WRITTEN_COLUMNS.map(() => '?').join(', ')})`,
    ),
    insertSlice: db.prepare(
      'INSERT INTO plugin_slices (snapshot_id, plugin, data) VALUES (?, ?, ?)',
    ),
    insertTokenMask: db.prepare(
      'INSERT INTO token_masks (snapshot_id, token, mask) VALUES (?, ?, ?)',
    ),
    pruneOld: db.prepare(
      `DELETE FROM snapshots
         WHERE ${PINNED_COLUMN} = 0
           AND id NOT IN (
             SELECT id FROM snapshots WHERE ${PINNED_COLUMN} = 0 ORDER BY id DESC LIMIT ?
           )`,
    ),
  };
}

function columnSpansBlobOf(payload: ColumnSpansSource): Buffer | null {
  if (payload.packedColumnSpans !== undefined) return encodePackedColumnSpans(payload.packedColumnSpans);
  return payload.columnSpans === undefined ? null : encodeColumnSpans(payload.columnSpans);
}

function tokenMaskRowsOf(payload: TokenMasksSource): [string, Buffer][] {
  const rows: [string, Buffer][] = [];
  if (payload.packedTokenMasks !== undefined) {
    const { tokens, lengths, bytes } = payload.packedTokenMasks;
    let offset = 0;
    for (let i = 0; i < tokens.length; i++) {
      const length = lengths[i]!;
      rows.push([tokens[i]!, Buffer.copyBytesFrom(bytes, offset, length)]);
      offset += length;
    }
    return rows;
  }
  for (const [token, mask] of payload.tokenMasks ?? []) rows.push([token, Buffer.copyBytesFrom(mask)]);
  return rows;
}

export function writeSnapshot(
  db: Database,
  statements: SnapshotWriteStatements,
  retention: number,
  payload: SnapshotWritePayload,
): number {
  const heightmap = encodeHeights(payload.cells);
  const mask = Buffer.copyBytesFrom(payload.mask);
  const columnSpansBlob = columnSpansBlobOf(payload);
  const tokenMaskRows = tokenMaskRowsOf(payload);

  const write = db.transaction((): number => {
    const result = statements.insertSnapshot.run(
      SNAPSHOT_SCHEMA_VERSION,
      Date.now(),
      payload.worldSize,
      payload.name,
      heightmap,
      mask,
      payload.thumbnail === undefined ? null : Buffer.copyBytesFrom(payload.thumbnail),
      payload.simMillis ?? 0,
      payload.genesisMillis ?? null,
      columnSpansBlob,
    );
    const snapshotId = Number(result.lastInsertRowid);
    for (const [plugin, json] of payload.slicesJson) {
      statements.insertSlice.run(snapshotId, plugin, json);
    }
    for (const [token, tokenMask] of tokenMaskRows) {
      statements.insertTokenMask.run(snapshotId, token, tokenMask);
    }
    statements.pruneOld.run(retention);
    return snapshotId;
  });

  return write();
}

export function slicesJsonOf(input: SnapshotSlicesInput): SerializedSliceEntries {
  if (input.slicesJson !== undefined) return input.slicesJson;
  return Object.entries(input.pluginSlices).map(
    ([plugin, data]) => [plugin, JSON.stringify(data)] as const,
  );
}

export function snapshotWritePayloadOf(input: SnapshotInput): SnapshotWritePayload {
  return {
    worldSize: input.worldSize,
    name: input.name,
    cells: input.cells,
    mask: input.mask,
    columnSpans: input.columnSpans,
    slicesJson: slicesJsonOf(input),
    tokenMasks: input.tokenMasks,
    simMillis: input.simMillis,
    genesisMillis: input.genesisMillis,
    thumbnail: input.thumbnail,
  };
}
