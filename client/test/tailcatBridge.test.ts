import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TailcatShare } from '../electron/contract.ts';
import { TailcatHost } from '../electron/tailcatBridge.ts';

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), rmSync: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));
vi.mock('node:fs', () => ({ rmSync: mocks.rmSync }));
vi.mock('../electron/appEnv.ts', () => ({ bridgePath: 'tailcat-bridge' }));

class Child extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill = vi.fn();

  ready(address: string): void {
    this.stdout.write(JSON.stringify({ address }) + '\n');
  }
}

const port = 2567;
let children: Child[];
let changes: TailcatShare[];
let host: TailcatHost;

beforeEach(() => {
  vi.useFakeTimers();
  children = [];
  changes = [];
  mocks.rmSync.mockClear();
  mocks.spawn.mockReset().mockImplementation(() => {
    const child = new Child();
    children.push(child);
    return child;
  });
  host = new TailcatHost('test-key', () => changes.push(host.current()));
});

afterEach(() => {
  for (const child of children) {
    child.stdout.destroy();
    child.stderr.destroy();
  }
  vi.useRealTimers();
});

describe('tailcat startup cancellation', () => {
  it.each(['off', 'quit'] as const)('settles a pending start at %s without helper output or exit', async (mode) => {
    const settled = vi.fn();
    const start = host.sync(true, port).then(settled);
    await vi.advanceTimersByTimeAsync(0);
    const child = children[0];
    expect(host.current()).toEqual({ phase: 'starting' });

    const halt = (mode === 'off' ? host.sync(false, port) : host.stop()).then(settled);
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(host.current()).toEqual({ phase: 'off' });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledTimes(2);
    await Promise.all([start, halt]);

    child.ready('stale');
    child.emit('exit', 1);
    if (mode === 'quit') {
      await Promise.all([host.sync(true, port), expect(host.rotate(port)).rejects.toThrow('Address rotation was cancelled.')]);
    }
    expect(children).toHaveLength(1);
    expect(mocks.rmSync).not.toHaveBeenCalled();
    expect(changes).toEqual([{ phase: 'starting' }, { phase: 'off' }]);
  });

  it('invalidates queued starts before a helper spawns', async () => {
    const start = host.sync(true, port);
    const rotate = expect(host.rotate(port)).rejects.toThrow('Address rotation was cancelled.');
    const off = host.sync(false, port);
    await Promise.all([start, rotate, off]);
    expect(children).toHaveLength(0);
    expect(mocks.rmSync).not.toHaveBeenCalled();
    expect(changes).toEqual([]);
  });

  it('publishes only the replacement when readiness was buffered before off', async () => {
    const start = host.sync(true, port);
    await vi.advanceTimersByTimeAsync(0);
    const old = children[0];
    old.ready('stale');
    const off = host.sync(false, port);
    const replacement = host.sync(true, port);
    old.emit('exit', 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(children).toHaveLength(2);
    expect(host.current()).toEqual({ phase: 'starting' });
    children[1].ready('fresh');
    await Promise.all([start, off, replacement]);
    expect(changes).toEqual([
      { phase: 'starting' },
      { phase: 'off' },
      { phase: 'starting' },
      { phase: 'ready', address: 'fresh' },
    ]);
  });

  it.each([
    ['waits for the old process to exit before rotating its key', 'never'],
    ['rejects rotation when sharing is turned off before the old process exits', 'before exit'],
    ['resolves rotation when sharing is turned off after key deletion', 'after deletion'],
  ] as const)('%s', async (_, turnOff) => {
    const start = host.sync(true, port);
    await vi.advanceTimersByTimeAsync(0);
    const old = children[0];
    old.ready('old');
    await start;

    const rotate = host.rotate(port);
    await vi.advanceTimersByTimeAsync(0);
    expect(old.kill).toHaveBeenCalledTimes(1);
    expect(mocks.rmSync).not.toHaveBeenCalled();
    if (turnOff === 'before exit') {
      await Promise.all([expect(rotate).rejects.toThrow('Address rotation was cancelled.'), host.sync(false, port)]);
      expect(mocks.rmSync).not.toHaveBeenCalled();
      expect(children).toHaveLength(1);
      return;
    }
    old.emit('exit', 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.rmSync).toHaveBeenCalledWith('test-key', { force: true });
    if (turnOff === 'after deletion') {
      await Promise.all([rotate, host.sync(false, port)]);
      expect(children[1].kill).toHaveBeenCalledTimes(1);
      expect(host.current()).toEqual({ phase: 'off' });
      return;
    }
    children[1].ready('new');
    await rotate;
    expect(host.current()).toEqual({ phase: 'ready', address: 'new' });
  });
});
