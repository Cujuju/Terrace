// The tailcat helper (tools/tailcat-bridge) as a child: sharing this machine's world at a tailcat address.
import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { bridgePath } from './appEnv.ts';
import type { TailcatShare } from './contract.ts';

/** Estimate: a DERP map fetch, relay pick and connect on a slow link, with margin. */
const BRIDGE_READY_TIMEOUT_MS = 30_000;
/** How much of the helper's stderr a failure quotes. */
const STDERR_TAIL_CHARS = 500;

interface Bridge {
  proc: ChildProcess;
  ready: Promise<string | null>;
  exited: Promise<void>;
  cancel: () => void;
}

/** Starts the helper with stdin open so it exits when this process does. */
function spawnBridge(args: string[]): Bridge {
  const proc = spawn(bridgePath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise<void>((resolve) => {
    proc.once('exit', () => resolve());
    proc.once('close', () => resolve());
  });
  let cancel!: () => void;
  const ready = new Promise<string | null>((resolve, reject) => {
    let stderr = '';
    let settled = false;
    const settle = (err: Error | null, address: string | null = null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err !== null) reject(err);
      else resolve(address);
    };
    cancel = () => {
      settle(null);
      proc.kill();
    };
    const timer = setTimeout(() => settle(new Error('The tailcat helper did not start in time.')), BRIDGE_READY_TIMEOUT_MS);
    proc.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS); });
    proc.once('error', (err: NodeJS.ErrnoException) =>
      settle(new Error(err.code === 'ENOENT' ? `The tailcat helper is missing at ${bridgePath}.` : err.message)),
    );
    proc.once('exit', (code) => settle(new Error(`The tailcat helper exited (code ${String(code)}). ${stderr}`.trim())));
    if (proc.stdout === null) return settle(new Error('The tailcat helper has no output.'));
    createInterface({ input: proc.stdout }).once('line', (line) => {
      if (settled) return;
      let ready: Record<string, unknown>;
      try {
        ready = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return settle(new Error(`The tailcat helper said: ${line}`));
      }
      if (typeof ready['error'] === 'string') return settle(new Error(ready['error']));
      const address = ready['address'];
      if (typeof address !== 'string') return settle(new Error('The tailcat helper gave no address.'));
      settle(null, address);
    });
  });
  return { proc, ready, exited, cancel };
}

/** Shares the local server over tailcat while wanted. The key file keeps the address across runs. */
export class TailcatHost {
  private share: TailcatShare = { phase: 'off' };
  private running: { bridge: Bridge; port: number } | null = null;
  private queue: Promise<void> = Promise.resolve();
  private lastExit: Promise<void> = Promise.resolve();
  private cancelExitWait: (() => void) | undefined;
  private generation = 0;
  private stopped = false;
  private readonly keyFile: string;
  private readonly onChange: () => void;

  constructor(keyFile: string, onChange: () => void) {
    this.keyFile = keyFile;
    this.onChange = onChange;
  }

  current(): TailcatShare {
    return this.share;
  }

  /** Shares `port` when `want`, else stops; a changed port restarts the helper. */
  sync(want: boolean, port: number): Promise<void> {
    return want ? this.enqueue(port, false) : this.cancel();
  }

  /** A fresh key, so a fresh address: nobody holding the old one can connect. */
  rotate(port: number): Promise<void> {
    return this.enqueue(port, true);
  }

  stop(): Promise<void> {
    this.stopped = true;
    return this.cancel();
  }

  private async cancel(): Promise<void> {
    this.generation++;
    this.cancelExitWait?.();
    this.stopNow();
  }

  private enqueue(port: number, rotateKey: boolean): Promise<void> {
    const generation = this.generation;
    const checkCanceled = (): boolean => {
      if (!this.stopped && generation === this.generation) return false;
      if (rotateKey) throw new Error('Address rotation was cancelled.');
      return true;
    };
    const task = this.queue.then(async () => {
      if (checkCanceled()) return;
      if (!rotateKey && this.running?.port === port && this.share.phase === 'ready') return;
      this.stopNow();
      if (checkCanceled()) return;
      // The old helper can write its key until it exits.
      const canceled = new Promise<void>((resolve) => { this.cancelExitWait = resolve; });
      await Promise.race([this.lastExit, canceled]);
      this.cancelExitWait = undefined;
      if (checkCanceled()) return;
      if (rotateKey) rmSync(this.keyFile, { force: true });
      await this.startNow(port, generation);
    });
    this.queue = task.catch(() => {});
    return task;
  }

  private set(share: TailcatShare): void {
    this.share = share;
    this.onChange();
  }

  private async startNow(port: number, generation: number): Promise<void> {
    this.set({ phase: 'starting' });
    if (generation !== this.generation) return;
    let bridge: Bridge | undefined;
    let address: string | null;
    try {
      bridge = spawnBridge(['host', `--local-port=${String(port)}`, `--key-file=${this.keyFile}`]);
      this.running = { bridge, port };
      this.lastExit = bridge.exited;
      address = await bridge.ready;
    } catch (err) {
      if (generation !== this.generation) return;
      this.running = null;
      bridge?.cancel();
      return this.set({ phase: 'failed', message: err instanceof Error ? err.message : String(err) });
    }
    if (this.running?.bridge !== bridge || address === null) return;
    bridge.proc.once('exit', (code) => {
      if (this.running?.bridge !== bridge) return;
      this.running = null;
      this.set({ phase: 'failed', message: `The tailcat helper stopped (code ${String(code)}).` });
    });
    this.set({ phase: 'ready', address });
  }

  private stopNow(): void {
    const running = this.running;
    this.running = null;
    running?.bridge.cancel();
    if (this.share.phase !== 'off') this.set({ phase: 'off' });
  }
}
