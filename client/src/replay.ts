import { REPLAY_FORMAT, type Replay, type ReplayMessage, type ServerMessage } from '@terrace/shared';
import type { Connection, ConnectionOptions } from './net/connection.ts';
import type { ClientPluginHost } from './plugins/host.ts';
import { beginVisualReplay } from './plugins/kit/visualReplay.ts';
import { rendererBackendName } from './render/rendererBackend.ts';
import type { Viewport } from './render/scene.ts';
import type { World } from './world.ts';

const PLAYBACK_FPS = 60;

async function selectReplay(): Promise<{ replay: Replay; hash: string }> {
  const dialog = document.createElement('dialog');
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  label.append('Open a local Terrace replay ', input);
  dialog.append(label);
  document.body.append(dialog);
  dialog.showModal();
  dialog.oncancel = (event) => event.preventDefault();
  const file = await new Promise<File>((resolve) => {
    input.onchange = () => { if (input.files?.[0]) resolve(input.files[0]); };
  });
  try {
    const bytes = await file.arrayBuffer();
    const replay = JSON.parse(new TextDecoder().decode(bytes)) as Replay;
    if (replay.format !== REPLAY_FORMAT || replay.steps?.[0]?.messages?.[0]?.type !== 'snapshot' ||
        !Number.isInteger(replay.tickHz) || replay.tickHz <= 0 || PLAYBACK_FPS % replay.tickHz !== 0) {
      throw new Error('Expected a Terrace replay from pnpm replay');
    }
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    dialog.remove();
    return { replay, hash };
  } catch (error) {
    dialog.textContent = `Could not open replay. Reload to retry. ${String(error)}`;
    throw error;
  }
}

function deliver(options: ConnectionOptions, message: ReplayMessage): void {
  if (message.type.includes(':')) {
    options.onPluginMessage?.(message.type, message.payload);
    return;
  }
  const msg = message.payload as ServerMessage;
  const sink = options.sink();
  switch (msg.type) {
    case 'snapshot':
      sink.onSnapshot(msg, true);
      options.onLivePlugins?.(msg.livePlugins, msg.worldGeneration);
      break;
    case 'chunkUnlock': sink.onChunkUnlock(msg); break;
    case 'terrainDiff': sink.onTerrainDiff(msg); break;
    case 'sculptApplied': sink.onSculptApplied(msg); break;
    case 'sculptDenied': sink.onSculptDenied(msg); break;
    default: throw new Error(`Unsupported replay message ${message.type}`);
  }
}

function sample({ camera, controls, renderer }: Viewport, world: World) {
  const { drawCalls, triangles, lines, points } = renderer.info.render;
  return {
    backend: rendererBackendName(renderer), drawCalls, triangles, lines, points,
    programs: renderer.info.memory.programs, mesher: world.terrainMesherActive(),
    width: renderer.domElement.width, height: renderer.domElement.height, samples: renderer.samples,
    position: camera.position.toArray(), target: controls.target.toArray(),
  };
}

interface Report {
  hash: string;
  plugins: string[];
  ticks: ReturnType<typeof sample>[];
}

export async function openReplay() {
  const { replay, hash } = await selectReplay();
  const clock = beginVisualReplay(replay.seed);
  const framesPerTick = PLAYBACK_FPS / replay.tickHz;
  const ticks: Report['ticks'] = [];
  let result: Report | null = null;
  let frame = 0;
  let runningFrame = false;
  let initialized = false;
  let options: ConnectionOptions;
  let counters: () => ReturnType<typeof sample>;
  let ready: () => boolean;
  let plugins: ClientPluginHost;

  Object.assign(window, {
    __terraceReplay: {
      get result() { return result; },
      get tick() { return ticks.length - 1; },
      compare(previous: Report) {
        if (!result || !previous) throw new Error('Both runs must be complete');
        if (previous.hash !== hash) return 'Different replay file';
        if (JSON.stringify(previous.plugins) !== JSON.stringify(result.plugins)) return 'Different plugins';
        if (previous.ticks.length !== ticks.length) return 'Different tick counts';
        const at = ticks.findIndex((row, index) => JSON.stringify(row) !== JSON.stringify(previous.ticks[index]));
        return at < 0 ? 'Render counters match' : `Render mismatch at tick ${at}`;
      },
    },
  });

  function sendStep(tick: number): void {
    for (const message of replay.steps[tick].messages) deliver(options, message);
  }

  return {
    connect(sinks: ConnectionOptions): Connection {
      options = sinks;
      return {
        sendSculpt: () => false,
        sendPlugin() {}, requestRestorePoints() {}, requestRollback() {}, sendWorldAdmin() {},
        sendStackRestart() {}, sendPerfLogging() {}, sendPerfHitch() {}, dispose() {},
      };
    },
    start(view: Viewport, world: World, host: ClientPluginHost): void {
      counters = () => sample(view, world);
      plugins = host;
      ready = () => world.pendingTerrainCount() === 0 && world.riversSettled() && host.settled();
      options.onStatus('connected');
      sendStep(0);
    },
    get runningFrame() { return runningFrame; },
    beginFrame(): number {
      runningFrame = false;
      if (result || !ready()) return 0;
      // Evaluate the initial pose once. Extra draws while workers settle must never step plugins.
      if (!initialized) {
        initialized = true;
        runningFrame = true;
        return 0;
      }
      if (frame === ticks.length * framesPerTick) return 0;
      runningFrame = true;
      if (frame % framesPerTick === 0) sendStep(ticks.length);
      clock.seconds = ++frame / PLAYBACK_FPS;
      return 1 / PLAYBACK_FPS;
    },
    endFrame(): void {
      if (!initialized || result || !ready() || frame !== ticks.length * framesPerTick) return;
      ticks.push(counters());
      if (ticks.length === replay.steps.length) {
        result = { hash, plugins: plugins.mountedNames(), ticks };
        console.info('[replay] complete', result);
      }
    },
  };
}
