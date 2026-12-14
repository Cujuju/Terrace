import { isCellCoordinate, treeCellOf, treeKey, type TreeCell } from '../protocol.ts';
import { FloraGroundChanges, type GroundContext } from './groundChanges.ts';
import type { GroundLookup } from './placement.ts';

interface PlacementResult<Placement> {
  readonly placements: Placement[];
  readonly pendingCells: number[];
}

interface PlantModels<Placement> {
  apply(placements: readonly Placement[]): void;
  applyDelta(placements: readonly Placement[], removed: readonly TreeCell[]): void;
}

export interface GroundedPlantsOptions<Cell> {
  // Models drop placements past this count.
  readonly capacity: number;
  // Compares what a cell carries beyond its position; treeKey already identifies the position.
  readonly sameData: (a: Cell, b: Cell) => boolean;
  readonly ground?: FloraGroundChanges;
}

export interface PackedPlantGroup<Cell> {
  readonly raw: readonly unknown[];
  readonly limit: number;
  readonly match: (current: Cell) => boolean;
}

interface StandingEntry<Cell> {
  cell: Cell;
  gen: number;
}

const MAX_COMPARE_GEN = 0x7fffffff;

export const positionOnly = (): boolean => true;

export class GroundedPlants<Cell extends TreeCell, Placement> {
  private readonly entries = new Map<number, StandingEntry<Cell>>();
  // Reused per replace so comparing a snapshot allocates no map.
  private readonly incoming = new Map<number, Cell>();
  // Models hold exactly standing indexed at sampledWorldSize. A throw, overflow, or pre-terrain write clears it.
  private synced = true;
  private sampledWorldSize = 0;
  private compareGen = 0;

  private readonly models: PlantModels<Placement>;
  private readonly place: (cells: Iterable<Cell>, groundAt: GroundLookup) => PlacementResult<Placement>;
  private readonly capacity: number;
  private readonly sameData: (a: Cell, b: Cell) => boolean;
  private readonly ground: FloraGroundChanges;
  private readonly cellsView: ReadonlyMap<number, Cell>;

  constructor(
    models: PlantModels<Placement>,
    place: (cells: Iterable<Cell>, groundAt: GroundLookup) => PlacementResult<Placement>,
    options: GroundedPlantsOptions<Cell>,
  ) {
    this.models = models;
    this.place = place;
    this.capacity = options.capacity;
    this.sameData = options.sameData;
    this.ground = options.ground ?? new FloraGroundChanges();
    const entries = this.entries;
    this.cellsView = {
      get size(): number { return entries.size; },
      get(key: number): Cell | undefined { return entries.get(key)?.cell; },
      has(key: number): boolean { return entries.has(key); },
      keys(): MapIterator<number> { return entries.keys(); },
      *values(): MapIterator<Cell> { for (const entry of entries.values()) yield entry.cell; },
      *entries(): MapIterator<[number, Cell]> {
        for (const [key, entry] of entries) yield [key, entry.cell];
      },
      forEach(cb: (value: Cell, key: number, map: ReadonlyMap<number, Cell>) => void, thisArg?: unknown): void {
        for (const [key, entry] of entries) cb.call(thisArg, entry.cell, key, this);
      },
      [Symbol.iterator](): MapIterator<[number, Cell]> {
        return this.entries();
      },
    };
  }

  get cells(): ReadonlyMap<number, Cell> {
    return this.cellsView;
  }

  readonly heightAt = (x: number, y: number): number | null => this.ground.heightAt(x, y);

  /** Zero-allocation check against packed wire arrays; returns false conservatively on any conflict or unsynced state. */
  matchesPacked(ctx: GroundContext, groups: readonly PackedPlantGroup<Cell>[]): boolean {
    if (!this.synced) return false;
    const expectedCount = this.entries.size;
    if (expectedCount > 0 && ctx.worldSize() !== this.sampledWorldSize) return false;

    if (this.compareGen >= MAX_COMPARE_GEN) {
      this.compareGen = 0;
      for (const entry of this.entries.values()) entry.gen = 0;
    }
    const gen = ++this.compareGen;
    let uniqueMatched = 0;

    for (const group of groups) {
      const raw = group.raw;
      const limit = group.limit;
      const match = group.match;
      let accepted = 0;
      for (let i = 0; i + 1 < raw.length; i += 2) {
        if (accepted >= limit) break;
        const x = raw[i];
        const y = raw[i + 1];
        if (!isCellCoordinate(x) || !isCellCoordinate(y)) continue;
        accepted++;
        const entry = this.entries.get(treeKey(x, y));
        if (entry === undefined || !match(entry.cell)) return false;
        if (entry.gen !== gen) {
          entry.gen = gen;
          uniqueMatched++;
        }
      }
    }
    return uniqueMatched === expectedCount;
  }

  replace(ctx: GroundContext, cells: Iterable<Cell>): void {
    const incoming = this.incoming;
    try {
      for (const cell of cells) incoming.set(treeKey(cell.x, cell.y), cell);
      if (this.matchesStanding(ctx)) return;
      const size = ctx.worldSize();
      this.write(true, size, () => {
        this.entries.clear();
        this.ground.clear();
        this.sampledWorldSize = size;
        for (const [key, cell] of incoming) this.entries.set(key, { cell, gen: 0 });
        this.models.apply(
          this.place(this.cellsView.values(), (x, y) => this.ground.sample(ctx, x, y)).placements,
        );
      });
    } finally {
      incoming.clear();
    }
  }

  change(ctx: GroundContext, added: readonly Cell[], removed: readonly TreeCell[]): void {
    if (added.length === 0 && removed.length === 0) return;
    const wasEmpty = this.entries.size === 0;
    const size = ctx.worldSize();
    this.write(false, size, () => {
      if (wasEmpty && size > 0) this.sampledWorldSize = size;
      for (const cell of removed) {
        const key = treeKey(cell.x, cell.y);
        this.entries.delete(key);
        this.ground.delete(key);
      }
      const updated = new Map<number, Cell>();
      for (const cell of added) {
        const key = treeKey(cell.x, cell.y);
        const existing = this.entries.get(key);
        if (existing !== undefined) existing.cell = cell;
        else this.entries.set(key, { cell, gen: 0 });
        updated.set(key, cell);
      }
      const result = this.place(updated.values(), (x, y) => this.ground.sample(ctx, x, y));
      this.models.applyDelta(result.placements, [...removed, ...result.pendingCells.map(treeCellOf)]);
    });
  }

  terrainChanged(ctx: GroundContext, dirty: ReadonlySet<number>): void {
    const size = ctx.worldSize();
    if (this.entries.size > 0 && size > 0 && size !== this.sampledWorldSize) {
      // Messages preceded the first chunk publication or world size changed; rebuild chunk dependencies.
      this.write(true, size, () => {
        this.ground.clear();
        this.sampledWorldSize = size;
        this.models.apply(
          this.place(this.cellsView.values(), (x, y) => this.ground.sample(ctx, x, y)).placements,
        );
      });
      return;
    }
    // Sampling rewrites cached ground before models see it, so a throw leaves them behind.
    this.write(false, size, () => {
      const changed = this.ground.invalidate(ctx, dirty);
      if (changed.length === 0) return;
      const cells = changed.map((key) => this.entries.get(key)!.cell);
      const result = this.place(cells, this.heightAt);
      this.models.applyDelta(result.placements, result.pendingCells.map(treeCellOf));
    });
  }

  clear(): void {
    this.write(true, 0, () => {
      this.entries.clear();
      this.ground.clear();
      this.sampledWorldSize = 0;
      this.models.apply([]);
    });
  }

  // Only a completed full write can restore sync; a throw, overflow, or unindexed world leaves it cleared.
  private write(full: boolean, worldSize: number, mutate: () => void): void {
    const synced = full || this.synced;
    this.synced = false;
    mutate();
    const indexed = this.entries.size === 0 || (this.sampledWorldSize > 0 && worldSize === this.sampledWorldSize);
    this.synced = synced && indexed && this.entries.size <= this.capacity;
  }

  // Equal contents show the same plants whatever their order; ground stays current via terrainChanged.
  private matchesStanding(ctx: GroundContext): boolean {
    if (!this.synced || this.incoming.size !== this.entries.size) return false;
    if (this.entries.size > 0 && ctx.worldSize() !== this.sampledWorldSize) return false;
    for (const [key, cell] of this.incoming) {
      const current = this.entries.get(key);
      if (current === undefined || !this.sameData(current.cell, cell)) return false;
    }
    return true;
  }
}
