// Loopback DevTools Protocol defaults for unpackaged dev runs; packaged and production runs stay off.
import { MAX_PORT, MIN_PORT } from './contract.ts';

export const DEV_CDP_PORT_ENV = 'TERRACE_CDP_PORT';
export const CDP_LOOPBACK_ADDRESS = '127.0.0.1';
export const CDP_PORT_SWITCH = 'remote-debugging-port';
export const CDP_ADDRESS_SWITCH = 'remote-debugging-address';

const EPHEMERAL_PORT = 0;
/** Electron's DevTools parser uses a strict upper bound below MAX_PORT and falls back to ephemeral. */
const MAX_CDP_PORT = MAX_PORT - 1;
const PRODUCTION_ENV = 'production';
const DISABLED_VALUES = new Set(['off', 'false', 'disabled', 'none']);
const DECIMAL_INT = /^(?:0|[1-9]\d*)$/;

export interface CommandLineSwitches {
  hasSwitch(switchName: string): boolean;
  appendSwitch(switchName: string, value?: string): void;
}

export interface DevCdpOptions {
  isPackaged: boolean;
  env?: NodeJS.ProcessEnv;
  argv?: readonly string[];
}

/** Parses TERRACE_CDP_PORT: unset, blank, or zero gives an ephemeral port; disabled or invalid gives null. */
export function resolveDevCdpPort(raw: string | undefined): number | null {
  const trimmed = raw?.trim();
  if (trimmed === undefined || trimmed === '') return EPHEMERAL_PORT;
  if (DISABLED_VALUES.has(trimmed.toLowerCase())) return null;
  if (!DECIMAL_INT.test(trimmed)) return null;
  const port = Number(trimmed);
  if (port === EPHEMERAL_PORT) return EPHEMERAL_PORT;
  return port >= MIN_PORT && port <= MAX_CDP_PORT ? port : null;
}

function hasExplicitCdpPortArg(argv: readonly string[]): boolean {
  const bareFlag = `--${CDP_PORT_SWITCH}`;
  const valuePrefix = `${bareFlag}=`;
  for (const arg of argv) {
    if (arg === '--') break;
    if (arg === bareFlag || arg.startsWith(valuePrefix)) return true;
  }
  return false;
}

/** Appends loopback CDP switches for unpackaged dev launches unless disabled or passed on the CLI. */
export function configureDevCdp(
  commandLine: CommandLineSwitches,
  { isPackaged, env = process.env, argv = process.argv }: DevCdpOptions,
): number | null {
  if (isPackaged || env['NODE_ENV']?.trim().toLowerCase() === PRODUCTION_ENV) return null;
  if (commandLine.hasSwitch(CDP_PORT_SWITCH) || hasExplicitCdpPortArg(argv)) return null;
  const port = resolveDevCdpPort(env[DEV_CDP_PORT_ENV]);
  if (port === null) return null;
  commandLine.appendSwitch(CDP_ADDRESS_SWITCH, CDP_LOOPBACK_ADDRESS);
  commandLine.appendSwitch(CDP_PORT_SWITCH, String(port));
  return port;
}
