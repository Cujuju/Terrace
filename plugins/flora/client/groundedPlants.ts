import { treeCellOf, treeKey, type TreeCell } from '../protocol.ts';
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

export const positionOnly = (): boolean => true;

export class GroundedPlants<Cell extends TreeCell, Placement> {
  private readonly standing = new Map<number, Cell>();
  // Reused per replace so comparing a snapshot allocates no map.
  private readonly incoming = new Map<number, Cell>();
  // Models hold exactly standing. A failed or overflowing write clears it until a full rebuild or clear.
  private synced = true;

  private readonly models: PlantModels<Placement>;
  private readonly place: (cells: Iterable<Cell>, groundAt: GroundLookup) => PlacementResult<Placement>;
  private readonly capacity: number;
  private readonly sameData: (a: Cell, b: Cell) => boolean;
  private readonly ground: FloraGroundChanges;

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
  }

  get cells(): ReadonlyMap<number, Cell> {
    return this.standing;
  }

  readonly heightAt = (x: number, y: number): number | null => this.ground.heightAt(x, y);

  replace(ctx: GroundContext, cells: Iterable<Cell>): void {
    const incoming = this.incoming;
    for (const cell of cells) incoming.set(treeKey(cell.x, cell.y), cell);
    try {
      if (this.matchesStanding()) return;
      this.write(true, () => {
        this.standing.clear();
        this.ground.clear();
        for (const [key, cell] of incoming) this.standing.set(key, cell);
        this.models.apply(this.place(this.standing.values(), (x, y) => this.ground.sample(ctx, x, y)).placements);
      });
    } finally {
      incoming.clear();
    }
  }

  change(ctx: GroundContext, added: readonly Cell[], removed: readonly TreeCell[]): void {
    if (added.length === 0 && removed.length === 0) return;
    this.write(false, () => {
      for (const cell of removed) {
        const key = treeKey(cell.x, cell.y);
        this.standing.delete(key);
        this.ground.delete(key);
      }
      const updated = new Map<number, Cell>();
      for (const cell of added) {
        const key = treeKey(cell.x, cell.y);
        this.standing.set(key, cell);
        updated.set(key, cell);
      }
      const result = this.place(updated.values(), (x, y) => this.ground.sample(ctx, x, y));
      this.models.applyDelta(result.placements, [...removed, ...result.pendingCells.map(treeCellOf)]);
    });
  }

  terrainChanged(ctx: GroundContext, dirty: ReadonlySet<number>): void {
    // Sampling rewrites cached ground before models see it, so a throw leaves them behind.
    this.write(false, () => {
      const changed = this.ground.invalidate(ctx, dirty);
      if (changed.length === 0) return;
      const cells = changed.map((key) => this.standing.get(key)!);
      const result = this.place(cells, this.heightAt);
      this.models.applyDelta(result.placements, result.pendingCells.map(treeCellOf));
    });
  }

  clear(): void {
    this.write(true, () => {
      this.standing.clear();
      this.ground.clear();
      this.models.apply([]);
    });
  }

  // Only a completed full write can restore sync; a throw leaves it cleared.
  private write(full: boolean, mutate: () => void): void {
    const synced = full || this.synced;
    this.synced = false;
    mutate();
    this.synced = synced && this.standing.size <= this.capacity;
  }

  // Equal contents show the same plants whatever their order; ground stays current via terrainChanged.
  private matchesStanding(): boolean {
    if (!this.synced || this.incoming.size !== this.standing.size) return false;
    for (const [key, cell] of this.incoming) {
      const current = this.standing.get(key);
      if (current === undefined || !this.sameData(current, cell)) return false;
    }
    return true;
  }
}
