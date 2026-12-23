import cthulhuUrl0 from './assets/cthulhu-0.ogg?url';
import cthulhuUrl1 from './assets/cthulhu-1.ogg?url';
import krakenUrl0 from './assets/kraken-0.ogg?url';
import krakenUrl1 from './assets/kraken-1.ogg?url';
import yetiUrl0 from './assets/yeti-0.ogg?url';
import yetiUrl1 from './assets/yeti-1.ogg?url';
import yetiUrl2 from './assets/yeti-2.ogg?url';
import { serverGroundSampler, serverWorldPosition } from '../../../client/src/plugins/kit/groundFollow.ts';
import { createSfxBank, type SfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import type { MonsterKind } from '../protocol.ts';
import type { InterpolatedMonster } from './interpolation.ts';
import { SEA_SURFACE_WORLD_Y } from './placement.ts';

const ROAR_CARRY = 48;
const QUIET_MIN_SECONDS = 12;
const QUIET_MAX_SECONDS = 26;

function quietSpell(): number {
  return QUIET_MIN_SECONDS + Math.random() * (QUIET_MAX_SECONDS - QUIET_MIN_SECONDS);
}

export function attachMonsterSound(
  ctx: ClientPluginCtx,
  living: () => ReadonlyMap<number, InterpolatedMonster>,
): void {
  const roars: Readonly<Record<MonsterKind, SfxBank>> = {
    cthulhu: createSfxBank(ctx, { urls: [cthulhuUrl0, cthulhuUrl1], carry: ROAR_CARRY }),
    kraken: createSfxBank(ctx, { urls: [krakenUrl0, krakenUrl1], carry: ROAR_CARRY }),
    yeti: createSfxBank(ctx, { urls: [yetiUrl0, yetiUrl1, yetiUrl2], carry: ROAR_CARRY }),
  };
  const groundAt = serverGroundSampler(ctx);
  const untilRoar = new Map<number, number>();

  ctx.onWorldReset(() => untilRoar.clear());

  ctx.onFrame((dt) => {
    const monsters = living();
    for (const id of untilRoar.keys()) if (!monsters.has(id)) untilRoar.delete(id);

    for (const [id, monster] of monsters) {
      // One it has not met roars at once: the arrival is the warning.
      const left = (untilRoar.get(id) ?? 0) - dt;
      if (left > 0) {
        untilRoar.set(id, left);
        continue;
      }
      const groundY = groundAt(monster.x, monster.y);
      if (groundY === null) continue;
      roars[monster.kind].play({
        x: serverWorldPosition(monster.x),
        y: Math.max(SEA_SURFACE_WORLD_Y, groundY),
        z: serverWorldPosition(monster.y),
      });
      untilRoar.set(id, quietSpell());
    }
  });
}
