import { createEffect, createRoot, on } from 'solid-js';
import { createRefusalSound } from '../../../client/src/plugins/kit/refusalSound.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { deniedCount } from './state.ts';

export function attachDenialSound(ctx: ClientPluginCtx): void {
  const refusal = createRefusalSound(ctx);
  createRoot((dispose) => {
    ctx.signal.addEventListener('abort', dispose, { once: true });
    createEffect(on(deniedCount, (count) => {
      if (count > 0) refusal.play();
    }, { defer: true }));
  });
}
