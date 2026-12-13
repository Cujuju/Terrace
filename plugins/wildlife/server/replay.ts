import type { Player, WorldApi } from '../../../server/src/plugins/types.ts';
import {
  BIRDS_PER_FLOCK_MIN, isWildlifeSpecies, roundBroadcastCell, MAX_BIRDS_ALOFT, WILDLIFE_POPULATION_CAP,
} from '../protocol.ts';
import { emptySpeciesCounts } from './census.ts';
import { stockReplayFlocks } from './flocks.ts';
import { stockReplayPopulation } from './population.ts';

export interface ReplayPopulation {
  counts: ReturnType<typeof emptySpeciesCounts>;
  total: number;
  birds: number;
  visible(x: number, y: number): boolean;
}

export function setReplayPopulation(world: WorldApi, player: Player, payload: unknown): ReplayPopulation {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('Expected wildlife counts by species');
  }
  const counts = emptySpeciesCounts();
  let total = 0;
  let birds = 0;
  for (const [species, count] of Object.entries(payload)) {
    if (!isWildlifeSpecies(species)) throw new Error(`Unknown species: ${species}`);
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw new Error(`Expected a non-negative integer for ${species}`);
    }
    if (species === 'bird') {
      birds = count;
    } else {
      counts[species] = count;
      total += count;
    }
  }
  if (total > WILDLIFE_POPULATION_CAP) throw new Error(`Wildlife cap is ${WILDLIFE_POPULATION_CAP}`);
  if (birds !== 0 && (birds < BIRDS_PER_FLOCK_MIN || birds > MAX_BIRDS_ALOFT)) {
    throw new Error(`Expected zero or ${BIRDS_PER_FLOCK_MIN}–${MAX_BIRDS_ALOFT} birds`);
  }
  // Match the coordinates the host filters when broadcasting wildlife.
  const visible = (x: number, y: number) => world.isCellVisibleTo(
    player.id, roundBroadcastCell(x, world.worldSize), roundBroadcastCell(y, world.worldSize),
  );
  const population = { counts, total, birds, visible };
  stockReplayPopulation(world, population);
  stockReplayFlocks(world, birds);
  return population;
}
