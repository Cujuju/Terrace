import { describe, expect, it, vi } from 'vitest';
import {
  CDP_ADDRESS_SWITCH,
  CDP_LOOPBACK_ADDRESS,
  CDP_PORT_SWITCH,
  DEV_CDP_PORT_ENV,
  configureDevCdp,
  resolveDevCdpPort,
} from '../electron/devCdp.ts';

function fakeCommandLine(existingSwitches: readonly string[] = []) {
  const existing = new Set(existingSwitches);
  return {
    hasSwitch: vi.fn((name: string) => existing.has(name)),
    appendSwitch: vi.fn<(switchName: string, value?: string) => void>(),
  };
}

describe('resolveDevCdpPort', () => {
  it.each([undefined, '', '   ', '0', ' 0 '])('uses ephemeral port for %j', (raw) => {
    expect(resolveDevCdpPort(raw)).toBe(0);
  });

  it.each([
    ['1', 1],
    ['9222', 9222],
    [' 9333 ', 9333],
    ['65534', 65534],
  ])('parses fixed port %j as %d', (raw, expected) => {
    expect(resolveDevCdpPort(raw)).toBe(expected);
  });

  it.each(['off', 'OFF', 'false', 'False', 'disabled', 'DISABLED', 'none', ' none '])(
    'disables CDP for opt-out value %j',
    (raw) => {
      expect(resolveDevCdpPort(raw)).toBeNull();
    },
  );

  it.each(['-1', '65535', '65536', '99999', 'abc', '9222.5', '0x2406', '1e3', '09222', '00', '9222abc'])(
    'disables CDP for invalid value %j',
    (raw) => {
      expect(resolveDevCdpPort(raw)).toBeNull();
    },
  );
});

describe('configureDevCdp', () => {
  it('enables loopback ephemeral CDP by default for unpackaged dev runs', () => {
    const commandLine = fakeCommandLine();
    const port = configureDevCdp(commandLine, { isPackaged: false, env: {}, argv: ['electron', '.'] });
    expect(port).toBe(0);
    expect(commandLine.appendSwitch.mock.calls).toEqual([
      [CDP_ADDRESS_SWITCH, CDP_LOOPBACK_ADDRESS],
      [CDP_PORT_SWITCH, '0'],
    ]);
  });

  it('applies a fixed port from TERRACE_CDP_PORT', () => {
    const commandLine = fakeCommandLine();
    const port = configureDevCdp(commandLine, {
      isPackaged: false,
      env: { [DEV_CDP_PORT_ENV]: '9229' },
      argv: ['electron', '.'],
    });
    expect(port).toBe(9229);
    expect(commandLine.appendSwitch.mock.calls).toEqual([
      [CDP_ADDRESS_SWITCH, CDP_LOOPBACK_ADDRESS],
      [CDP_PORT_SWITCH, '9229'],
    ]);
  });

  it.each(['off', 'false', 'disabled', 'none', 'invalid'])(
    'skips CDP when TERRACE_CDP_PORT is %j',
    (value) => {
      const commandLine = fakeCommandLine();
      const port = configureDevCdp(commandLine, {
        isPackaged: false,
        env: { [DEV_CDP_PORT_ENV]: value },
        argv: ['electron', '.'],
      });
      expect(port).toBeNull();
      expect(commandLine.appendSwitch).not.toHaveBeenCalled();
    },
  );

  it('never enables CDP in packaged builds', () => {
    const commandLine = fakeCommandLine();
    const port = configureDevCdp(commandLine, {
      isPackaged: true,
      env: { [DEV_CDP_PORT_ENV]: '9229' },
      argv: ['Terrace.exe'],
    });
    expect(port).toBeNull();
    expect(commandLine.appendSwitch).not.toHaveBeenCalled();
  });

  it.each(['production', 'PRODUCTION', ' production '])(
    'never enables CDP when NODE_ENV is %j',
    (nodeEnv) => {
      const commandLine = fakeCommandLine();
      const port = configureDevCdp(commandLine, {
        isPackaged: false,
        env: { NODE_ENV: nodeEnv, [DEV_CDP_PORT_ENV]: '9229' },
        argv: ['electron', '.'],
      });
      expect(port).toBeNull();
      expect(commandLine.appendSwitch).not.toHaveBeenCalled();
    },
  );

  it('backs off when commandLine already has remote-debugging-port', () => {
    const commandLine = fakeCommandLine([CDP_PORT_SWITCH]);
    const port = configureDevCdp(commandLine, { isPackaged: false, env: {}, argv: ['electron', '.'] });
    expect(port).toBeNull();
    expect(commandLine.appendSwitch).not.toHaveBeenCalled();
  });

  it.each([
    [['electron', '.', '--remote-debugging-port=9222']],
    [['electron', '.', '--remote-debugging-port=0']],
    [['electron', '.', '--remote-debugging-port', '9222']],
    [['electron', '--remote-debugging-port=9333', '.']],
  ])('backs off when argv explicitly passes remote-debugging-port: %j', (argv) => {
    const commandLine = fakeCommandLine();
    const port = configureDevCdp(commandLine, { isPackaged: false, env: {}, argv });
    expect(port).toBeNull();
    expect(commandLine.appendSwitch).not.toHaveBeenCalled();
  });

  it('ignores --remote-debugging-port after end-of-options separator and unrelated flags', () => {
    const afterSeparator = fakeCommandLine();
    expect(
      configureDevCdp(afterSeparator, {
        isPackaged: false,
        env: {},
        argv: ['electron', '.', '--', '--remote-debugging-port=9222'],
      }),
    ).toBe(0);
    expect(afterSeparator.appendSwitch).toHaveBeenCalledTimes(2);

    const similarFlag = fakeCommandLine();
    expect(
      configureDevCdp(similarFlag, {
        isPackaged: false,
        env: {},
        argv: ['electron', '.', '--remote-debugging-port-extra=9222'],
      }),
    ).toBe(0);
    expect(similarFlag.appendSwitch).toHaveBeenCalledTimes(2);
  });
});
