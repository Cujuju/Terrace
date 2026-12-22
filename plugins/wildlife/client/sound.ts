import bisonUrl0 from './assets/bison-0.ogg?url';
import bisonUrl1 from './assets/bison-1.ogg?url';
import deerUrl0 from './assets/deer-0.ogg?url';
import deerUrl1 from './assets/deer-1.ogg?url';
import gullUrl0 from './assets/gull-0.ogg?url';
import gullUrl1 from './assets/gull-1.ogg?url';
import ibexUrl0 from './assets/ibex-0.ogg?url';
import ibexUrl1 from './assets/ibex-1.ogg?url';
import whaleUrl0 from './assets/whale-0.ogg?url';
import whaleUrl1 from './assets/whale-1.ogg?url';
import whaleUrl2 from './assets/whale-2.ogg?url';
import wolfUrl0 from './assets/wolf-0.ogg?url';
import wolfUrl1 from './assets/wolf-1.ogg?url';
import wolfUrl2 from './assets/wolf-2.ogg?url';
import { daylight } from '../../../client/src/plugins/kit/daylight.ts';
import { serverWorldPosition } from '../../../client/src/plugins/kit/groundFollow.ts';
import { createSfxBank, type SfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { WILDLIFE_PLUGIN_NAME, type WildlifeSpecies } from '../protocol.ts';
import type { InterpolatedEntity } from './interpolation.ts';

const CALL_MIN_SECONDS = 5;
const CALL_MAX_SECONDS = 13;

const EARSHOT_WORLD_UNITS = 160;

interface Voice {
  readonly bank: SfxBank;
  /** The part of the day it calls in; always when absent. */
  readonly calls?: 'day' | 'night';
}

export function attachWildlifeSound(
  ctx: ClientPluginCtx,
  living: () => ReadonlyMap<number, InterpolatedEntity>,
): void {
  const voices = new Map<WildlifeSpecies, Voice>([
    ['wolf', { bank: createSfxBank(ctx, { urls: [wolfUrl0, wolfUrl1, wolfUrl2], carry: 40 }), calls: 'night' }],
    ['whale', { bank: createSfxBank(ctx, { urls: [whaleUrl0, whaleUrl1, whaleUrl2], carry: 36 }) }],
    ['grazer', { bank: createSfxBank(ctx, { urls: [deerUrl0, deerUrl1], carry: 22 }) }],
    ['ibex', { bank: createSfxBank(ctx, { urls: [ibexUrl0, ibexUrl1], carry: 22 }), calls: 'day' }],
    ['bison', { bank: createSfxBank(ctx, { urls: [bisonUrl0, bisonUrl1], carry: 26 }) }],
    ['bird', { bank: createSfxBank(ctx, { urls: [gullUrl0, gullUrl1], carry: 24 }), calls: 'day' }],
  ]);

  let untilCall = CALL_MIN_SECONDS;

  /** One creature of each kind in earshot, each equally likely, so herds do not drown the rest. */
  function callers(): InterpolatedEntity[] {
    const camera = ctx.cameraPosition();
    const time = daylight(ctx) >= 0 ? 'day' : 'night';
    const heard = new Map<WildlifeSpecies, { pick: InterpolatedEntity; seen: number }>();
    for (const creature of living().values()) {
      const voice = voices.get(creature.species);
      if (voice === undefined || (voice.calls ?? time) !== time) continue;
      const distance = Math.hypot(
        serverWorldPosition(creature.x) - camera.x,
        serverWorldPosition(creature.y) - camera.z,
      );
      if (distance > EARSHOT_WORLD_UNITS) continue;
      const kind = heard.get(creature.species);
      if (kind === undefined) heard.set(creature.species, { pick: creature, seen: 1 });
      else if (Math.random() * ++kind.seen < 1) kind.pick = creature;
    }
    return Array.from(heard.values(), (kind) => kind.pick);
  }

  ctx.onFrame((dt) => {
    untilCall -= dt;
    if (untilCall > 0) return;
    untilCall = CALL_MIN_SECONDS + Math.random() * (CALL_MAX_SECONDS - CALL_MIN_SECONDS);

    const candidates = callers();
    const caller = candidates[Math.floor(Math.random() * candidates.length)];
    if (caller === undefined) return;
    const at = ctx.moverPose(WILDLIFE_PLUGIN_NAME, caller.id);
    if (at !== null) voices.get(caller.species)?.bank.play(at);
  });
}
