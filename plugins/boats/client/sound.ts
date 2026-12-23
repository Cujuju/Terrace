import battleLoopUrl from './assets/battle-loop.ogg?url';
import rowingLoopUrl from './assets/rowing-loop.ogg?url';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import { serverWorldPosition } from '../../../client/src/plugins/kit/groundFollow.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { SEA_SURFACE_WORLD_Y } from '../../../client/src/worldScale.ts';
import type { InterpolatedBoat } from './interpolation.ts';

const ROWING_CARRY = 14;
const BATTLE_CARRY = 26;

/** Crews row at slightly different strokes, so a fleet does not beat as one. */
const STROKE_STEPS = 4;
const STROKE_STEP = 0.05;
const SLOWEST_STROKE = 0.92;

export function attachBoatSound(
  ctx: ClientPluginCtx,
  afloat: () => ReadonlyMap<number, InterpolatedBoat>,
): void {
  const rowing = createLoopEmitter(ctx, rowingLoopUrl, { carry: ROWING_CARRY });
  const battle = createLoopEmitter(ctx, battleLoopUrl, { carry: BATTLE_CARRY });

  ctx.onFrame(() => {
    rowing.begin();
    battle.begin();
    for (const [id, boat] of afloat()) {
      const x = serverWorldPosition(boat.x);
      const z = serverWorldPosition(boat.y);
      if (boat.fighting) battle.add(id, x, SEA_SURFACE_WORLD_Y, z, 1);
      else {
        const stroke = SLOWEST_STROKE + (id % STROKE_STEPS) * STROKE_STEP;
        rowing.add(id, x, SEA_SURFACE_WORLD_Y, z, 1, stroke);
      }
    }
    rowing.end();
    battle.end();
  });
}
