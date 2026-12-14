import './quiet-boot.ts';
import './log-timestamps.ts';
import { Server, type ServerOptions } from '@colyseus/core';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig, ConfigError, type ServerConfig } from './config.ts';
import { initBuildIdentity } from './build-identity.ts';
import { logError, logInfo, logWarn } from './log.ts';
import { openWorlds } from './boot/open-worlds.ts';
import { WorldRegistry } from './persistence/world-registry.ts';
import { discoverPlugins } from './plugins/discovery.ts';
import { InstalledPlugins } from './plugins/installed.ts';
import { ServerRestartService, TERRACE_RESTART_EXIT_CODE } from './restart.ts';
import { SUPERVISOR_SHUTDOWN_MESSAGE, TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE } from './supervisor-protocol.ts';
import { createStaticFileHandler } from './static/serve-client.ts';
import { createServerIdentityHandler } from './net/server-identity.ts';
import { closePerfLog, openPerfLog } from './perf-log.ts';
import { PerfLoggingSetting } from './perf-logging-setting.ts';
import { startTickLoop } from './tick.ts';
import {
  TICK_TOTAL_PHASE,
  setTickTimingEnabled,
  startTickTimingReport,
  timePhase,
} from './tick-timing.ts';
import { ROOM_NAME, TerraceRoom, bindRoomContext } from './net/terrace-room.ts';
import { WorldAdminService } from './world/world-admin.ts';
import { WorldManager } from './world/world-manager.ts';

const MILLISECONDS_PER_SECOND = 1000;
// A due snapshot waits for a tick that leaves at least this fraction of a period before the next deadline.
const SNAPSHOT_MIN_HEADROOM_PERIOD_FRACTION = 0.25;
// Bounded deferral: sustained heavy ticks never starve periodic snapshots past this.
const SNAPSHOT_MAX_DEFER_MS = 5_000;

/** Whether a built client exists to serve; Vite serves it otherwise. */
async function clientBuilt(config: ServerConfig): Promise<boolean> {
  const indexPath = join(config.clientDistPath, 'index.html');
  const built = await stat(indexPath)
    .then((stats) => stats.isFile())
    .catch(() => false);
  logInfo(
    built
      ? `serving built client from ${config.clientDistPath}`
      : `client is unbuilt (no ${indexPath}) — Vite ('pnpm --dir client dev') remains the dev path`,
  );
  return built;
}

/** The identity route always; the built client after it, whose index.html answers every other path. */
function httpRoutes(config: ServerConfig, serveClient: boolean): NonNullable<ServerOptions['express']> {
  return (app) => {
    app.use(createServerIdentityHandler());
    if (serveClient) app.use(createStaticFileHandler(config.clientDistPath));
  };
}

function logOperatorKeys(config: ServerConfig): void {
  if (config.rollbackKey === null) {
    logWarn(
      'world rollback is UNKEYED (ROLLBACK_KEY is not set): anyone who can reach ' +
        'this server can roll the world back without presenting anything. Set ROLLBACK_KEY ' +
        'to your own value to put the gate back.',
    );
  } else {
    logInfo(
      `world rollback is enabled with your own key (${config.snapshotRetention} restore points kept)`,
    );
  }

  if (config.worldAdminKey === null) {
    logWarn(
      'world management is UNKEYED (WORLD_ADMIN_KEY is not set): anyone who can ' +
        'reach this server can create, load and archive worlds, restart the server, and ' +
        'view the whole map. Set WORLD_ADMIN_KEY to your own value to put the gate back.',
    );
  } else {
    logInfo('world management is enabled with your own key');
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  logInfo(
    `starting: newWorlds=${config.worldSize}² difficulty=${config.difficulty} ` +
      `port=${config.port} tick=${config.tickHz}Hz snapshot=${config.snapshotIntervalS}s ` +
      `worlds=${config.worldsDir}`,
  );

  openPerfLog(config.perfLogPath);
  const perfLogging = new PerfLoggingSetting(config.serverSettingsPath);
  setTickTimingEnabled(perfLogging.enabled);
  logInfo(`performance logging is ${perfLogging.enabled ? 'on' : 'off'} (${perfLogging.source})`);

  const plugins = new InstalledPlugins(await discoverPlugins(config.pluginsDir));

  const identity = initBuildIdentity({ plugins: plugins.list, clientDistPath: config.clientDistPath });
  logInfo(`build identity ${identity} (core, plugins and the served client bundle)`);

  const registry = new WorldRegistry(config.worldsDir);
  const manager = new WorldManager({
    config,
    registry,
    plugins,
    switchCountdownS: config.worldSwitchCountdownS,
  });

  const outcome = openWorlds(config, registry, manager);
  const session = manager.current;
  if (session === null) {
    logWarn(
      'no world is loaded. The server is running and world management is available; ' +
        'load or create a world from the panel.',
    );
  } else {
    logInfo(`world is "${session.world.name}" (${outcome.loadedId})`);
  }

  let gameServer: Server | null = null;
  let shutdownTask: Promise<void> | undefined;
  // Track both hooks because Colyseus catches shutdown errors.
  let worldClosed = false;
  let teardownComplete = false;
  let shutdownFailed = false;
  const shutdown = (server: Server): Promise<void> => (shutdownTask ??= server.gracefullyShutdown(false));
  const restart = new ServerRestartService({
    shutdown: () => {
      if (gameServer === null) {
        throw new Error('restart requested before the server was listening');
      }
      return shutdown(gameServer);
    },
    exit: (code) => {
      process.exit(code);
    },
    countdownS: config.worldSwitchCountdownS,
    defer: (run) => {
      setImmediate(run);
    },
  });

  const admin = new WorldAdminService({ manager, registry, config, restart });
  logOperatorKeys(config);

  try {
    if (manager.snapshotIfDirty()) logInfo('boot snapshot written');
  } catch (error) {
    logError('boot snapshot failed', error);
  }
  // Spawn the writer and touch its first height buffer now, not inside the first periodic save.
  const booted = manager.current;
  booted?.store.warmDeferredWriter(booted.world.size * booted.world.size);

  const snapshotMinHeadroomMs = (MILLISECONDS_PER_SECOND / config.tickHz) * SNAPSHOT_MIN_HEADROOM_PERIOD_FRACTION;
  let snapshotDueAtMs: number | null = null;
  let snapshotImmediate: NodeJS.Immediate | null = null;
  const runPeriodicSnapshot = (): void => {
    snapshotImmediate = null;
    try {
      const written = timePhase('snapshot', () => manager.snapshotIfDirty({ defer: true }));
      if (written) logInfo('world snapshot handed to writer');
    } catch (error) {
      logError('periodic snapshot failed', error);
    }
  };
  // Runs a due snapshot right after a tick, outside its timing, once the period has headroom.
  const schedulePeriodicSnapshot = (): void => {
    if (snapshotDueAtMs === null || snapshotImmediate !== null) return;
    const overdue = performance.now() - snapshotDueAtMs >= SNAPSHOT_MAX_DEFER_MS;
    if (!overdue && tickLoop.msUntilNextTick() < snapshotMinHeadroomMs) return;
    snapshotDueAtMs = null;
    snapshotImmediate = setImmediate(runPeriodicSnapshot);
  };

  const tickLoop = startTickLoop(config.tickHz, (dt) => {
    try {
      timePhase(TICK_TOTAL_PHASE, () => manager.tick(dt));
    } finally {
      schedulePeriodicSnapshot();
    }
  });
  const tickTiming = startTickTimingReport({
    tickHz: config.tickHz,
    worldSize: () => manager.current?.world.size ?? null,
  });

  const snapshotTimer = setInterval(() => {
    snapshotDueAtMs ??= performance.now();
  }, config.snapshotIntervalS * MILLISECONDS_PER_SECOND);

  bindRoomContext({ manager, admin, restart, perfLogging });
  const serveClient = await clientBuilt(config);
  const server = new Server({ greet: false, gracefullyShutdown: false, express: httpRoutes(config, serveClient) });
  gameServer = server;
  const exitAfterShutdown = async (supervised: boolean): Promise<void> => {
    await shutdown(server);
    if (supervised && worldClosed && teardownComplete && !shutdownFailed) {
      process.exit(TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE);
    }
    process.exit(supervised || shutdownFailed ? 1 : 0);
  };
  const stopNormally = (): void => { void exitAfterShutdown(false); };
  // Windows delivers Ctrl-Break as SIGBREAK; nodemon uses SIGUSR2.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGUSR2', 'SIGBREAK'] as const) process.once(signal, stopNormally);
  process.on('uncaughtException', (error) => {
    shutdownFailed = true;
    logError('uncaught server error', error);
    stopNormally();
  });
  process.on('message', (message) => {
    if (message === SUPERVISOR_SHUTDOWN_MESSAGE) void exitAfterShutdown(true);
  });
  process.once('disconnect', stopNormally);
  gameServer.define(ROOM_NAME, TerraceRoom);

  gameServer.onBeforeShutdown(() => {
    tickLoop.stop();
    tickTiming.stop();
    clearInterval(snapshotTimer);
    if (snapshotImmediate !== null) clearImmediate(snapshotImmediate);
    snapshotImmediate = null;
    snapshotDueAtMs = null;
    try {
      logInfo(manager.shutdown() ? 'shutdown snapshot written' : 'nothing to snapshot');
      worldClosed = true;
    } catch (error) {
      logError('world shutdown failed', error);
    }
  });

  gameServer.onShutdown(() => {
    closePerfLog();
    logInfo('shutdown complete');
    teardownComplete = true;
  });

  await gameServer.listen(config.port);
  logInfo(`listening on ws://0.0.0.0:${config.port} (room "${ROOM_NAME}")`);
  logInfo(
    `an operator restart exits ${TERRACE_RESTART_EXIT_CODE}; ` +
      'a supervisor must relaunch on that code',
  );
  if (serveClient) {
    logInfo(`play at http://localhost:${config.port} (same URL on your LAN address)`);
  } else {
    logInfo(`no built client to serve — browse the Vite dev server instead (pnpm --dir client dev)`);
  }
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    logError(error.message);
  } else {
    logError('failed to start', error);
  }
  process.exitCode = 1;
});
