import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPERVISOR_SHUTDOWN_MESSAGE, TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE } from '../../server/src/supervisor-protocol.ts';
import { installQuitHandler, restartApp } from '../electron/restart.ts';
import { ServerSupervisor } from '../electron/serverChild.ts';
import { Updates } from '../electron/updates.ts';

const mocks = vi.hoisted(() => ({
  app: { on: vi.fn(), once: vi.fn(), quit: vi.fn(), relaunch: vi.fn() },
  spawn: vi.fn(),
  arm: vi.fn(),
}));

vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));
vi.mock('node:fs', () => ({ mkdirSync: vi.fn(), createWriteStream: () => ({ write: vi.fn(), end: vi.fn() }) }));
vi.mock('electron', () => ({ app: mocks.app, net: {} }));
vi.mock('../electron/appEnv.ts', () => ({ clientDist: '', isPackaged: false, pluginsDir: '', serverCwd: '', serverEntry: '', APP_NAME: 'Terrace' }));
vi.mock('../electron/settingsFile.ts', () => ({ profilePath: () => 'test' }));
vi.mock('@cujuju/electron-updates', () => ({
  createUpdater: () => ({
    on: vi.fn(),
    setAutoCheck: vi.fn(),
    check: vi.fn().mockResolvedValue(undefined),
    status: () => ({ state: 'ready', version: '2.0.0', nightly: false }),
    installOnQuit: mocks.arm,
  }),
}));

class Child extends EventEmitter {
  pid = 1;
  connected = true;
  send = vi.fn((_message: string, complete: (error: Error | null) => void) => complete(null));
  kill = vi.fn();
}

let supervisor: ServerSupervisor;
let updates: Updates;
const quit = vi.fn<() => void>();
let child: Child;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('__UPDATE_PUBLIC_KEY__', 'configured');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  child = new Child();
  mocks.spawn.mockReturnValue(child);
  supervisor = new ServerSupervisor(() => ({ port: 2567, dataDir: 'test', rollbackKey: '', worldAdminKey: '' }), vi.fn());
  const appEvents = new EventEmitter();
  appEvents.on('quit', quit);
  mocks.app.on.mockImplementation(appEvents.on.bind(appEvents));
  mocks.app.once.mockImplementation(appEvents.once.bind(appEvents));
  mocks.app.quit.mockImplementation(() => {
    const event = { preventDefault: vi.fn() };
    appEvents.emit('before-quit', event);
    if (event.preventDefault.mock.calls.length !== 0) return;
    appEvents.emit('will-quit');
    appEvents.emit('quit');
  });
  updates = new Updates(vi.fn());
  installQuitHandler(() => supervisor.stop(), (relaunch) => updates.armOnQuit(relaunch));
});

afterEach(() => {
  supervisor.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); };

describe('desktop update shutdown', () => {
  it.each([false, true])('arms only after acknowledgment, relaunch=%s', async (relaunch) => {
    await supervisor.start();
    if (relaunch) updates.install();
    else mocks.app.quit();
    await settle();
    expect(child.send).toHaveBeenCalledWith(SUPERVISOR_SHUTDOWN_MESSAGE, expect.any(Function));
    expect(quit).not.toHaveBeenCalled();
    expect(mocks.arm).not.toHaveBeenCalled();
    child.emit('exit', TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE, null);
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(mocks.arm).toHaveBeenCalledExactlyOnceWith(relaunch);
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
  });

  it.each([0, 1])('relaunches normally on unconfirmed exit %s', async (code) => {
    await supervisor.start();
    restartApp();
    await settle();
    child.emit('exit', code, null);
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(mocks.arm).not.toHaveBeenCalled();
    expect(mocks.app.relaunch).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('shutdown unconfirmed'));
  });

  it('rejects a late acknowledgment after the stop timeout', async () => {
    await supervisor.start();
    mocks.app.quit();
    await settle();
    await vi.runOnlyPendingTimersAsync();
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    child.emit('exit', TERRACE_SHUTDOWN_CONFIRMED_EXIT_CODE, null);
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(mocks.arm).not.toHaveBeenCalled();
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
  });

  it('rejects a crashed child when final quit prevents its replacement', async () => {
    await supervisor.start();
    child.emit('exit', 1, null);
    mocks.app.quit();
    await Promise.all([supervisor.start(), supervisor.restart()]);
    await vi.runAllTimersAsync();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(quit).toHaveBeenCalledTimes(1);
    expect(mocks.arm).not.toHaveBeenCalled();
  });

  it('installs when the session never owned a server', async () => {
    mocks.app.quit();
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(mocks.arm).toHaveBeenCalledExactlyOnceWith(false);
  });
});
