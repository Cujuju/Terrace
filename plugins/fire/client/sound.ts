import fireLoopUrl from './assets/fire-loop.ogg?url';
import igniteUrl0 from './assets/ignite-0.ogg?url';
import igniteUrl1 from './assets/ignite-1.ogg?url';
import igniteUrl2 from './assets/ignite-2.ogg?url';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { nearestPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { FIRE_CHANGES_MESSAGE, parseChangesPayload } from '../protocol.ts';
import type { FireInstance } from './flames/types.ts';

const BURNING_CARRY = 16;
const IGNITION_CARRY = 24;
const IGNITION_GAIN = 0.6;

/** A spreading front lights cells several times a second; it is one roar, not many. */
const IGNITION_GAP_SECONDS = 0.6;

/** Pitches repeat every few flames, so neighbours never beat together. */
const PITCH_STEPS = 5;
const PITCH_STEP = 0.04;
const LOWEST_PITCH = 0.92;

export function attachFireSound(ctx: ClientPluginCtx, burning: readonly FireInstance[]): void {
  const flames = createLoopEmitter(ctx, fireLoopUrl, { carry: BURNING_CARRY });
  const ignition = createSfxBank(ctx, {
    urls: [igniteUrl0, igniteUrl1, igniteUrl2],
    gain: IGNITION_GAIN,
    carry: IGNITION_CARRY,
    minGapSeconds: IGNITION_GAP_SECONDS,
  });

  ctx.onMessage(FIRE_CHANGES_MESSAGE, (payload) => {
    const at = nearestPlace(ctx, parseChangesPayload(payload)?.ignited ?? []);
    if (at !== null) ignition.play(at);
  });

  ctx.onFrame(() => {
    flames.begin();
    for (const fire of burning) {
      const pitch = LOWEST_PITCH + (fire.key % PITCH_STEPS) * PITCH_STEP;
      flames.add(fire.key, fire.x, fire.groundY, fire.z, fire.intensity, pitch);
    }
    flames.end();
  });
}
