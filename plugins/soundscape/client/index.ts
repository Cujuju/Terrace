import type { ClientPluginCtx, TerraceClientPlugin } from '../../../client/src/plugins/types.ts';
import { attachAir } from './air.ts';
import { attachRunningWater } from './runningWater.ts';
import { attachSculpting } from './sculpting.ts';

export const SOUNDSCAPE_PLUGIN_NAME = 'soundscape';

const SOUNDSCAPE_DRAW_OBJECTS = 0;

export const clientPlugin: TerraceClientPlugin = {
  name: SOUNDSCAPE_PLUGIN_NAME,

  drawBudget: SOUNDSCAPE_DRAW_OBJECTS,

  clientOnly: true,

  attach(ctx: ClientPluginCtx): void {
    attachAir(ctx);
    attachRunningWater(ctx);
    attachSculpting(ctx);
  },
};
