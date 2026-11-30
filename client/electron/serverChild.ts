// The embedded world server: Terrace's own server, run under Electron's Node as a child and supervised.
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import {
  SUPERVISOR_SHUTDOWN_MESSAGE,
  TERRACE_RESTART_EXIT_CODE,
  TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE,
  TERRACE_STACK_RESTART_EXIT_CODE,
} from '../../server/src/supervisor-protocol.ts';
import { clientDist, isPackaged, pluginsDir, serverCwd, serverEntry } from './appEnv.ts';
import { loopbackOrigin, probeServer } from './serverProbe.ts';

const PORT_POLL_INTERVAL_MS = 250;
/** A large world loads for tens of seconds before the server listens. */
export const SERVER_READY_TIMEOUT_MS = 120_000;
/** The shutdown snapshot of a large world takes seconds; past this the child is killed. */
const GRACEFUL_STOP_TIMEOUT_MS = 15_000;
const MAX_CRASH_RESTARTS = 3;
const CRASH_BACKOFF_MS = 1_000;
/** A server that lived this long was running, not failing at boot: its crash count starts over. */
const CRASH_WINDOW_MS = 60_000;

const WORLDS_DIR_NAME = 'worlds';
const LEGACY_DB_NAME = 'world.db';
const LOG_DIR_NAME = 'logs';
const LOG_FILE_NAME = 'server.log';

export interface ServerLaunch {
  port: number;
  dataDir: string;
  rollbackKey: string;
  worldAdminKey: string;
}

export const serverLogPath = (dataDir: string): string => join(dataDir, LOG_DIR_NAME, LOG_FILE_NAME);

interface ServerChild {
  proc: ChildProcess;
  port: number;
  exited: Promise<boolean>;
}

export class ServerSupervisor {
  private child: ServerChild | null = null;
  private log: WriteStream | null = null;
  private logPath: string | null = null;
  private crashRestart: NodeJS.Timeout | null = null;
  private wanted = false;
  private stopping = false;
  private closing = false;
  private shutdownConfirmed = true;
  private crashes = 0;
  private transition: Promise<void> = Promise.resolve();
  private restartTask: Promise<void> | null = null;
  private readonly launch: () => ServerLaunch;
  private readonly onGaveUp: (logPath: string) => void;

  /** `launch` is read at each start, so a restart picks up changed settings; `onGaveUp` runs once crash restarts are spent. */
  constructor(
    launch: () => ServerLaunch,
    onGaveUp: (logPath: string) => void,
  ) {
    this.launch = launch;
    this.onGaveUp = onGaveUp;
  }

  start(): Promise<void> {
    if (this.closing) return Promise.resolve();
    this.wanted = true;
    return this.enqueue(() => this.startChild());
  }

  private enqueue(run: () => void | Promise<void>): Promise<void> {
    const task = this.transition.then(run);
    this.transition = task.catch(() => {});
    return task;
  }

  private cancelCrashRestart(): void {
    if (this.crashRestart !== null) clearTimeout(this.crashRestart);
    this.crashRestart = null;
  }

  private startChild(): void {
    if (!this.wanted || this.stopping || this.closing || this.child !== null) return;
    this.cancelCrashRestart();
    const { port, dataDir, rollbackKey, worldAdminKey } = this.launch();
    mkdirSync(join(dataDir, LOG_DIR_NAME), { recursive: true });
    const logPath = serverLogPath(dataDir);
    // One app run's output per data folder: truncated when first opened, appended across restarts.
    if (logPath !== this.logPath) {
      this.log?.end();
      this.log = createWriteStream(logPath, { flags: 'w' });
      this.logPath = logPath;
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(port),
      WORLDS_DIR: join(dataDir, WORLDS_DIR_NAME),
      DB_PATH: join(dataDir, LEGACY_DB_NAME),
      // A key in the environment wins over the saved one.
      ROLLBACK_KEY: process.env['ROLLBACK_KEY'] ?? rollbackKey,
      WORLD_ADMIN_KEY: process.env['WORLD_ADMIN_KEY'] ?? worldAdminKey,
      ...(isPackaged
        ? {
            NODE_ENV: 'production',
            // A packaged build has no git history to derive its build identity from.
            TERRACE_VERSION: app.getVersion(),
            PLUGINS_DIR: pluginsDir,
            CLIENT_DIST_PATH: clientDist,
          }
        : {}),
    };
    this.shutdownConfirmed = false;
    const proc = spawn(process.execPath, [serverEntry], {
      cwd: serverCwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true,
    });
    let resolveExit!: (confirmed: boolean) => void;
    const child: ServerChild = {
      proc,
      port,
      exited: new Promise<boolean>((resolve) => { resolveExit = resolve; }),
    };
    this.child = child;
    const startedAt = Date.now();
    proc.stdout?.on('data', (chunk: Buffer) => this.record(chunk, process.stdout));
    proc.stderr?.on('data', (chunk: Buffer) => this.record(chunk, process.stderr));
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      resolveExit(code === TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE && signal === null);
      if (this.child !== child) return;
      this.note(`server exited code=${String(code)} signal=${String(signal)}`);
      this.child = null;
      if (!this.wanted || this.stopping) return;
      if (code === TERRACE_RESTART_EXIT_CODE || code === TERRACE_STACK_RESTART_EXIT_CODE) {
        void this.enqueue(() => this.startChild());
        return;
      }
      if (Date.now() - startedAt >= CRASH_WINDOW_MS) this.crashes = 0;
      if (this.crashes >= MAX_CRASH_RESTARTS) {
        this.onGaveUp(logPath);
        return;
      }
      this.crashes += 1;
      this.note(`restart ${this.crashes}/${MAX_CRASH_RESTARTS} after a crash`);
      this.crashRestart = setTimeout(() => {
        this.crashRestart = null;
        void this.enqueue(() => this.startChild());
      }, CRASH_BACKOFF_MS * this.crashes);
    };
    proc.once('exit', onExit);
    proc.once('error', (error) => {
      this.note(`server process error: ${error.message}`);
      if (proc.pid === undefined) onExit(null, null);
    });
  }

  /** Resolves true once a Terrace server answers on the port; false when none has within the timeout, or this one is not running. */
  async ready(): Promise<boolean> {
    const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
    while (Date.now() < deadline && this.wanted && !this.stopping) {
      await this.transition;
      const child = this.child;
      if (child !== null && (await probeServer(loopbackOrigin(child.port))).kind === 'terrace'
        && this.child === child && this.wanted && !this.stopping) {
        return true;
      }
      await new Promise((r) => setTimeout(r, PORT_POLL_INTERVAL_MS));
    }
    return false;
  }

  /** Closes this supervisor and reports whether its last owned child confirmed shutdown. */
  stop(): Promise<boolean> {
    this.closing = true;
    this.wanted = false;
    this.cancelCrashRestart();
    return this.enqueue(() => this.stopChild()).then(() => this.shutdownConfirmed);
  }

  private async stopChild(): Promise<void> {
    const child = this.child;
    if (child === null) return;
    const { proc } = child;
    this.stopping = true;
    let forced = false;
    const kill = (signal?: NodeJS.Signals): void => {
      forced = true;
      proc.kill(signal);
    };
    const timer = setTimeout(() => kill('SIGKILL'), GRACEFUL_STOP_TIMEOUT_MS);
    try {
      if (proc.connected) {
        proc.send(SUPERVISOR_SHUTDOWN_MESSAGE, (error) => {
          if (error !== null && this.child === child) kill();
        });
      } else kill();
    } catch {
      if (this.child === child) kill();
    }
    try {
      this.shutdownConfirmed = (await child.exited) && !forced;
    } finally {
      clearTimeout(timer);
      this.stopping = false;
    }
  }

  restart(): Promise<void> {
    if (this.closing) return Promise.resolve();
    if (this.restartTask !== null) return this.restartTask;
    this.wanted = true;
    this.cancelCrashRestart();
    const task = this.enqueue(async () => {
      await this.stopChild();
      this.crashes = 0;
      this.startChild();
    });
    this.restartTask = task;
    const clear = (): void => { if (this.restartTask === task) this.restartTask = null; };
    void task.then(clear, clear);
    return task;
  }

  /** Ends the log; call once the server has stopped for good. */
  close(): void {
    this.log?.end();
    this.log = null;
    this.logPath = null;
  }

  private record(chunk: Buffer, to: NodeJS.WriteStream): void {
    to.write(chunk);
    this.log?.write(chunk);
  }

  private note(message: string): void {
    this.record(Buffer.from(`${new Date().toISOString()} [desktop] ${message}\n`), process.stdout);
  }
}
