import { afterEach, describe, expect, it } from 'vitest';
import { BAND_HEIGHT, ROUTE_NODE_BUDGET, SEA_LEVEL, createRouteBudget } from '@terrace/shared';
import { worldWithSibling } from '../../../server/test/support/harness.ts';
import { PILGRIM_STUCK_SECONDS, planRoute, type PilgrimWorld } from '../server/pilgrimage.ts';
import {
  SETTLER_DISPATCH_SECONDS,
  SETTLE_RING_SAMPLES,
  Settling,
  canDispatchSettler,
} from '../server/settling.ts';
import { loadStructuresBridge, resetStructuresBridge } from '../server/structures-bridge.ts';

afterEach(resetStructuresBridge);

describe('caller-owned route allowance', () => {
  it('charges short searches and does no further terrain work after exhaustion', () => {
    let reads = 0;
    const world: PilgrimWorld = {
      worldSize: 512,
      heightAt: () => { reads++; return 6 * BAND_HEIGHT; },
    };
    const budget = createRouteBudget(1);
    expect(planRoute(world, 40.5, 40.5, 60.5, 40.5, budget)).toBeNull();
    expect(budget.remaining).toBe(0);
    const readsAtExhaustion = reads;
    expect(planRoute(world, 40.5, 40.5, 60.5, 40.5, budget)).toBeNull();
    expect(reads).toBe(readsAtExhaustion);
    expect(planRoute(world, 40.5, 40.5, 60.5, 40.5)).not.toBeNull();
  });

  it.each([
    { end: 400, reachable: true },
    { end: 511, reachable: false },
  ])('bounds settlement searches at a wall ending at row $end', ({ end, reachable }) => {
    loadStructuresBridge(worldWithSibling('structures', {
      standingStructures: () => [],
      setBlessedStructureCells: () => {},
      canFoundStructure: (_world: unknown, x: number) => x > 256,
    }));
    let reads = 0;
    const world: PilgrimWorld = {
      worldSize: 512,
      heightAt: (x, y) => {
        reads++;
        if (x === 256 && y <= end) return 0;
        return 6 * BAND_HEIGHT;
      },
    };
    const temple = { x: 250, y: 250, doorX: 250.5, doorY: 250.5 };
    expect(canDispatchSettler(world, temple)).toBe(reachable);
    // A loose read bound permits the flood but excludes trials restarted for every candidate.
    const MAX_BUDGETED_SCAN_READS = ROUTE_NODE_BUDGET * SETTLE_RING_SAMPLES;
    expect(reads).toBeLessThan(MAX_BUDGETED_SCAN_READS);
  });

  it('still accepts a reachable ordinary founding site', () => {
    loadStructuresBridge(worldWithSibling('structures', {
      standingStructures: () => [],
      setBlessedStructureCells: () => {},
      canFoundStructure: () => true,
    }));
    const world: PilgrimWorld = { worldSize: 512, heightAt: () => 6 * BAND_HEIGHT };
    expect(canDispatchSettler(world, { x: 128, y: 128 })).toBe(true);
  });
});

describe('resumable settler site scanning across extreme detours', () => {
  const LOW = 2 * BAND_HEIGHT;
  const SEA = SEA_LEVEL - BAND_HEIGHT;
  const TEMPLE = { x: 250, y: 250, doorX: 250.5, doorY: 250.5 };

  function detourWorld(wallEnd: number, isCellUnlocked?: (x: number, y: number) => boolean) {
    let reads = 0;
    const world: PilgrimWorld & { reads: number } = {
      worldSize: 2048,
      get reads() { return reads; },
      set reads(v: number) { reads = v; },
      isCellUnlocked,
      heightAt(x, y) {
        reads++;
        if (x === 256 && y < wallEnd) return SEA;
        if (x < 256 && x >= 165 && y >= 165 && y <= 335) {
          return x === 250 || y === 250 ? LOW : SEA;
        }
        return LOW;
      },
    };
    return world;
  }

  it('resolves temple eligibility across ticks for a 1200-cell detour and caches a disconnected control', () => {
    const reachableWorld = detourWorld(1200);
    const settling = new Settling();
    let status = settling.checkTempleSite(reachableWorld, TEMPLE);
    expect(status).toBe('pending');
    for (let tick = 0; tick < 200 && status === 'pending'; tick++) {
      status = settling.checkTempleSite(reachableWorld, TEMPLE);
    }
    expect(status).toBe('reachable');
    expect(canDispatchSettler(reachableWorld, TEMPLE)).toBe(true);

    const blockedWorld = detourWorld(2048);
    const blocked = new Settling();
    let blockedStatus = blocked.checkTempleSite(blockedWorld, TEMPLE);
    expect(blockedStatus).toBe('pending');
    for (let tick = 0; tick < 500 && blockedStatus === 'pending'; tick++) {
      blockedStatus = blocked.checkTempleSite(blockedWorld, TEMPLE);
    }
    expect(blockedStatus).toBe('unreachable');

    blockedWorld.reads = 0;
    expect(blocked.checkTempleSite(blockedWorld, TEMPLE)).toBe('unreachable');
    expect(blockedWorld.reads).toBeLessThan(SETTLE_RING_SAMPLES * 64);
  });

  it('dispatches temple settlers, house emissions, and settler retries across ticks without duplicates', () => {
    const world = detourWorld(1200);
    const settling = new Settling();
    settling.advance(world, TEMPLE, SETTLER_DISPATCH_SECONDS);
    expect(settling.populationCount()).toBe(0);
    for (let tick = 0; tick < 300 && settling.populationCount() === 0; tick++) {
      settling.advance(world, TEMPLE, 0.1);
    }
    expect(settling.populationCount()).toBe(1);
    for (let tick = 0; tick < 50; tick++) settling.advance(world, TEMPLE, 0.1);
    expect(settling.populationCount()).toBe(1);

    const houseSettling = new Settling();
    expect(houseSettling.emitFrom(world, 250, 250)).toBe(true);
    expect(houseSettling.emitFrom(world, 250, 250)).toBe(false);
    expect(houseSettling.populationCount()).toBe(0);
    for (let tick = 0; tick < 300 && houseSettling.populationCount() === 0; tick++) {
      houseSettling.advance(world, null, 0.1);
    }
    expect(houseSettling.populationCount()).toBe(1);

    let raiseWall = false;
    loadStructuresBridge(worldWithSibling('structures', {
      standingStructures: () => [],
      setBlessedStructureCells: () => {},
      canFoundStructure: (_w: unknown, x: number) => !raiseWall || x > 256,
    }));
    const retryWorld: PilgrimWorld = {
      worldSize: 2048,
      heightAt: (x, y) => (raiseWall ? world.heightAt(x, y) : LOW),
    };
    const retrySettling = new Settling();
    expect(retrySettling.emitFrom(retryWorld, 250, 250)).toBe(true);
    const settler = retrySettling.walkers()[0];
    raiseWall = true;
    retrySettling.forgetRouteFailures();
    settler.x = 250.5;
    settler.y = 250.5;
    settler.route = null;
    settler.stuckSeconds = PILGRIM_STUCK_SECONDS;
    let retargeted = false;
    for (let tick = 0; tick < 400; tick++) {
      retrySettling.advance(retryWorld, null, 0.1);
      if (retrySettling.populationCount() === 0) break;
      if (retrySettling.walkers()[0].goalX > 256) {
        retargeted = true;
        break;
      }
    }
    expect(retrySettling.populationCount()).toBe(1);
    expect(retargeted).toBe(true);
  });

  it('revalidates terrain edits, chunk unlocks, and site buildability during planning', () => {
    let wallEnd = 2048;
    const editWorld: PilgrimWorld = {
      worldSize: 2048,
      heightAt(x, y) {
        if (x === 256 && y < wallEnd) return SEA;
        if (x < 256 && x >= 165 && y >= 165 && y <= 335) {
          return x === 250 || y === 250 ? LOW : SEA;
        }
        return LOW;
      },
    };
    const editSettling = new Settling();
    expect(editSettling.checkTempleSite(editWorld, TEMPLE)).toBe('pending');
    wallEnd = 249;
    editSettling.forgetRouteFailures([{ x: 256, y: 250 }]);
    expect(editSettling.checkTempleSite(editWorld, TEMPLE)).toBe('reachable');

    let unlocked = false;
    const unlockWorld: PilgrimWorld = {
      worldSize: 512,
      isCellUnlocked: (x) => unlocked || x !== 256,
      heightAt(x, y) {
        if (x < 256 && x >= 165 && y >= 165 && y <= 335) {
          return x === 250 || y === 250 ? LOW : SEA;
        }
        return LOW;
      },
    };
    const unlockSettling = new Settling();
    let status = unlockSettling.checkTempleSite(unlockWorld, TEMPLE);
    for (let tick = 0; tick < 200 && status === 'pending'; tick++) {
      status = unlockSettling.checkTempleSite(unlockWorld, TEMPLE);
    }
    expect(status).toBe('unreachable');
    unlocked = true;
    unlockSettling.forgetRouteFailures();
    expect(unlockSettling.checkTempleSite(unlockWorld, TEMPLE)).toBe('reachable');

    let buildable = true;
    loadStructuresBridge(worldWithSibling('structures', {
      standingStructures: () => [],
      setBlessedStructureCells: () => {},
      canFoundStructure: (_w: unknown, x: number) => buildable && x > 256,
    }));
    const buildWorld = detourWorld(1200);
    const buildSettling = new Settling();
    expect(buildSettling.checkTempleSite(buildWorld, TEMPLE)).toBe('pending');
    buildable = false;
    let buildStatus = buildSettling.checkTempleSite(buildWorld, TEMPLE);
    for (let tick = 0; tick < 200 && buildStatus === 'pending'; tick++) {
      buildStatus = buildSettling.checkTempleSite(buildWorld, TEMPLE);
    }
    expect(buildStatus).toBe('unreachable');
  });

  it('picks up a site freed by a destroyed building during a pending scan and bounds capacity-full emit bursts', () => {
    let freed = false;
    loadStructuresBridge(worldWithSibling('structures', {
      standingStructures: () => [],
      setBlessedStructureCells: () => {},
      canFoundStructure: (_w: unknown, x: number, y: number) =>
        x > 256 || (freed && x >= 220 && x <= 230 && y >= 245 && y <= 255),
    }));
    const moatWorld: PilgrimWorld = {
      worldSize: 512,
      heightAt: (x) => (x === 256 ? SEA : LOW),
    };
    const settling = new Settling();
    expect(settling.checkTempleSite(moatWorld, TEMPLE)).toBe('pending');
    // Drain moat until just before the final recheck tick, then free a temple-side site.
    for (let tick = 0; tick < 10; tick++) {
      expect(settling.checkTempleSite(moatWorld, TEMPLE)).toBe('pending');
    }
    freed = true;
    let status = settling.checkTempleSite(moatWorld, TEMPLE);
    for (let tick = 0; tick < 200 && status === 'pending'; tick++) {
      status = settling.checkTempleSite(moatWorld, TEMPLE);
    }
    expect(status).toBe('reachable');

    let canFoundCalls = 0;
    loadStructuresBridge(worldWithSibling('structures', {
      standingStructures: () => [],
      setBlessedStructureCells: () => {},
      canFoundStructure: () => { canFoundCalls++; return false; },
    }));
    const flatWorld: PilgrimWorld = { worldSize: 512, heightAt: () => LOW };
    const burst = new Settling();
    for (let i = 0; i < 512; i++) {
      burst.emitFrom(flatWorld, 100 + (i % 64) * 4, 100 + Math.floor(i / 64) * 4);
    }
    expect(canFoundCalls).toBeLessThanOrEqual(2048);
  });
});
