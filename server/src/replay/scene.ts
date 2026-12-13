import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createSeededRng, DAY_LENGTH_MILLIS, WORLD_EPOCH_REAL_MILLIS,
  type Replay, type SeededRng,
} from '@terrace/shared';
import { loadConfig } from '../config.ts';
import { WorldRegistry } from '../persistence/world-registry.ts';
import { discoverPlugins } from '../plugins/discovery.ts';
import { PluginHost } from '../plugins/host.ts';
import { InstalledPlugins } from '../plugins/installed.ts';
import { installReplayStreams } from '../plugins/kit/random.ts';
import { prepareSession, releaseSession } from '../world/session.ts';
import { World } from '../world/world.ts';
import { generateWorldName } from '../world/world-name.ts';

const FIXTURE_ID = 'frostwick-gate';
const FIXTURE = resolve(import.meta.dirname, '../../../bench/webgpu-mesher', FIXTURE_ID + '.db');
const MATCH_FIXTURE_SIZE = 512;
const NOON = DAY_LENGTH_MILLIS / 2;

export interface Scene {
  world: World;
  host: PluginHost;
  streamStates(): Record<string, number>;
}

function streamsFor(seed: number) {
  const streams = new Map<string, SeededRng>();
  function stream(name: string) {
    if (streams.has(name)) throw new Error(`Duplicate replay stream: ${name}`);
    const key = createHash('sha256').update(`${seed}:${name}`).digest().readUInt32LE();
    const rng = createSeededRng(key);
    streams.set(name, rng);
    return rng.next;
  }
  installReplayStreams(stream);
  return {
    stream,
    streamStates: () => Object.fromEntries([...streams].map(([name, rng]) => [name, rng.state()])),
  };
}

export async function runScene<T>(
  scene: Replay['scene'], seed: number, run: (scene: Scene) => T,
): Promise<T> {
  // A replay never inherits local gameplay overrides or a share URL.
  for (const key of Object.keys(process.env)) {
    if (/_DEV_FORCE|_DEV_SLOW$|^MANA_|^STRUCTURES_MODEL$|^SHARE_URL$/.test(key)) delete process.env[key];
  }
  const config = loadConfig({});
  const { stream, streamStates } = streamsFor(seed);
  const plugins = new InstalledPlugins(await discoverPlugins(config.pluginsDir));
  if (plugins.list.length === 0) throw new Error('No replay plugins found');

  function play(world: World, host: PluginHost, slices: Record<string, unknown>): T {
    const start = scene === 'fresh' ? NOON : world.simMillis;
    world.anchorClockToRealTime(WORLD_EPOCH_REAL_MILLIS + start);
    world.useSimulationTimeForRivers();
    host.restorePersistence(slices);
    host.worldCreate();
    return run({ world, host, streamStates });
  }

  if (scene === 'fresh') {
    const name = generateWorldName(stream('world.name'));
    const world = World.createFresh(MATCH_FIXTURE_SIZE, config.difficulty, name, seed);
    const host = new PluginHost(world, plugins.list);
    try {
      return play(world, host, {});
    } finally {
      host.closeWorld();
      host.revokeApis();
    }
  }

  // SnapshotStore can migrate the schema on open. Only open a disposable copy.
  const dir = mkdtempSync(join(tmpdir(), 'terrace-replay-'));
  try {
    const registry = new WorldRegistry(dir);
    copyFileSync(FIXTURE, registry.pathFor(FIXTURE_ID));
    const { session, pluginSlices } = prepareSession({ config, registry, plugins }, FIXTURE_ID);
    try {
      return play(session.world, session.host, pluginSlices);
    } finally {
      releaseSession(session);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
