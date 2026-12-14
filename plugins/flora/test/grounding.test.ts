import { CHUNK_SIZE, CELL_WORLD_SIZE, DRAWN_GROUND_CELL_CENTRE, isFarmlandPlot } from '@terrace/shared';
import { describe, expect, it } from 'vitest';
import { CROP_PLOT_TREAD_RING_CELLS, FLORA_CROP_CAP, FLORA_TREE_CAP, treeKey, type TreeCell } from '../protocol.ts';
import { CropField } from '../server/crops.ts';
import { cropPlacementsFor } from '../client/cropPlacement.ts';
import type { CropPlacement } from '../client/cropModels.ts';
import { FloraGroundChanges, type GroundContext } from '../client/groundChanges.ts';
import { GroundedPlants, positionOnly } from '../client/groundedPlants.ts';
import { TRUNK_BOTTOM_RADIUS, type TreePlacement } from '../client/models.ts';
import { placementsFor, supportedTreeGroundAt } from '../client/placement.ts';
import { treeVariation } from '../protocol.ts';

function recordingModels<Placement>() {
  const replacements: Array<readonly Placement[]> = [];
  const changes: Array<{ placed: readonly Placement[]; removed: readonly TreeCell[] }> = [];
  return {
    replacements,
    changes,
    apply(placed: readonly Placement[]): void { replacements.push(placed); },
    applyDelta(placed: readonly Placement[], removed: readonly TreeCell[]): void {
      changes.push({ placed, removed });
    },
  };
}

describe('flora grounding dependencies', () => {
  it('retries only affected support once, then forgets removed and reset plants', () => {
    const models = recordingModels<CropPlacement>();
    const plants = new GroundedPlants(models, cropPlacementsFor, { capacity: FLORA_CROP_CAP, sameData: positionOnly });
    const edgeCell = { x: CHUNK_SIZE - 1, y: CHUNK_SIZE - 1 };
    const farCell = { x: CHUNK_SIZE * 2 + 4, y: CHUNK_SIZE * 2 + 4 };
    let height: number | null = null;
    let reads = 0;
    const ctx: GroundContext = {
      worldSize: () => CHUNK_SIZE * 4,
      drawnGroundYAt: (x) => { reads++; return x === edgeCell.x ? height : 2; },
    };
    plants.replace(ctx, [edgeCell, farCell]);
    expect(models.replacements[0]).toHaveLength(1);
    reads = 0;
    plants.terrainChanged(ctx, new Set([15]));
    expect(reads).toBe(0);
    expect(models.changes).toHaveLength(0);

    height = 2;
    plants.terrainChanged(ctx, new Set([1]));
    expect(reads).toBe(1);
    expect(models.changes).toHaveLength(1);
    expect(models.changes[0]?.placed[0]).toMatchObject({ cellX: edgeCell.x, cellY: edgeCell.y });

    reads = 0;
    plants.terrainChanged(ctx, new Set([0, 1, 4, 5]));
    expect(reads).toBe(1);
    expect(models.changes).toHaveLength(1);
    height = null;
    plants.terrainChanged(ctx, new Set([0]));
    expect(models.changes[1]).toEqual({ placed: [], removed: [edgeCell] });

    plants.change(ctx, [], [edgeCell]);
    reads = 0;
    plants.terrainChanged(ctx, new Set([0, 1, 4, 5]));
    expect(reads).toBe(0);
    plants.clear();
    plants.terrainChanged(ctx, new Set([10]));
    expect(reads).toBe(0);
    expect(plants.cells.size).toBe(0);
  });

  it('samples only a delta and reuses the resolved tree support for placement', () => {
    const models = recordingModels<TreePlacement>();
    const ground = new FloraGroundChanges((ctx, x, y) =>
      supportedTreeGroundAt(ctx.drawnGroundYAt, x, y, ctx.worldSize()),
    );
    const plants = new GroundedPlants(models, placementsFor, { capacity: FLORA_TREE_CAP, sameData: positionOnly, ground });
    let height = 2;
    let reads = 0;
    const ctx: GroundContext = {
      worldSize: () => CHUNK_SIZE * 8,
      drawnGroundYAt: () => { reads++; return height; },
    };
    plants.replace(ctx, [{ x: 20, y: 20 }, { x: 80, y: 80 }]);
    reads = 0;
    plants.change(ctx, [{ x: 40, y: 40 }], []);
    expect(reads).toBe(5);
    expect(models.replacements).toHaveLength(1);
    height = 3;
    reads = 0;
    plants.terrainChanged(ctx, new Set([9]));
    expect(reads).toBe(5);
    expect(models.changes[1]?.placed).toHaveLength(1);
    expect(models.changes[1]?.placed[0]).toMatchObject({ cellX: 20, cellY: 20, groundY: 3 });
    expect(plants.heightAt(20, 20)).toBe(3);
  });

  it('updates dependencies when a previously blocked support probe becomes available', () => {
    let known = false;
    let reads = 0;
    const ground = new FloraGroundChanges((ctx, x, y) => {
      const first = ctx.drawnGroundYAt(x, y);
      return first === null ? null : ctx.drawnGroundYAt(x + CHUNK_SIZE, y);
    });
    const ctx: GroundContext = {
      worldSize: () => CHUNK_SIZE * 4,
      drawnGroundYAt: () => { reads++; return known ? 2 : null; },
    };
    ground.sample(ctx, 4, 4);
    known = true;
    expect(ground.invalidate(ctx, new Set([0]))).toEqual([treeKey(4, 4)]);
    reads = 0;
    ground.invalidate(ctx, new Set([1]));
    expect(reads).toBe(2);
  });
});

interface SpeciesCell extends TreeCell {
  readonly species: string;
}

function placeSpecies(cells: Iterable<SpeciesCell>, groundAt: (x: number, y: number) => number | null) {
  const placements: Array<SpeciesCell & { groundY: number }> = [];
  const pendingCells: number[] = [];
  for (const cell of cells) {
    const groundY = groundAt(cell.x, cell.y);
    if (groundY === null) pendingCells.push(treeKey(cell.x, cell.y));
    else placements.push({ ...cell, groundY });
  }
  return { placements, pendingCells };
}

describe('full replace equivalence', () => {
  const reed = (x: number, y: number): SpeciesCell => ({ x, y, species: 'reed' });
  const heather = (x: number, y: number): SpeciesCell => ({ x, y, species: 'heather' });

  function setup(capacity = 8) {
    const models = recordingModels<SpeciesCell & { groundY: number }>();
    const plants = new GroundedPlants(models, placeSpecies, {
      capacity,
      sameData: (a, b) => a.species === b.species,
    });
    const known = new Set<number>();
    for (let i = 0; i < 16; i++) known.add(treeKey(i, i));
    let reads = 0;
    const ctx: GroundContext = {
      worldSize: () => CHUNK_SIZE * 4,
      drawnGroundYAt: (x, y) => {
        reads++;
        return known.has(treeKey(Math.round(x), Math.round(y))) ? 2 : null;
      },
    };
    const rebuilds = () => models.replacements.length;
    return { models, plants, ctx, known, rebuilds, reads: () => reads };
  }

  it('skips contents equal to standing including deltas, in any order', () => {
    const { models, plants, ctx, reads, rebuilds } = setup();
    plants.replace(ctx, [reed(1, 1), heather(2, 2)]);
    plants.change(ctx, [reed(3, 3)], [heather(2, 2)]);
    const before = reads();
    plants.replace(ctx, [reed(3, 3), reed(1, 1)]);
    expect(reads()).toBe(before);
    expect(rebuilds()).toBe(1);
    expect(models.changes).toHaveLength(1);
  });

  it('keeps the last duplicate and rebuilds when data or position differs', () => {
    const { models, plants, ctx, rebuilds } = setup();
    plants.replace(ctx, [reed(1, 1), heather(1, 1), reed(2, 2)]);
    expect(plants.cells.get(treeKey(1, 1))).toEqual(heather(1, 1));
    plants.replace(ctx, [reed(1, 1), reed(2, 2), heather(1, 1)]);
    expect(rebuilds()).toBe(1);
    plants.replace(ctx, [reed(1, 1), reed(2, 2)]);
    plants.replace(ctx, [reed(1, 1), reed(3, 3)]);
    expect(rebuilds()).toBe(3);
    expect(models.replacements[2]?.map((p) => p.x)).toEqual([1, 3]);
  });

  it('rebuilds after a reset', () => {
    const { plants, ctx, rebuilds } = setup();
    plants.replace(ctx, [reed(1, 1)]);
    plants.clear();
    plants.replace(ctx, [reed(1, 1)]);
    expect(rebuilds()).toBe(3);
  });

  it('stays unsynced after a failed replace despite later successful deltas', () => {
    const { models, plants, ctx, rebuilds } = setup();
    plants.replace(ctx, [reed(1, 1)]);
    const apply = models.apply;
    models.apply = () => { throw new Error('upload failed'); };
    expect(() => plants.replace(ctx, [reed(2, 2)])).toThrow();
    models.apply = apply;
    plants.change(ctx, [reed(3, 3)], []);
    plants.terrainChanged(ctx, new Set([0]));
    plants.replace(ctx, [reed(2, 2), reed(3, 3)]);
    expect(rebuilds()).toBe(2);
    plants.replace(ctx, [reed(3, 3), reed(2, 2)]);
    expect(rebuilds()).toBe(2);
  });

  it('stays unsynced after overflow even once deltas shrink back to capacity', () => {
    const { plants, ctx, rebuilds } = setup(1);
    plants.replace(ctx, [reed(1, 1), reed(2, 2)]);
    plants.replace(ctx, [reed(2, 2), reed(1, 1)]);
    expect(rebuilds()).toBe(2);
    plants.change(ctx, [], [reed(2, 2)]);
    plants.replace(ctx, [reed(1, 1)]);
    plants.replace(ctx, [reed(1, 1)]);
    expect(rebuilds()).toBe(3);
  });

  it('leaves a skipped pending plant to its terrain invalidation', () => {
    const { models, plants, ctx, known, rebuilds } = setup();
    const pending = reed(CHUNK_SIZE + 1, CHUNK_SIZE + 1);
    plants.replace(ctx, [reed(1, 1), pending]);
    expect(models.replacements[0]).toHaveLength(1);
    plants.replace(ctx, [pending, reed(1, 1)]);
    expect(rebuilds()).toBe(1);
    known.add(treeKey(pending.x, pending.y));
    plants.terrainChanged(ctx, new Set([5]));
    expect(models.changes.at(-1)?.placed).toEqual([{ ...pending, groundY: 2 }]);
  });

  it('clears staged entries if the incoming iterable throws mid-iteration', () => {
    const { plants, ctx, rebuilds } = setup();
    plants.replace(ctx, [reed(1, 1)]);
    function* failing(): Generator<SpeciesCell> {
      yield reed(2, 2);
      throw new Error('bad iterable');
    }
    expect(() => plants.replace(ctx, failing())).toThrow('bad iterable');
    plants.replace(ctx, [reed(1, 1)]);
    expect(rebuilds()).toBe(1);
    expect(plants.cells.has(treeKey(2, 2))).toBe(false);
  });

  it('recovers plants that arrived before terrain (worldSize 0) on terrainChanged and replace', () => {
    const { models, plants, known, rebuilds } = setup();
    let worldSize = 0;
    const ctx: GroundContext = {
      worldSize: () => worldSize,
      drawnGroundYAt: (x, y) =>
        worldSize > 0 && known.has(treeKey(Math.round(x), Math.round(y))) ? 2 : null,
    };
    const far = reed(CHUNK_SIZE + 1, CHUNK_SIZE + 1);
    known.add(treeKey(far.x, far.y));
    plants.replace(ctx, [far]);
    expect(models.replacements[0]).toHaveLength(0);
    // Still unsynced at worldSize 0: keepalive cannot skip once terrain size is known.
    worldSize = CHUNK_SIZE * 4;
    plants.terrainChanged(ctx, new Set([5]));
    expect(rebuilds()).toBe(2);
    expect(models.replacements[1]).toEqual([{ ...far, groundY: 2 }]);
    // Now synced at the real world size: identical keepalive skips.
    plants.replace(ctx, [far]);
    expect(rebuilds()).toBe(2);
  });

  it('matchesPacked skips unchanged wire arrays without allocation and rejects mismatches/duplicates', () => {
    const { plants, ctx, rebuilds } = setup();
    const isReed = (c: SpeciesCell) => c.species === 'reed';
    const isHeather = (c: SpeciesCell) => c.species === 'heather';
    plants.replace(ctx, [reed(1, 1), heather(2, 2)]);
    expect(rebuilds()).toBe(1);

    // Out of order + malformed pairs skipped + same-species duplicate matches exact standing set.
    expect(
      plants.matchesPacked(ctx, [
        { raw: [-1, 0, 1, 1, 1, 1], limit: 8, match: isReed },
        { raw: [2, 2, 'bad', 3], limit: 8, match: isHeather },
      ]),
    ).toBe(true);

    // Duplicate of one cell cannot satisfy a missing second cell.
    expect(
      plants.matchesPacked(ctx, [
        { raw: [1, 1, 1, 1], limit: 8, match: isReed },
      ]),
    ).toBe(false);

    // Species change or cross-species duplicate returns false so replace handles last-wins.
    expect(
      plants.matchesPacked(ctx, [
        { raw: [1, 1, 2, 2], limit: 8, match: isReed },
        { raw: [2, 2], limit: 8, match: isHeather },
      ]),
    ).toBe(false);
  });
});

describe('tree support at rendered world edges', () => {
  it('admits trunks inside edge cells and rejects trunks extending beyond either side', () => {
    const size = CHUNK_SIZE * 4;
    for (const cell of [{ x: 20, y: 0 }, { x: 0, y: 20 }, { x: 20, y: size - 1 }, { x: size - 1, y: 20 }]) {
      const radius = TRUNK_BOTTOM_RADIUS * treeVariation(cell.x, cell.y).scale / CELL_WORLD_SIZE;
      const expected = radius <= DRAWN_GROUND_CELL_CENTRE ? 2 : null;
      expect(supportedTreeGroundAt(() => 2, cell.x, cell.y, size)).toBe(expected);
    }
    expect(supportedTreeGroundAt(() => 2, -1, 20, size)).toBeNull();
    expect(supportedTreeGroundAt(() => 2, size, 20, size)).toBeNull();
    expect(supportedTreeGroundAt((x) => x < 20 ? 1 : 2, 20, 20, size)).toBeNull();
  });
});

describe('crop sweep commit', () => {
  it('revalidates full neighbor eligibility before committing staged plots', () => {
    const size = CHUNK_SIZE * 2;
    let changed = false;
    const world = {
      worldSize: size,
      chunksPerEdge: size / CHUNK_SIZE,
      isCellUnlocked: () => true,
      isChunkUnlocked: () => true,
      heightAt: (x: number, y: number) => x === 0 ? -16 : changed && x === 3 && y === 5 ? 64 : 48,
    };
    const field = new CropField();
    expect(isFarmlandPlot(world, 2, 5, CROP_PLOT_TREAD_RING_CELLS)).toBe(true);
    field.advance(world, () => false, 1);
    changed = true;
    field.reactToEdit(3, 5);
    expect(isFarmlandPlot(world, 2, 5, CROP_PLOT_TREAD_RING_CELLS)).toBe(false);
    const result = field.advance(world, () => false, 3);
    expect(field.has(2, 5)).toBe(false);
    expect(result?.sprouted).not.toContainEqual({ x: 2, y: 5 });
  });
});
