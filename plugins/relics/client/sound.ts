import castUrl from './assets/cast.ogg?url';
import collectUrl from './assets/collect.ogg?url';
import quakeUrl from './assets/quake.ogg?url';
import { createRefusalSound } from '../../../client/src/plugins/kit/refusalSound.ts';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { groundPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import {
  CAST_DENIED_MESSAGE,
  SKILLS_MESSAGE,
  parseSkillsPayload,
  type CastPayload,
  type SkillId,
} from '../protocol.ts';

const COLLECT_GAIN = 0.7;
const CAST_CARRY = 45;
const QUAKE_CARRY = 80;

export function attachRelicSound(
  ctx: ClientPluginCtx,
  /** The cast sent and not yet answered; reading it takes it. */
  takeSentCast: () => CastPayload | null,
): void {
  // A tuned chime and spell keep their pitch.
  const collect = createSfxBank(ctx, { urls: [collectUrl], gain: COLLECT_GAIN, rateSpread: 0 });
  const cast = createSfxBank(ctx, { urls: [castUrl], carry: CAST_CARRY, rateSpread: 0 });
  const quake = createSfxBank(ctx, { urls: [quakeUrl], carry: QUAKE_CARRY });
  const refusal = createRefusalSound(ctx);

  /** Null until the first list: skills held before joining were not just collected. */
  let cooldowns: ReadonlyMap<SkillId, number> | null = null;

  ctx.onWorldReset(() => {
    cooldowns = null;
    takeSentCast();
  });

  ctx.onMessage(SKILLS_MESSAGE, (payload) => {
    const skills = parseSkillsPayload(payload);
    const before = cooldowns;
    cooldowns = new Map(skills.map((skill) => [skill.id, skill.cooldownRemainingS]));
    if (before === null) return;
    if (skills.some((skill) => !before.has(skill.id))) collect.play();

    const started = skills.some(
      (skill) => skill.cooldownRemainingS > (before.get(skill.id) ?? Infinity),
    );
    if (!started) return;
    const sent = takeSentCast();
    if (sent === null) return;
    const at = groundPlace(ctx, sent.x, sent.y) ?? undefined;
    (sent.skill === 'quake' ? quake : cast).play(at);
  });

  ctx.onMessage(CAST_DENIED_MESSAGE, () => {
    takeSentCast();
    refusal.play();
  });
}
