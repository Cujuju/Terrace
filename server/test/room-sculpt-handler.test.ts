import { CHUNK_SIZE, MIN_BRUSH_RADIUS, type SculptIntent } from '@terrace/shared';
import { describe, expect, it, vi } from 'vitest';
import { LogThrottle, ROOM_FAILURE_LOG_INTERVAL_MS } from '../src/net/contain-message.ts';
import type { TerraceClient } from '../src/net/room-contract.ts';
import { handleSculptMessage, refuseSculptMessage } from '../src/net/room-sculpt-handler.ts';
import { SculptRateLimiter } from '../src/net/sculpt-rate-limit.ts';
import { PluginHost } from '../src/plugins/host.ts';
import type { WorldManager } from '../src/world/world-manager.ts';
import { RecordingSink, worldWithUnlockedChunks } from './support/harness.ts';

const SEQ = 586;
const PLAYER = { id: 'connected-player', token: 'player-token', name: 'Tester' };
const INTENT: SculptIntent = {
  type: 'sculpt', seq: SEQ, x: CHUNK_SIZE, y: CHUNK_SIZE, radius: MIN_BRUSH_RADIUS, dir: 1,
};
const DENIAL = { type: 'sculptDenied', reason: 'world-unavailable', seq: SEQ };

function roomFixture(current: WorldManager['current'] = null) {
  const send = vi.fn();
  const client = { sessionId: PLAYER.id, userData: { player: PLAYER }, send } as unknown as TerraceClient;
  const deps = {
    manager: { current } as WorldManager,
    rate: new SculptRateLimiter(),
    rewriteLog: new LogThrottle(ROOM_FAILURE_LOG_INTERVAL_MS),
  };
  return { client, deps, send };
}

describe('sculpt room handler', () => {
  it.each([
    { path: 'normal', handle: handleSculptMessage },
    { path: 'fault', handle: refuseSculptMessage },
  ])(
    'settles only routable sequences on the $path path when the world is unloaded',
    ({ handle }) => {
      const { client, deps, send } = roomFixture();
      handle(deps, client, { ...INTENT, seq: 'invalid' });
      handle(deps, client, INTENT);
      expect(send.mock.calls).toEqual([['sculptDenied', DENIAL]]);
    },
  );

  it('rejects the previous generation and accepts the current generation and legacy intents', () => {
    const world = worldWithUnlockedChunks(CHUNK_SIZE * 2, [[1, 1]]);
    const sink = new RecordingSink();
    world.setSink(sink);
    const host = new PluginHost(world, []);
    host.worldCreate();
    const previousGeneration = host.worldGeneration;
    host.worldCreate();
    const { client, deps, send } = roomFixture({ world, host } as NonNullable<WorldManager['current']>);

    handleSculptMessage(deps, client, { ...INTENT, worldGeneration: previousGeneration });
    expect(send.mock.calls).toEqual([['sculptDenied', DENIAL]]);
    expect(world.dirty).toBe(false);

    handleSculptMessage(deps, client, { ...INTENT, seq: SEQ + 1, worldGeneration: host.worldGeneration });
    handleSculptMessage(deps, client, { ...INTENT, seq: SEQ + 2 });
    expect(sink.ofType('sculptApplied').map(({ payload }) => payload)).toEqual([
      { type: 'sculptApplied', seq: SEQ + 1 },
      { type: 'sculptApplied', seq: SEQ + 2 },
    ]);
  });
});
