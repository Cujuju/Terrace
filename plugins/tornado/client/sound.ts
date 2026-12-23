import tornadoLoopUrl from './assets/tornado-loop.ogg?url';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import type { FunnelSource } from './funnel.ts';

const FUNNEL_CARRY = 50;

export function attachTornadoSound(ctx: ClientPluginCtx, funnels: readonly FunnelSource[]): void {
  const roar = createLoopEmitter(ctx, tornadoLoopUrl, { carry: FUNNEL_CARRY });

  ctx.onFrame(() => {
    roar.begin();
    for (const funnel of funnels) {
      roar.add(funnel.id, funnel.x, funnel.groundY, funnel.z, funnel.intensity);
    }
    roar.end();
  });
}
