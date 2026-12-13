import { createHash } from 'node:crypto';
import {
  chunkHeightsAsCells, REPLAY_FORMAT, validatePluginAction,
  type Replay, type ReplayInput, type ReplayMessage, type ReplayStep,
} from '@terrace/shared';
import { DEFAULT_TICK_HZ } from '../config.ts';
import { handleSculptIntent } from '../intent/pipeline.ts';
import { buildJoinSnapshot } from '../net/join-snapshot.ts';
import { applyInitialUnlockForToken } from '../world/initial-unlock.ts';
import { runScene, type Scene } from './scene.ts';

const PLAYER = { id: 'replay', token: 'replay', name: 'Replay' };
const SINGLE_WORLD_GENERATION = 1;

export function digest(data: unknown): string {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function fingerprint({ world, host }: Scene): string {
  return digest({
    size: world.size, difficulty: world.difficulty, name: world.name,
    simMillis: world.simMillis, genesisMillis: world.genesisMillis,
    cells: createHash('sha256').update(world.map.cells).digest('hex'),
    columns: [...world.spansForPersistence()], mask: world.mask, players: [...world.tokenMasks()],
    plugins: host.pluginNames, slices: host.collectPersistence(),
  });
}

function apply(scene: Scene, input: ReplayInput): string {
  const { host, world } = scene;
  if (input.type === 'sculpt') {
    const outcome = handleSculptIntent({ world, interceptors: host }, PLAYER, input.payload);
    if (outcome.applied) return `applied ${outcome.diff.length} cells`;
    if (outcome.reason === 'malformed') throw new Error('Malformed sculpt');
    return `denied ${outcome.reason}: ${outcome.detail ?? ''}`;
  }
  if (input.type === 'worldPluginAct') {
    const request = validatePluginAction(input.payload);
    if (!request || (typeof input.payload === 'object' && input.payload && 'key' in input.payload)) {
      throw new Error('Expected {plugin, action, x, y} without an admin key');
    }
    const { plugin, action, x, y } = request;
    const result = host.invokeAction(plugin, action, { x, y });
    const label = `${plugin}.${action}`;
    if (typeof result === 'string') throw new Error(`${label} failed: ${result}`);
    if (!result.ok) throw new Error(`${label} refused: ${result.detail}`);
    return `${label} applied: ${result.detail}`;
  }
  const payload = structuredClone(input.payload);
  const control = host.applyReplayInput(input.type, PLAYER, payload);
  if (control !== undefined) return control;
  const handler = host.handlerFor(input.type);
  if (!handler) throw new Error(`Unknown plugin message: ${input.type}`);
  handler(PLAYER, payload);
  return `delivered ${input.type}`;
}

export function record(
  scene: Replay['scene'], seed: number, ticks: number, inputs: ReplayInput[],
): Promise<Replay> {
  return runScene(scene, seed, (simulation) => {
    const { world, host, streamStates } = simulation;
    const steps: ReplayStep[] = [];
    let messages: ReplayMessage[] = [];
    // Detach mutable broadcasts at send time. Chunk heights also accept plain signed cells.
    function receive(type: string, payload: unknown): void {
      const json = JSON.stringify({ type, payload }, (key, value: unknown) => {
        if (key === 'heights' && value instanceof Uint8Array) return Array.from(chunkHeightsAsCells(value));
        return value;
      });
      messages.push(JSON.parse(json));
    }
    world.setSink({
      broadcast: receive,
      sendTo(id, type, payload) {
        if (id === PLAYER.id) receive(type, payload);
      },
    });
    world.addPlayer(PLAYER);
    applyInitialUnlockForToken(world, PLAYER.token);
    const snapshot = buildJoinSnapshot(world, host, PLAYER.token);
    // Live generations and build stamps identify a connection, not the simulated world.
    delete snapshot.buildIdentity;
    delete snapshot.serverVersion;
    snapshot.worldGeneration = SINGLE_WORLD_GENERATION;
    receive(snapshot.type, snapshot);
    host.playerJoined(PLAYER);
    const initial = fingerprint(simulation);
    steps.push({ messages, outcomes: [], streams: streamStates() });

    let next = 0;
    for (let tick = 1; tick <= ticks; tick++) {
      messages = [];
      const outcomes: string[] = [];
      while (inputs[next]?.tick === tick) {
        const input = inputs[next++];
        try {
          outcomes.push(apply(simulation, input));
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(`Tick ${tick}, ${input.type}: ${reason}`, { cause: error });
        }
      }
      host.tick(1 / DEFAULT_TICK_HZ);
      steps.push({ messages, outcomes, streams: streamStates() });
    }
    const final = fingerprint(simulation);
    for (const name of host.pluginNames) {
      if (host.faultCount(name) || host.isSliceParked(name)) {
        throw new Error(`Cannot certify replay with faulted or parked plugin: ${name}`);
      }
    }
    return { format: REPLAY_FORMAT, scene, seed, tickHz: DEFAULT_TICK_HZ, inputs, initial, steps, final };
  });
}
