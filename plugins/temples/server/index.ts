import { cellCentre, chunkIndex, chunkIndexOfCell, type CellDiff } from '@terrace/shared';
import type {
  PersistenceSlice,
  Player,
  TerracePlugin,
  WorldApi,
} from '../../../server/src/plugins/types.ts';
import {
  TEMPLES_PLUGIN_NAME,
  TEMPLE_PLACE_MESSAGE,
  TEMPLE_REFUSED_GROUND,
  TEMPLE_REFUSED_MESSAGE,
  TEMPLE_REFUSED_NO_SETTLERS,
  TEMPLE_REFUSED_STANDING,
  TEMPLE_REMOVE_MESSAGE,
  TEMPLE_REPLACE_MESSAGE,
  TEMPLE_STATE_MESSAGE,
  TEMPLE_SURVEY_RADIUS_CELLS,
  packTemple,
  packTempleRefusal,
  templeDoorCell,
  templeFootprintCells,
  parseTemplePlacePayload,
  type TempleCell,
} from '../protocol.ts';
import { isTempleSite } from './suitability.ts';
import {
  cancelTempleSettlerCheck,
  invalidateTempleSettlerCheck,
  loadPilgrimsBridge,
  templeCanSettle,
  type SettlerSiteCheckStatus,
} from './pilgrims-bridge.ts';
import {
  loadStructuresBridge,
  reserveStructureGround,
} from './structures-bridge.ts';

let temple: TempleCell | null = null;

let restoredTemple: TempleCell | null = null;

interface PlacementIntent {
  readonly cell: TempleCell;
  readonly replaceExisting: boolean;
}

// One pending intent per player; one authoritative site evaluation per simulation tick.
const pendingPlacements = new Map<string, PlacementIntent>();

function queuePlacement(playerId: string, payload: unknown, replaceExisting = false): void {
  const cell = parseTemplePlacePayload(payload);
  if (cell !== null) pendingPlacements.set(playerId, { cell, replaceExisting });
}

function advancePlacement(world: WorldApi): void {
  const next = pendingPlacements.entries().next();
  if (next.done) return;
  const [playerId, intent] = next.value;
  if (!world.players().some((player) => player.id === playerId)) {
    pendingPlacements.delete(playerId);
    cancelTempleSettlerCheck();
    return;
  }
  const settled = placeTemple(world, playerId, intent.cell, intent.replaceExisting);
  if (settled) pendingPlacements.delete(playerId);
}

function broadcastState(world: WorldApi, onlyPlayerId?: string): void {
  world.broadcastVisible(
    TEMPLE_STATE_MESSAGE,
    temple === null ? [] : [temple],
    (cell) => cell,
    (visible) => ({ temple: packTemple(visible[0] ?? null) }),
    onlyPlayerId === undefined ? undefined : { onlyPlayerId },
  );
}

function refuse(world: WorldApi, playerId: string, cell: TempleCell, reason: number): void {
  world.sendTo(playerId, TEMPLE_REFUSED_MESSAGE, {
    refused: packTempleRefusal({ x: cell.x, y: cell.y, reason }),
  });
}

function publishClaim(): void {
  reserveStructureGround(temple === null ? [] : templeFootprintCells(temple));
}

/** Returns true when placement resolved (accepted or refused); false while still pending across ticks. */
function placeTemple(world: WorldApi, playerId: string, cell: TempleCell, replaceExisting: boolean): boolean {
  if (temple !== null && !replaceExisting) {
    refuse(world, playerId, cell, TEMPLE_REFUSED_STANDING);
    return true;
  }
  if (temple !== null && temple.x === cell.x && temple.y === cell.y) {
    broadcastState(world, playerId);
    return true;
  }
  if (!isTempleSite(world, cell.x, cell.y)) {
    refuse(world, playerId, cell, TEMPLE_REFUSED_GROUND);
    return true;
  }

  let canSettle: SettlerSiteCheckStatus;
  reserveStructureGround(templeFootprintCells(cell));
  try {
    canSettle = templeCanSettle(world, settlerSite(cell));
  } finally {
    publishClaim();
  }
  if (canSettle === 'pending') return false;
  if (canSettle === 'unreachable') {
    refuse(world, playerId, cell, TEMPLE_REFUSED_NO_SETTLERS);
    return true;
  }

  const previous = temple;
  temple = cell;
  publishClaim();
  broadcastState(world);
  if (previous !== null) {
    world.emitEvent('fallen', { x: previous.x, y: previous.y, cause: 'razed' });
  }
  world.emitEvent('raised', { x: cell.x, y: cell.y });
  return true;
}

function removeTemple(world: WorldApi): void {
  pendingPlacements.clear();
  cancelTempleSettlerCheck();
  if (temple === null) return;
  const fallen = temple;
  temple = null;
  publishClaim();
  broadcastState(world);
  world.emitEvent('fallen', { x: fallen.x, y: fallen.y, cause: 'razed' });
}

function reactToTerrain(world: WorldApi, diff: readonly CellDiff[]): void {
  if (temple === null || diff.length === 0) return;

  let touched = false;
  for (const cell of diff) {
    if (
      Math.abs(cell.x - temple.x) <= TEMPLE_SURVEY_RADIUS_CELLS &&
      Math.abs(cell.y - temple.y) <= TEMPLE_SURVEY_RADIUS_CELLS
    ) {
      touched = true;
      break;
    }
  }
  if (!touched) return;
  if (isTempleSite(world, temple.x, temple.y)) return;

  const fallen = temple;
  temple = null;
  publishClaim();
  broadcastState(world);
  world.emitEvent('fallen', { x: fallen.x, y: fallen.y, cause: 'sculpt' });
}

function isPersistedTemple(value: unknown): value is TempleCell {
  if (typeof value !== 'object' || value === null) return false;
  const cell = value as { x?: unknown; y?: unknown };
  return Number.isInteger(cell.x) && Number.isInteger(cell.y);
}

const persistence: PersistenceSlice = {
  version: 1,
  save(): unknown {
    return { temple: temple === null ? null : { x: temple.x, y: temple.y } };
  },
  load(data: unknown): void {
    restoredTemple = null;
    if (typeof data !== 'object' || data === null) return;
    const saved = (data as { temple?: unknown }).temple;
    if (isPersistedTemple(saved)) restoredTemple = { x: saved.x, y: saved.y };
  },
};

export const plugin: TerracePlugin = {
  name: TEMPLES_PLUGIN_NAME,

  onWorldCreate(world: WorldApi): void {
    pendingPlacements.clear();
    loadPilgrimsBridge(world);
    cancelTempleSettlerCheck();
    loadStructuresBridge(world);

    temple =
      restoredTemple !== null &&
      isTempleSite(world, restoredTemple.x, restoredTemple.y)
        ? restoredTemple
        : null;
    restoredTemple = null;
    publishClaim();

    broadcastState(world);
  },

  onWorldClose(): void {
    temple = null;
    publishClaim();
    resetTemplesState();
  },

  onTerrainChanged(world: WorldApi, diff: readonly CellDiff[]): void {
    if (pendingPlacements.size > 0 && diff.length > 0) invalidateTempleSettlerCheck(diff);
    reactToTerrain(world, diff);
  },

  onTick(world: WorldApi): void {
    advancePlacement(world);
  },

  onPlayerJoin(world: WorldApi, player: Player): void {
    broadcastState(world, player.id);
  },

  onPlayerLeave(_world: WorldApi, player: Player): void {
    const head = pendingPlacements.keys().next();
    if (!head.done && head.value === player.id) cancelTempleSettlerCheck();
    pendingPlacements.delete(player.id);
  },

  // State is sent per viewer, so a player who reveals the temple's chunk must be told.
  onChunkUnlockedForToken(world: WorldApi, token: string, cx: number, cy: number): void {
    if (pendingPlacements.size > 0) invalidateTempleSettlerCheck();
    if (temple === null) return;
    const size = world.worldSize;
    if (chunkIndexOfCell(size, temple.x, temple.y) !== chunkIndex(size, cx, cy)) return;
    for (const player of world.players()) {
      if (player.token === token) broadcastState(world, player.id);
    }
  },

  messages: {
    [TEMPLE_PLACE_MESSAGE]: (_world, player, payload) => queuePlacement(player.id, payload),
    [TEMPLE_REPLACE_MESSAGE]: (_world, player, payload) => queuePlacement(player.id, payload, true),
    [TEMPLE_REMOVE_MESSAGE]: (world) => removeTemple(world),
  },

  persistence,
};

export function standingTemple(): StandingTemple | null {
  return temple === null ? null : settlerSite(temple);
}

function settlerSite(cell: TempleCell): StandingTemple {
  const door = cellCentre(templeDoorCell(cell));
  return { x: cell.x, y: cell.y, doorX: door.x, doorY: door.y };
}

export interface StandingTemple extends TempleCell {
  /** Continuous server-frame coordinates; x/y remain integer temple cell indices. */
  readonly doorX: number;
  readonly doorY: number;
}

export function resetTemplesState(): void {
  pendingPlacements.clear();
  cancelTempleSettlerCheck();
  temple = null;
  restoredTemple = null;
}
