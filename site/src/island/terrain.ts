import { bandLevelHeight, createHeightmap, type Heightmap } from '@terrace/shared';
import islandUrl from '../assets/frostwick.bands?url';

/** One signed byte per cell, the cell's band, deflated. A test world from the game's repo. */
export async function loadIsland(): Promise<Heightmap> {
  const response = await fetch(islandUrl);
  if (!response.ok || response.body === null) throw new Error(`Island file: HTTP ${response.status}`);
  const inflated = response.body.pipeThrough(new DecompressionStream('deflate'));
  const bands = new Int8Array(await new Response(inflated).arrayBuffer());
  const map = createHeightmap(Math.sqrt(bands.length));
  bands.forEach((band, i) => {
    map.cells[i] = bandLevelHeight(band);
  });
  return map;
}
