import { CELL_WORLD_SIZE } from '@terrace/shared';
import type { ClientPluginCtx, WorldPosition } from '../types.ts';

/** Where a cell's ground is drawn; null while that ground is not. */
export function groundPlace(ctx: ClientPluginCtx, cellX: number, cellY: number): WorldPosition | null {
  const y = ctx.drawnGroundYAt(cellX, cellY);
  return y === null ? null : { x: cellX * CELL_WORLD_SIZE, y, z: cellY * CELL_WORLD_SIZE };
}

/** The one of a batch heard loudest, so a batch makes one sound. */
export function nearestPlace(
  ctx: ClientPluginCtx,
  cells: readonly { readonly x: number; readonly y: number }[],
): WorldPosition | null {
  const camera = ctx.cameraPosition();
  let nearest: { readonly x: number; readonly y: number } | null = null;
  let nearestDistance = Infinity;
  for (const cell of cells) {
    const distance = Math.hypot(cell.x * CELL_WORLD_SIZE - camera.x, cell.y * CELL_WORLD_SIZE - camera.z);
    if (distance >= nearestDistance) continue;
    nearest = cell;
    nearestDistance = distance;
  }
  return nearest === null ? null : groundPlace(ctx, nearest.x, nearest.y);
}
