import stoneSetUrl from './assets/stone-set.ogg?url';
import templeFallUrl from './assets/temple-fall.ogg?url';
import { createRefusalSound } from '../../../client/src/plugins/kit/refusalSound.ts';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { groundPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import {
  TEMPLE_REFUSED_MESSAGE,
  TEMPLE_STATE_MESSAGE,
  parseTempleStatePayload,
  type TempleCell,
} from '../protocol.ts';

const TEMPLE_CARRY = 40;

export function attachTempleSound(ctx: ClientPluginCtx): void {
  const stoneSet = createSfxBank(ctx, { urls: [stoneSetUrl], carry: TEMPLE_CARRY });
  const fall = createSfxBank(ctx, { urls: [templeFallUrl], carry: TEMPLE_CARRY });
  const refusal = createRefusalSound(ctx);

  /** Undefined until the first state: a temple already standing was not just built. */
  let standing: TempleCell | null | undefined;

  ctx.onWorldReset(() => {
    standing = undefined;
  });

  ctx.onMessage(TEMPLE_STATE_MESSAGE, (payload) => {
    const before = standing;
    const now = parseTempleStatePayload(payload);
    standing = now;
    if (before === undefined) return;
    if (now === null) {
      if (before !== null) fall.play(groundPlace(ctx, before.x, before.y) ?? undefined);
      return;
    }
    if (before?.x === now.x && before.y === now.y) return;
    stoneSet.play(groundPlace(ctx, now.x, now.y) ?? undefined);
  });

  ctx.onMessage(TEMPLE_REFUSED_MESSAGE, () => refusal.play());
}
