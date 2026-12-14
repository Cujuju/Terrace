import { CHUNK_SIZE, type CellDiff, type Waypoint, type WaypointChainSnapshot } from '@terrace/shared';
import type {
  PersistenceSlice,
  TerracePlugin,
  WorldApi,
} from '../../../server/src/plugins/types.ts';
import { BOATS_PLUGIN_NAME, BOATS_STATE_MESSAGE, BOATS_WAYPOINTS_MESSAGE } from '../protocol.ts';
import {
  KRAKEN_KIND,
  parseMonsterSightings,
  parseVillageChanges,
} from './events.ts';
import {
  parseStormDamage,
  STORM_WIND_FALLOFF_EYEWALL,
  STORM_WIND_FALLOFF_QUADRATIC,
} from '../../../server/src/plugins/kit/rotatingStormDamage.ts';
import { CYCLONE_DAMAGE_EVENT_NAME, TORNADO_DAMAGE_EVENT_NAME } from './cyclone-event.ts';
import {
  advanceFleet,
  boatPosition,
  boatStates,
  burnBoats,
  burnableBoatAt,
  flammableBoats,
  forgetVillage,
  fleetWaypointDebug,
  noteStormWind,
  rememberVillage,
  resetFleet,
  resurveyShipyardsNear,
  reconcileVillages,
  type KrakenTarget,
} from './fleet.ts';
import { closeFireBridge, loadFireBridge, registerBoatsFuel } from './fire-bridge.ts';
import { loadBoats, saveBoats } from './persistence.ts';

export const BROADCAST_TICK_INTERVAL = 5;

const EVENT_STRUCTURES_CHANGES = 'structures:changes';
const STRUCTURES_PLUGIN_NAME = 'structures';
const EVENT_MONSTERS_POSITIONS = 'monsters:positions';

export const DEFEATED_EVENT = 'defeated';

let tickCount = 0;

let krakenThisTick: KrakenTarget | null = null;
let villagesNeedBootstrap = true;

function bootstrapVillages(world: WorldApi): void {
  if (!villagesNeedBootstrap) return;
  const structures = world.sibling(STRUCTURES_PLUGIN_NAME);
  if (typeof structures?.standingStructures === 'function') {
    const changes = parseVillageChanges({ upgraded: structures.standingStructures() });
    if (changes === null) throw new Error('[boats] invalid standingStructures snapshot');
    reconcileVillages(changes.gained);
  }
  villagesNeedBootstrap = false;
}

function simulate(world: WorldApi, dt: number): void {
  bootstrapVillages(world);
  const kraken = krakenThisTick;
  krakenThisTick = null;

  const outcome = advanceFleet(world, kraken, dt);

  if (outcome.routed) {
    world.emitEvent(DEFEATED_EVENT, {
      kind: KRAKEN_KIND,
      x: kraken?.x ?? 0,
      y: kraken?.y ?? 0,
    });
  }

  tickCount++;
  if (tickCount % BROADCAST_TICK_INTERVAL !== 0) return;

  world.broadcastVisible(
    BOATS_STATE_MESSAGE,
    boatStates(world.worldSize),
    (boat) => ({ x: boat.x, y: boat.y }),
    (visible) => ({ boats: visible }),
  );
  sendWaypointDebug(world);
}

// Routes cross hidden water, so every hop and sailed cell is clipped to each recipient's view.
function sendWaypointDebug(world: WorldApi): void {
  const { chains } = fleetWaypointDebug();
  const size = world.worldSize;
  for (const player of world.players()) {
    const seen = (cell: Waypoint): boolean =>
      cell.x >= 0 && cell.y >= 0 && cell.x < size && cell.y < size &&
      world.isCellVisibleTo(player.id, cell.x, cell.y);
    const visible: WaypointChainSnapshot[] = [];
    for (const chain of chains) {
      if (!seen(chain.anchor)) continue;
      const hops = chain.hops.filter(seen);
      const cursor = chain.hops.slice(0, chain.cursor).filter(seen).length;
      visible.push({ ...chain, hops, cursor, sailed: chain.sailed.filter(seen) });
    }
    world.sendTo(player.id, BOATS_WAYPOINTS_MESSAGE, { chains: visible });
  }
}

const persistence: PersistenceSlice = {
  version: 1,
  save(): unknown {
    return saveBoats();
  },
  load(data: unknown): void {
    loadBoats(data);
  },
};

export const BOATS_BURN_SECONDS = 16;

function boatsBurnedOut(ids: readonly number[]): void {
  burnBoats(ids);
}

export const plugin: TerracePlugin = {
  name: BOATS_PLUGIN_NAME,

  onWorldCreate(world: WorldApi): void {
    villagesNeedBootstrap = true;
    loadFireBridge(world);
    registerBoatsFuel({
      name: BOATS_PLUGIN_NAME,
      entityAt: (x: number, y: number, accepts?: (id: number) => boolean) => {
        const boat = burnableBoatAt(x, y, accepts);
        if (boat === null) return null;
        return {
          id: boat.id,
          fuel: { burnSeconds: BOATS_BURN_SECONDS },
          distanceCells: boat.distanceCells,
        };
      },
      positionOf: boatPosition,
      flammable: function* () {
        for (const boat of flammableBoats()) {
          yield {
            sourceName: BOATS_PLUGIN_NAME,
            id: boat.id,
            fuel: { burnSeconds: BOATS_BURN_SECONDS },
            x: boat.x,
            y: boat.y,
            radiusCells: boat.radiusCells,
          };
        }
      },
      onBurnedOut: boatsBurnedOut,
      idsSurviveRestore: true,
    });
  },

  onWorldClose(): void {
    closeFireBridge();
    resetBoatsState();
  },

  onTick(world: WorldApi, dt: number): void {
    simulate(world, dt);
  },

  onTerrainChanged(_world: WorldApi, diff: readonly CellDiff[]): void {
    resurveyShipyardsNear(diff);
  },

  onChunkUnlockedForToken(_world, _token, cx, cy): void {
    const x = cx * CHUNK_SIZE, y = cy * CHUNK_SIZE;
    resurveyShipyardsNear([{ x, y }, { x: x + CHUNK_SIZE - 1, y: y + CHUNK_SIZE - 1 }]);
  },

  onWorldEvent(_world: WorldApi, event: string, payload: unknown): void {
    if (event === EVENT_STRUCTURES_CHANGES) {
      const changes = parseVillageChanges(payload);
      if (changes === null) return;
      for (const cell of changes.gained) rememberVillage(cell.x, cell.y);
      for (const cell of changes.lost) forgetVillage(cell.x, cell.y);
      return;
    }

    if (event === EVENT_MONSTERS_POSITIONS) {
      const sightings = parseMonsterSightings(payload);
      if (sightings === null) return;
      const kraken = sightings.find((seen) => seen.kind === KRAKEN_KIND);
      krakenThisTick = kraken === undefined ? null : { x: kraken.x, y: kraken.y };
      return;
    }

    if (event === CYCLONE_DAMAGE_EVENT_NAME || event === TORNADO_DAMAGE_EVENT_NAME) {
      const profile = event === TORNADO_DAMAGE_EVENT_NAME
        ? STORM_WIND_FALLOFF_QUADRATIC
        : STORM_WIND_FALLOFF_EYEWALL;
      const damage = parseStormDamage(payload, profile);
      if (damage === null) return;
      noteStormWind(damage);
    }
  },

  persistence,
};

export function resetBoatsState(): void {
  tickCount = 0;
  villagesNeedBootstrap = true;
  krakenThisTick = null;
  resetFleet();
}
