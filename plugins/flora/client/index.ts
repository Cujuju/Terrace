import type { ClientPluginCtx, TerraceClientPlugin } from '../../../client/src/plugins/types.ts';
import {
  FLORA_CHANGES_MESSAGE,
  FLORA_CROP_CAP,
  FLORA_CROPS_MESSAGE,
  FLORA_CROP_CHANGES_MESSAGE,
  FLORA_FOREST_MESSAGE,
  FLORA_FRINGE_CAP,
  FLORA_GRASS_CAP,
  FLORA_GRASS_MESSAGE,
  FLORA_GRASS_CHANGES_MESSAGE,
  FLORA_FRINGE_MESSAGE,
  FLORA_FRINGE_CHANGES_MESSAGE,
  FLORA_STUMP_MESSAGE,
  FLORA_STUMP_CHANGES_MESSAGE,
  FLORA_PLUGIN_NAME,
  FLORA_STUMP_CAP,
  FLORA_TREE_CAP,
  fringeKey,
  parseChangesPayload,
  parseCropCells,
  parseCropChangesPayload,
  parseFringeChangesPayload,
  parseFringePayload,
  parseGrassCells,
  parseGrassChangesPayload,
  parseStumpCells,
  parseStumpChangesPayload,
  parseTreeCells,
  type FringeBySpecies,
  type FringeCell,
  type FringeSpecies,
  type TreeCell,
} from '../protocol.ts';
import { createCropModels } from './cropModels.ts';
import { cropPlacementsFor } from './cropPlacement.ts';
import { createFringeModels } from './fringeModels.ts';
import { fringePlacementsFor } from './fringePlacement.ts';
import { createGrassModels } from './grassModels.ts';
import { grassPlacementsFor } from './grassPlacement.ts';
import { createFloraModels } from './models.ts';
import { cropOccupancy, treeOccupancy } from './occupancy.ts';
import { placementsFor, supportedTreeGroundAt } from './placement.ts';
import { createStumpModels } from './stumpModels.ts';
import { stumpPlacementsFor } from './stumpPlacement.ts';
import { FloraGroundChanges, type GroundContext } from './groundChanges.ts';
import { GroundedPlants, positionOnly } from './groundedPlants.ts';
import { attachTreeSound } from './sound.ts';

interface FringePlant extends FringeCell {
  readonly species: FringeSpecies;
}

const isReed = (plant: FringePlant): boolean => plant.species === 'reed';
const isHeather = (plant: FringePlant): boolean => plant.species === 'heather';

function replacePackedPopulation<Cell extends TreeCell, Placement>(
  view: GroundedPlants<Cell, Placement>,
  ctx: GroundContext,
  payload: unknown,
  field: string,
  limit: number,
  parse: (value: unknown) => Cell[] | null,
): void {
  if (typeof payload !== 'object' || payload === null) return;
  const raw = (payload as Record<string, unknown>)[field];
  if (!Array.isArray(raw)) return;
  if (view.matchesPacked(ctx, [{ raw, limit, match: positionOnly }])) return;
  const cells = parse(raw);
  if (cells !== null) view.replace(ctx, cells);
}

function fringePlants(bySpecies: FringeBySpecies): FringePlant[] {
  return [
    ...bySpecies.reed.map((cell): FringePlant => ({ ...cell, species: 'reed' })),
    ...bySpecies.heather.map((cell): FringePlant => ({ ...cell, species: 'heather' })),
  ];
}

let disposeAttached: (() => void) | null = null;

const TREE_DRAW_OBJECTS = 4;
const CROP_DRAW_OBJECTS = 2;
const GRASS_DRAW_OBJECTS = 3;
const STUMP_DRAW_OBJECTS = 2;
const FRINGE_DRAW_OBJECTS = 4;

export const clientPlugin: TerraceClientPlugin = {
  name: FLORA_PLUGIN_NAME,

  drawBudget: TREE_DRAW_OBJECTS + CROP_DRAW_OBJECTS + GRASS_DRAW_OBJECTS +
    STUMP_DRAW_OBJECTS + FRINGE_DRAW_OBJECTS,

  attach(ctx: ClientPluginCtx): void {
    disposeAttached?.();
    const treeModels = createFloraModels();
    const cropModels = createCropModels();
    const grassModels = createGrassModels();
    const fringeModels = createFringeModels();
    const stumpModels = createStumpModels();
    const models = [treeModels, cropModels, grassModels, fringeModels, stumpModels];
    for (const model of models) ctx.layer.add(model.root);

    const trees = new GroundedPlants(treeModels, placementsFor, {
      capacity: FLORA_TREE_CAP,
      sameData: positionOnly,
      ground: new FloraGroundChanges((ground, x, y) =>
        supportedTreeGroundAt((sx, sy) => ground.drawnGroundYAt(sx, sy), x, y, ground.worldSize()),
      ),
    });
    const crops = new GroundedPlants(cropModels, cropPlacementsFor, { capacity: FLORA_CROP_CAP, sameData: positionOnly });
    const grass = new GroundedPlants(grassModels, grassPlacementsFor, { capacity: FLORA_GRASS_CAP, sameData: positionOnly });
    const fringe = new GroundedPlants(fringeModels, (plants: Iterable<FringePlant>, groundAt) =>
      fringePlacementsFor(
        Array.from(plants, (plant) => [fringeKey(plant.x, plant.y), plant.species] as const),
        groundAt,
      ),
      { capacity: FLORA_FRINGE_CAP, sameData: (a, b) => a.species === b.species },
    );
    const stumps = new GroundedPlants(stumpModels, stumpPlacementsFor, { capacity: FLORA_STUMP_CAP, sameData: positionOnly });
    const views = [trees, crops, grass, fringe, stumps];

    const unmarkPickable = [
      ctx.markPickable(treeModels.root, treeOccupancy(trees.cells, trees.heightAt), treeModels.cellOfHit),
      ctx.markPickable(cropModels.root, cropOccupancy(crops.cells, crops.heightAt, cropModels.plotReach)),
    ];

    const unsubscribeMessages = [
      ctx.onMessage(FLORA_FOREST_MESSAGE, (payload) => {
        replacePackedPopulation(trees, ctx, payload, 'trees', FLORA_TREE_CAP, parseTreeCells);
      }),
      ctx.onMessage(FLORA_CHANGES_MESSAGE, (payload) => {
        const change = parseChangesPayload(payload);
        if (change !== null) trees.change(ctx, change.grown, change.felled);
      }),
      ctx.onMessage(FLORA_CROPS_MESSAGE, (payload) => {
        replacePackedPopulation(crops, ctx, payload, 'crops', FLORA_CROP_CAP, parseCropCells);
      }),
      ctx.onMessage(FLORA_CROP_CHANGES_MESSAGE, (payload) => {
        const change = parseCropChangesPayload(payload);
        if (change !== null) crops.change(ctx, change.sprouted, change.withered);
      }),
      ctx.onMessage(FLORA_GRASS_MESSAGE, (payload) => {
        replacePackedPopulation(grass, ctx, payload, 'grass', FLORA_GRASS_CAP, parseGrassCells);
      }),
      ctx.onMessage(FLORA_GRASS_CHANGES_MESSAGE, (payload) => {
        const change = parseGrassChangesPayload(payload);
        if (change !== null) grass.change(ctx, change.sprouted, change.withered);
      }),
      ctx.onMessage(FLORA_FRINGE_MESSAGE, (payload) => {
        if (typeof payload !== 'object' || payload === null) return;
        const msg = payload as { reeds?: unknown; heather?: unknown };
        const reeds = msg.reeds ?? [];
        const heather = msg.heather ?? [];
        if (!Array.isArray(reeds) || !Array.isArray(heather)) return;
        if (
          fringe.matchesPacked(ctx, [
            { raw: reeds, limit: FLORA_FRINGE_CAP, match: isReed },
            { raw: heather, limit: FLORA_FRINGE_CAP, match: isHeather },
          ])
        ) return;
        const cells = parseFringePayload(payload);
        if (cells !== null) fringe.replace(ctx, fringePlants(cells));
      }),
      ctx.onMessage(FLORA_FRINGE_CHANGES_MESSAGE, (payload) => {
        const change = parseFringeChangesPayload(payload);
        if (change !== null) fringe.change(ctx, fringePlants(change.sprouted), change.withered);
      }),
      ctx.onMessage(FLORA_STUMP_MESSAGE, (payload) => {
        replacePackedPopulation(stumps, ctx, payload, 'stumps', FLORA_STUMP_CAP, parseStumpCells);
      }),
      ctx.onMessage(FLORA_STUMP_CHANGES_MESSAGE, (payload) => {
        const change = parseStumpChangesPayload(payload);
        if (change !== null) stumps.change(ctx, change.left, change.rotted);
      }),
    ];

    // The server skips empty snapshots, so every world reset clears all populations.
    const unsubscribeReset = ctx.onWorldReset(() => {
      for (const view of views) view.clear();
    });
    const unsubscribeTerrain = ctx.onTerrainChanged((dirty) => {
      for (const view of views) view.terrainChanged(ctx, dirty);
    });

    disposeAttached = () => {
      for (const unsubscribe of unsubscribeMessages) unsubscribe();
      for (const unmark of unmarkPickable) unmark();
      unsubscribeTerrain();
      unsubscribeReset();
      for (const view of views) view.clear();
      for (const model of models) {
        model.root.removeFromParent();
        model.dispose();
      }
    };
  },

  attachSound(ctx: ClientPluginCtx): void {
    attachTreeSound(ctx);
  },

  dispose(): void {
    disposeAttached?.();
    disposeAttached = null;
  },
};
