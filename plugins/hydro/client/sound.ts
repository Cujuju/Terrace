import splashUrl0 from './assets/splash-0.ogg?url';
import splashUrl1 from './assets/splash-1.ogg?url';
import splashUrl2 from './assets/splash-2.ogg?url';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { nearestPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { HYDRO_CHANGES_MESSAGE, parseChangesPayload } from '../protocol.ts';

const SPLASH_CARRY = 28;
const SPLASH_GAP_SECONDS = 0.15;

export function attachSplashSound(ctx: ClientPluginCtx): void {
  const splash = createSfxBank(ctx, {
    urls: [splashUrl0, splashUrl1, splashUrl2],
    carry: SPLASH_CARRY,
    minGapSeconds: SPLASH_GAP_SECONDS,
  });

  ctx.onMessage(HYDRO_CHANGES_MESSAGE, (payload) => {
    const at = nearestPlace(ctx, parseChangesPayload(payload)?.poured ?? []);
    if (at !== null) splash.play(at);
  });
}
