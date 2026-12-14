import type { CellDiff } from '@terrace/shared';
import { createSiblingBridge } from '../../../server/src/plugins/kit/bridge.ts';
import type { SiblingModule, WorldApi } from '../../../server/src/plugins/types.ts';
import type { TempleWorld } from './suitability.ts';

export interface BridgedTempleSite {
  readonly x: number;
  readonly y: number;
  /** Continuous server-frame door center, not integer cell indices. */
  readonly doorX: number;
  readonly doorY: number;
}

export type SettlerSiteCheckStatus = 'reachable' | 'pending' | 'unreachable';

export interface PilgrimsApi {
  canDispatchSettler(world: unknown, temple: BridgedTempleSite): boolean;
  checkTempleSettlerSite?(world: unknown, temple: BridgedTempleSite): SettlerSiteCheckStatus;
  cancelTempleSettlerCheck?(): void;
  invalidateTempleSettlerCheck?(cells?: readonly CellDiff[]): void;
}

const PILGRIMS_PLUGIN_NAME = 'pilgrims';

export const PILGRIMS_UNAVAILABLE_WARNING =
  '[temples] pilgrims plugin not available — placements are not settler-checked';

function asPilgrimsApi(module: SiblingModule | null): PilgrimsApi | null {
  if (module === null) return null;
  if (typeof module.canDispatchSettler !== 'function') return null;
  return module as unknown as PilgrimsApi;
}

const bridge = createSiblingBridge<PilgrimsApi>({
  pluginName: PILGRIMS_PLUGIN_NAME,
  duckType: asPilgrimsApi,
  unavailableWarning: PILGRIMS_UNAVAILABLE_WARNING,
});

export function loadPilgrimsBridge(world: WorldApi): void {
  bridge.load(world);
}

export function templeCanSettle(world: TempleWorld, temple: BridgedTempleSite): SettlerSiteCheckStatus {
  const api = bridge.api();
  if (api === null) return 'reachable';
  if (typeof api.checkTempleSettlerSite === 'function') {
    return api.checkTempleSettlerSite(world, temple);
  }
  return api.canDispatchSettler(world, temple) ? 'reachable' : 'unreachable';
}

export function cancelTempleSettlerCheck(): void {
  bridge.api()?.cancelTempleSettlerCheck?.();
}

export function invalidateTempleSettlerCheck(cells?: readonly CellDiff[]): void {
  bridge.api()?.invalidateTempleSettlerCheck?.(cells);
}

export function resetPilgrimsBridge(): void {
  bridge.reset();
}
