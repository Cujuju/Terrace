import treeFallUrl0 from './assets/tree-fall-0.ogg?url';
import treeFallUrl1 from './assets/tree-fall-1.ogg?url';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { nearestPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { FLORA_CHANGES_MESSAGE, parseChangesPayload } from '../protocol.ts';

const FALL_CARRY = 24;
const FALL_GAP_SECONDS = 1.2;

export function attachTreeSound(ctx: ClientPluginCtx): void {
  const fall = createSfxBank(ctx, {
    urls: [treeFallUrl0, treeFallUrl1],
    carry: FALL_CARRY,
    minGapSeconds: FALL_GAP_SECONDS,
  });

  ctx.onMessage(FLORA_CHANGES_MESSAGE, (payload) => {
    const at = nearestPlace(ctx, parseChangesPayload(payload)?.felled ?? []);
    if (at !== null) fall.play(at);
  });
}
