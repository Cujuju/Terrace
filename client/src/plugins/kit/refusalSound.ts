import refuseUrl from './assets/refuse.ogg?url';
import type { ClientPluginCtx } from '../types.ts';
import { createSfxBank, type SfxBank } from './sfxBank.ts';

const REFUSAL_GAIN = 0.5;
/** A held brush is refused many times a second. */
const REFUSAL_GAP_SECONDS = 0.45;

export function createRefusalSound(ctx: ClientPluginCtx): SfxBank {
  return createSfxBank(ctx, {
    urls: [refuseUrl],
    gain: REFUSAL_GAIN,
    minGapSeconds: REFUSAL_GAP_SECONDS,
  });
}
