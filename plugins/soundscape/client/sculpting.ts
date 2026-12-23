import earthLoopUrl from './assets/earth-loop.ogg?url';
import thudUrl0 from './assets/earth-thud-0.ogg?url';
import thudUrl1 from './assets/earth-thud-1.ogg?url';
import thudUrl2 from './assets/earth-thud-2.ogg?url';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { groundPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx, WorldPosition } from '../../../client/src/plugins/types.ts';

const EARTH_CARRY = 30;
const EARTH_GAIN = 0.6;
const THUD_GAIN = 0.6;
const THUD_GAP_SECONDS = 0.12;

/** Longer than the wait between two dabs of a held brush. */
const STROKE_GAP_SECONDS = 0.35;

/** Heaped earth rides a little higher than earth dug away. */
const RAISING_PITCH = 1.07;
const LOWERING_PITCH = 0.93;

/** One brush, one place. */
const STROKE_ID = 0;

export function attachSculpting(ctx: ClientPluginCtx): void {
  ctx.audio.preload(earthLoopUrl);
  const earth = createLoopEmitter(ctx, earthLoopUrl, { carry: EARTH_CARRY });
  const thud = createSfxBank(ctx, {
    urls: [thudUrl0, thudUrl1, thudUrl2],
    gain: THUD_GAIN,
    carry: EARTH_CARRY,
    minGapSeconds: THUD_GAP_SECONDS,
  });

  let strokeAt: WorldPosition | null = null;
  let strokePitch = 1;
  let sinceDab = Infinity;

  // Registered last, so it hears only strokes no other plugin turned down.
  ctx.onLocalIntent((intent) => {
    const at = groundPlace(ctx, intent.x, intent.y);
    if (at === null) return true;
    if (strokeAt === null) thud.play(at);
    strokeAt = at;
    strokePitch = intent.dir > 0 ? RAISING_PITCH : LOWERING_PITCH;
    sinceDab = 0;
    return true;
  });

  ctx.onWorldReset(() => {
    strokeAt = null;
  });

  ctx.onFrame((dt) => {
    sinceDab += dt;
    if (sinceDab > STROKE_GAP_SECONDS) strokeAt = null;
    earth.begin();
    if (strokeAt !== null) {
      earth.add(STROKE_ID, strokeAt.x, strokeAt.y, strokeAt.z, EARTH_GAIN, strokePitch);
    }
    earth.end();
  });
}
