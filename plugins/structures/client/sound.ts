import buildUrl0 from './assets/build-0.ogg?url';
import buildUrl1 from './assets/build-1.ogg?url';
import buildUrl2 from './assets/build-2.ogg?url';
import collapseUrl0 from './assets/collapse-0.ogg?url';
import collapseUrl1 from './assets/collapse-1.ogg?url';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { nearestPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { STRUCTURES_CHANGES_MESSAGE, parseChangesPayload } from '../protocol.ts';

const BUILD_CARRY = 20;
const BUILD_GAIN = 0.6;
const COLLAPSE_CARRY = 32;

/** A growing town founds homes in runs; one crew heard at a time is enough. */
const BUILD_GAP_SECONDS = 2.5;
const COLLAPSE_GAP_SECONDS = 0.5;

export function attachStructureSound(ctx: ClientPluginCtx): void {
  const build = createSfxBank(ctx, {
    urls: [buildUrl0, buildUrl1, buildUrl2],
    gain: BUILD_GAIN,
    carry: BUILD_CARRY,
    minGapSeconds: BUILD_GAP_SECONDS,
  });
  const collapse = createSfxBank(ctx, {
    urls: [collapseUrl0, collapseUrl1],
    carry: COLLAPSE_CARRY,
    minGapSeconds: COLLAPSE_GAP_SECONDS,
  });

  ctx.onMessage(STRUCTURES_CHANGES_MESSAGE, (payload) => {
    const changes = parseChangesPayload(payload);
    if (changes === null) return;
    const built = nearestPlace(ctx, [...changes.founded, ...changes.upgraded]);
    if (built !== null) build.play(built);
    const fallen = nearestPlace(ctx, changes.demolished);
    if (fallen !== null) collapse.play(fallen);
  });
}
