import type { ClientPluginCtx } from '../types.ts';

const DAYNIGHT_PLUGIN = 'daynight';
const PHASE_GAUGE = 'phase';

/** A world without a day cycle stays at noon. */
const NOON_PHASE = 0.25;

/** 1 at noon, 0 at dawn and dusk, -1 at midnight. */
export function daylight(ctx: ClientPluginCtx): number {
  return Math.sin((ctx.gauge(DAYNIGHT_PLUGIN, PHASE_GAUGE) ?? NOON_PHASE) * Math.PI * 2);
}
