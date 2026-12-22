import { CELL_WORLD_SIZE, SEA_LEVEL, SNOW_LINE_HEIGHT } from '@terrace/shared';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';

const LOOK_RADIUS_WORLD_UNITS = 96;
const LOOK_STEP_WORLD_UNITS = 12;

/** Ground out of the picture still sounds, but what is on screen leads. */
const UNSEEN_SHARE = 0.3;

/** Shares of the known ground around the camera, each 0 to 1. */
export interface Surroundings {
  sea: number;
  /** Dry land below the snow line, where birds and crickets live. */
  living: number;
  land: number;
  /** Camera height over the ground straight below it, or over the sea. */
  height: number;
}

export function createSurroundings(): Surroundings {
  return { sea: 0, living: 0, land: 0, height: 0 };
}

/** Refills `out`; an unknown world reads as empty. */
export function lookAround(ctx: ClientPluginCtx, out: Surroundings): void {
  const camera = ctx.cameraPosition();
  let known = 0;
  let sea = 0;
  let living = 0;

  for (let dz = -LOOK_RADIUS_WORLD_UNITS; dz <= LOOK_RADIUS_WORLD_UNITS; dz += LOOK_STEP_WORLD_UNITS) {
    for (let dx = -LOOK_RADIUS_WORLD_UNITS; dx <= LOOK_RADIUS_WORLD_UNITS; dx += LOOK_STEP_WORLD_UNITS) {
      const reach = Math.hypot(dx, dz) / LOOK_RADIUS_WORLD_UNITS;
      if (reach >= 1) continue;
      const x = camera.x + dx;
      const z = camera.z + dz;
      const cellX = Math.round(x / CELL_WORLD_SIZE);
      const cellY = Math.round(z / CELL_WORLD_SIZE);
      if (!ctx.revealedAt(cellX, cellY)) continue;
      const height = ctx.terrainSampleAt(cellX, cellY);
      if (height === null) continue;

      const seen = ctx.isSphereInView?.(x, 0, z, LOOK_STEP_WORLD_UNITS / 2) ?? true;
      const weight = (1 - reach) * (seen ? 1 : UNSEEN_SHARE);
      known += weight;
      if (height <= SEA_LEVEL) sea += weight;
      else if (height < SNOW_LINE_HEIGHT) living += weight;
    }
  }

  out.sea = known > 0 ? sea / known : 0;
  out.living = known > 0 ? living / known : 0;
  out.land = known > 0 ? 1 - out.sea : 0;

  const below = ctx.drawnGroundYAt(camera.x / CELL_WORLD_SIZE, camera.z / CELL_WORLD_SIZE);
  out.height = Math.max(0, camera.y - Math.max(0, below ?? 0));
}
