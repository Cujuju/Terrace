import DatabaseConstructor from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import {
  MAX_WORLD_ID_LENGTH,
  slugifyWorldName,
  validateWorldId,
  type WorldSummary,
} from '@terrace/shared';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { logInfo, logWarn } from '../log.ts';
import { SnapshotStore } from './snapshot-store.ts';
import { buildThumbnail } from './thumbnail.ts';

export const WORLD_FILE_EXTENSION = '.db';

export const TRASH_DIR_NAME = '.trash';

export const ACTIVE_POINTER_FILE = '.active';

const FIRST_UNIQUE_SUFFIX = 2;

const MAX_UNIQUE_SUFFIX = 999;
const SQLITE_MAX_INTEGRITY_ERRORS = 1;

// SQLite side files: they belong to whatever main file sits beside them and carry no identity.
const SIDE_FILE_SUFFIXES = ['-wal', '-shm', '-journal'] as const;

function archiveStamp(now: number): string {
  return String(now);
}

interface WorldFile {
  readonly id: string;
  readonly path: string;
}

function readSummary(file: WorldFile): Omit<WorldSummary, 'isActive' | 'isArchived'> {
  const bytes = fileBytes(file.path);
  const base = {
    id: file.id,
    name: file.id,
    worldSize: 0,
    restorePoints: 0,
    pinnedPoints: 0,
    newestAt: null as number | null,
    bytes,
  };

  let db: DatabaseConstructor.Database | null = null;
  try {
    db = new DatabaseConstructor(file.path, { readonly: true, fileMustExist: true });

    const hasSnapshots = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'snapshots'`)
      .get();
    if (hasSnapshots === undefined) {
      return { ...base, unreadable: 'not a Terrace world (no snapshots table)' };
    }

    const columns = db.pragma('table_info(snapshots)') as { name: string }[];
    const hasPinned = columns.some((column) => column.name === 'pinned');
    const hasThumbnail = columns.some((column) => column.name === 'thumbnail');

    const row = db
      .prepare(
        `SELECT COUNT(*) AS points, MAX(created_at) AS newest FROM snapshots`,
      )
      .get() as { points: number; newest: number | null };
    const newest = db
      .prepare(
        `SELECT world_name, world_size FROM snapshots ORDER BY id DESC LIMIT 1`,
      )
      .get() as { world_name: string | null; world_size: number } | undefined;
    const thumbnail = hasThumbnail
      ? ((db.prepare(
          `SELECT thumbnail FROM snapshots ORDER BY id DESC LIMIT 1`,
        ).get() as { thumbnail: Buffer | null } | undefined)?.thumbnail ?? null)
      : null;
    const pinned = hasPinned
      ? (db.prepare(`SELECT COUNT(*) AS n FROM snapshots WHERE pinned = 1`).get() as {
          n: number;
        }).n
      : 0;

    return {
      ...base,
      name: newest?.world_name ?? file.id,
      worldSize: newest?.world_size ?? 0,
      restorePoints: row.points,
      pinnedPoints: pinned,
      newestAt: row.newest,
      ...(thumbnail === null ? {} : { thumbnail: thumbnail.toString('base64') }),
    };
  } catch (error) {
    return { ...base, unreadable: error instanceof Error ? error.message : String(error) };
  } finally {
    db?.close();
  }
}

function fileBytes(path: string): number {
  let total = 0;
  for (const suffix of ['', '-wal']) {
    try {
      total += statSync(path + suffix).size;
    } catch {
    }
  }
  return total;
}

export class WorldRegistry {
  readonly worldsDir: string;
  readonly trashDir: string;

  constructor(worldsDir: string) {
    this.worldsDir = resolve(worldsDir);
    this.trashDir = join(this.worldsDir, TRASH_DIR_NAME);
    mkdirSync(this.worldsDir, { recursive: true });
    mkdirSync(this.trashDir, { recursive: true });
  }

  pathFor(id: string, archived = false): string {
    if (validateWorldId(id) === null) {
      throw new Error(`"${id}" is not a valid world id`);
    }
    return join(archived ? this.trashDir : this.worldsDir, id + WORLD_FILE_EXTENSION);
  }

  has(id: string): boolean {
    return existsSync(this.pathFor(id));
  }

  hasArchived(id: string): boolean {
    return existsSync(this.pathFor(id, true));
  }

  // A world still being generated: dot-prefixed, so scan() never lists or loads it.
  private stagedPathFor(id: string): string {
    return join(this.worldsDir, `.creating-${basename(this.pathFor(id))}`);
  }

  createStagedStore(id: string, retention: number): SnapshotStore {
    const staged = this.stagedPathFor(id);
    if (existsSync(this.pathFor(id)) || existsSync(staged)) {
      throw new Error(`refusing to create world "${id}": it already exists or is being created`);
    }
    this.setAsideOrphanSidecars(staged);
    return SnapshotStore.open(staged, retention);
  }

  publishStaged(id: string): void {
    const staged = this.stagedPathFor(id);
    const target = this.pathFor(id);
    if (existsSync(target)) throw new Error(`world "${id}" appeared while it was being created`);
    this.checkpoint(staged);
    this.publishBundle(staged, target);
  }

  discardStaged(id: string): void {
    const staged = this.stagedPathFor(id);
    for (const suffix of ['', ...SIDE_FILE_SUFFIXES]) rmSync(staged + suffix, { force: true });
  }

  private scan(dir: string): WorldFile[] {
    const files: WorldFile[] = [];
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return files;
    }

    for (const name of names) {
      if (name.startsWith('.')) continue;
      if (!name.endsWith(WORLD_FILE_EXTENSION)) continue;
      const id = basename(name, WORLD_FILE_EXTENSION);
      if (validateWorldId(id) === null) {
        logWarn(
          `ignoring "${join(dir, name)}": "${id}" is not a usable world id ` +
            '(lowercase letters, digits and hyphens only)',
        );
        continue;
      }
      files.push({ id, path: join(dir, name) });
    }
    return files;
  }

  list(activeId: string | null): WorldSummary[] {
    for (const file of this.scan(this.worldsDir)) {
      this.ensureThumbnail(file.id, activeId);
    }
    const summaries = this.scan(this.worldsDir).map((file) => ({
      ...readSummary(file),
      isActive: file.id === activeId,
      isArchived: false,
    }));
    return summaries.sort((a, b) => (b.newestAt ?? 0) - (a.newestAt ?? 0));
  }

  listArchived(): WorldSummary[] {
    const summaries = this.scan(this.trashDir).map((file) => {
      let archivedAt: number | undefined;
      try {
        archivedAt = statSync(file.path).mtimeMs;
      } catch {
        archivedAt = undefined;
      }
      return {
        ...readSummary(file),
        isActive: false,
        isArchived: true,
        ...(archivedAt !== undefined ? { archivedAt } : {}),
      };
    });
    return summaries.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  }

  ensureThumbnail(id: string, activeId: string | null): boolean {
    if (id === activeId) return false;
    if (!this.has(id)) return false;

    let store: SnapshotStore | null = null;
    try {
      store = SnapshotStore.open(this.pathFor(id));
      if (store.latestThumbnail() !== null) return false;

      const snapshot = store.loadLatest();
      if (snapshot === null) return false;

      const drawn = store.setLatestThumbnail(
        buildThumbnail(snapshot.cells, snapshot.worldSize),
      );
      if (drawn) logInfo(`drew a thumbnail for world "${id}"`);
      return drawn;
    } catch (error) {
      logWarn(`could not draw a thumbnail for world "${id}": ${String(error)}`);
      return false;
    } finally {
      store?.close();
    }
  }

  summaryFor(id: string, activeId: string | null): WorldSummary | null {
    if (!this.has(id)) return null;
    return {
      ...readSummary({ id, path: this.pathFor(id) }),
      isActive: id === activeId,
      isArchived: false,
    };
  }

  uniqueIdFor(name: string): string | null {
    const base = slugifyWorldName(name);
    if (base.length === 0) return null;
    const free = (id: string): boolean =>
      !this.has(id) && !this.hasArchived(id) && !existsSync(this.stagedPathFor(id));
    if (free(base)) return base;

    for (let suffix = FIRST_UNIQUE_SUFFIX; suffix <= MAX_UNIQUE_SUFFIX; suffix++) {
      const tail = `-${suffix}`;
      const candidate = base.slice(0, MAX_WORLD_ID_LENGTH - tail.length) + tail;
      if (free(candidate)) return candidate;
    }
    return null;
  }

  openStore(id: string, retention: number): SnapshotStore {
    const path = this.pathFor(id);
    if (!existsSync(path)) {
      throw new Error(`world "${id}" has no file at ${path}`);
    }
    return SnapshotStore.open(path, retention);
  }

  createStore(id: string, retention: number): SnapshotStore {
    const path = this.pathFor(id);
    if (existsSync(path)) {
      throw new Error(`refusing to create world "${id}": ${path} already exists`);
    }
    this.setAsideOrphanSidecars(path);
    return SnapshotStore.open(path, retention);
  }

  duplicate(fromId: string, toId: string): void {
    const source = this.pathFor(fromId);
    const target = this.pathFor(toId);
    if (!existsSync(source)) throw new Error(`world "${fromId}" has no file`);
    if (existsSync(target)) throw new Error(`world "${toId}" already exists`);

    this.checkpoint(source);
    this.setAsideOrphanSidecars(target);
    copyFileSync(source, target);
  }

  private checkpoint(path: string, preserveUnreadable = false): void {
    if (!existsSync(path)) return;
    let db: DatabaseConstructor.Database | null = null;
    try {
      // Writable access can discard corrupt WAL; inspect data pages read-only first.
      db = new DatabaseConstructor(path, { readonly: true, fileMustExist: true });
      const integrity = db.pragma(`quick_check(${SQLITE_MAX_INTEGRITY_ERRORS})`) as { quick_check: string }[];
      if (integrity.length !== 1 || integrity[0]!.quick_check !== 'ok') {
        if (!preserveUnreadable) throw new Error(`refusing to copy unreadable world ${path}`);
        logWarn(`preserving unreadable world ${path} without a checkpoint`);
        return;
      }
      db.close();
      db = null;
      db = new DatabaseConstructor(path);
      const result = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
      if (result.length !== 1 || result[0]!.busy !== 0) {
        throw new Error(`refusing to copy or move ${path}: its WAL checkpoint is busy`);
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (!preserveUnreadable || (code !== 'SQLITE_NOTADB' && !code?.startsWith('SQLITE_CORRUPT'))) throw error;
      logWarn(`preserving unreadable world ${path} without a checkpoint: ${String(error)}`);
    } finally {
      db?.close();
    }
  }

  archive(id: string, now: number): { archivedId: string; path: string } {
    const source = this.pathFor(id);
    if (!existsSync(source)) throw new Error(`world "${id}" has no file`);

    this.checkpoint(source, true);

    const stamp = archiveStamp(now);
    const tail = `-${stamp}`;
    let archivedId = id.slice(0, MAX_WORLD_ID_LENGTH - tail.length) + tail;
    if (existsSync(this.pathFor(archivedId, true))) archivedId = `${archivedId}-1`;

    const target = this.pathFor(archivedId, true);
    this.publishBundle(source, target);
    logInfo(`world "${id}" archived to ${target}`);
    return { archivedId, path: target };
  }

  unarchive(archivedId: string): string {
    const source = this.pathFor(archivedId, true);
    if (!existsSync(source)) throw new Error(`no archived world "${archivedId}"`);

    const restoredBase = archivedId.replace(/-\d{10,}(-\d+)?$/, '') || archivedId;
    let restoredId = restoredBase;
    if (this.has(restoredId)) {
      const unique = this.uniqueIdFor(restoredBase);
      if (unique === null) throw new Error(`no free id for "${restoredBase}"`);
      restoredId = unique;
    }

    const target = this.pathFor(restoredId);
    this.publishBundle(source, target);
    logInfo(`archived world "${archivedId}" restored as "${restoredId}"`);
    return restoredId;
  }

  purge(archivedId: string): void {
    const path = this.pathFor(archivedId, true);
    if (!existsSync(path)) throw new Error(`no archived world "${archivedId}"`);
    for (const suffix of ['', ...SIDE_FILE_SUFFIXES]) {
      rmSync(path + suffix, { force: true });
    }
    logWarn(`archived world "${archivedId}" was PURGED — ${path} no longer exists`);
  }

  // Every world-file creator calls this first: a sidecar with no main file would pair with any new
  // database, so it is set aside under a hidden name, never deleted.
  private setAsideOrphanSidecars(path: string): void {
    for (const suffix of SIDE_FILE_SUFFIXES) {
      const sidecar = path + suffix;
      if (existsSync(sidecar)) {
        renameSync(sidecar, join(dirname(sidecar), `.orphan-${randomUUID()}-${basename(sidecar)}`));
      }
    }
  }

  // Main-file existence marks a world as present. Sidecars are copied first, so the source bundle
  // stays whole until the main file moves; a crash at any point loses no WAL.
  private publishBundle(source: string, target: string): void {
    if (existsSync(target)) throw new Error(`refusing to overwrite ${target}`);
    const copied: string[] = [];
    try {
      this.setAsideOrphanSidecars(target);
      for (const suffix of SIDE_FILE_SUFFIXES) {
        if (existsSync(source + suffix)) {
          copyFileSync(source + suffix, target + suffix);
          copied.push(target + suffix);
        }
      }
      renameSync(source, target);
    } catch (error) {
      for (const sidecar of copied) {
        try {
          rmSync(sidecar, { force: true });
        } catch (cleanupError) {
          logWarn(`could not remove unpublished ${sidecar}: ${String(cleanupError)}`);
        }
      }
      throw error;
    }
    for (const suffix of SIDE_FILE_SUFFIXES) {
      try {
        rmSync(source + suffix, { force: true });
      } catch (cleanupError) {
        logWarn(`published ${target} but could not remove ${source + suffix}: ${String(cleanupError)}`);
      }
    }
  }

  adopt(sourcePath: string, preferredName: string | null): string | null {
    const absolute = resolve(sourcePath);
    if (!existsSync(absolute)) return null;

    const stored = readSummary({ id: 'adopted', path: absolute });
    const readable = stored.unreadable === undefined;
    const name = preferredName ?? (readable ? stored.name : 'adopted');

    const base = slugifyWorldName(name);
    if (base.length > 0 && (this.has(base) || this.hasArchived(base))) {
      return null;
    }

    const id = this.uniqueIdFor(name);
    if (id === null) return null;

    this.checkpoint(absolute, !readable);
    const target = this.pathFor(id);
    // Unique hidden names leave crash remnants invisible to scans and later imports.
    const staged = join(this.worldsDir, `.adopting-${randomUUID()}${WORLD_FILE_EXTENSION}`);
    try {
      copyFileSync(absolute, staged);
      if (!readable) {
        for (const suffix of SIDE_FILE_SUFFIXES) {
          if (existsSync(absolute + suffix)) copyFileSync(absolute + suffix, staged + suffix);
        }
      }
      // The copy carries the name it was imported under, as a duplicate does.
      if (readable && name !== stored.name) {
        const store = SnapshotStore.open(staged);
        try {
          store.setWorldName(name);
        } finally {
          store.close();
        }
        this.checkpoint(staged);
      }
      if (existsSync(target)) throw new Error(`world "${id}" appeared while it was being adopted`);
      this.publishBundle(staged, target);
    } catch (error) {
      for (const path of [staged, ...SIDE_FILE_SUFFIXES.map((suffix) => staged + suffix)]) {
        try {
          rmSync(path, { force: true });
        } catch (cleanupError) {
          logWarn(`could not remove failed adoption file ${path}: ${String(cleanupError)}`);
        }
      }
      throw error;
    }
    logInfo(`adopted "${absolute}" as world "${id}" ("${name}")`);
    return id;
  }

  readActive(): string | null {
    const path = join(this.worldsDir, ACTIVE_POINTER_FILE);
    let raw: string;
    try {
      raw = readFileSync(path, 'utf8').trim();
    } catch {
      return null;
    }
    if (raw.length === 0) return null;
    if (validateWorldId(raw) === null) {
      logWarn(`${path} does not name a valid world id ("${raw}"); ignoring it`);
      return null;
    }
    if (!this.has(raw)) {
      logWarn(`${path} names world "${raw}", which has no file; no world will be loaded`);
      return null;
    }
    return raw;
  }

  hasActiveSelection(): boolean {
    const path = join(this.worldsDir, ACTIVE_POINTER_FILE);
    try {
      return readFileSync(path, 'utf8').trim() !== '';
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  }

  writeActive(id: string | null): void {
    const path = join(this.worldsDir, ACTIVE_POINTER_FILE);
    const staged = join(this.worldsDir, `${ACTIVE_POINTER_FILE}-${randomUUID()}`);
    const fd = openSync(staged, 'wx');
    try {
      try {
        writeFileSync(fd, id ?? '', 'utf8');
        fsyncSync(fd);
      } catch (error) {
        try {
          closeSync(fd);
        } catch (closeError) {
          logWarn(`could not close staged pointer ${staged}: ${String(closeError)}`);
        }
        throw error;
      }
      closeSync(fd);
      renameSync(staged, path);
    } catch (error) {
      try {
        rmSync(staged, { force: true });
      } catch (cleanupError) {
        logWarn(`could not remove staged pointer ${staged}: ${String(cleanupError)}`);
      }
      throw error;
    }
  }
}
