import crashUrl0 from './assets/crash-0.ogg?url';
import crashUrl1 from './assets/crash-1.ogg?url';
import humLoopUrl from './assets/hum-loop.ogg?url';
import laserUrl0 from './assets/laser-0.ogg?url';
import laserUrl1 from './assets/laser-1.ogg?url';
import laserUrl2 from './assets/laser-2.ogg?url';
import splashdownUrl from './assets/splashdown.ogg?url';
import { CELL_WORLD_SIZE } from '@terrace/shared';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { groundPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { SEA_SURFACE_WORLD_Y } from '../../../client/src/worldScale.ts';
import type { CrashState, LaserBolt } from '../protocol.ts';
import type { InterpolatedSaucer } from './interpolation.ts';

const HUM_CARRY = 22;
const LASER_CARRY = 24;
const LASER_GAIN = 0.6;
const CRASH_CARRY = 45;

/** Older than this when first heard of: it happened before we were listening. */
const STALE_SECONDS = 1;

/** Each hull hums at its own pitch, so a flight reads as several craft. */
const HUM_PITCHES = [0.88, 1, 1.12, 0.94, 1.06] as const;

export interface SaucerScene {
  flying(): ReadonlyMap<number, InterpolatedSaucer>;
  bolts(): readonly LaserBolt[];
  crashes(): readonly CrashState[];
  /** Age as drawn: the picture runs a little behind the wire. */
  drawnAge(wireAge: number): number;
}

export function attachSaucerSound(ctx: ClientPluginCtx, scene: SaucerScene): void {
  const hum = createLoopEmitter(ctx, humLoopUrl, { carry: HUM_CARRY });
  const laser = createSfxBank(ctx, {
    urls: [laserUrl0, laserUrl1, laserUrl2],
    gain: LASER_GAIN,
    carry: LASER_CARRY,
  });
  const crash = createSfxBank(ctx, { urls: [crashUrl0, crashUrl1], carry: CRASH_CARRY });
  const splashdown = createSfxBank(ctx, { urls: [splashdownUrl], carry: CRASH_CARRY });

  let heardBolts = new Set<string>();
  let heardCrashes = new Set<number>();

  function hearBolts(): void {
    const present = new Set<string>();
    for (const bolt of scene.bolts()) {
      const age = scene.drawnAge(bolt.age);
      if (age < 0) continue;
      const key = `${bolt.from}:${bolt.to}:${bolt.x}:${bolt.y}`;
      present.add(key);
      if (heardBolts.has(key) || age > STALE_SECONDS) continue;
      laser.play({ x: bolt.x * CELL_WORLD_SIZE, y: bolt.alt, z: bolt.y * CELL_WORLD_SIZE });
    }
    heardBolts = present;
  }

  function hearCrashes(): void {
    const present = new Set<number>();
    for (const wreck of scene.crashes()) {
      const age = scene.drawnAge(wreck.age);
      if (age < 0) continue;
      present.add(wreck.id);
      if (heardCrashes.has(wreck.id) || age > STALE_SECONDS) continue;
      if (wreck.water) {
        splashdown.play({
          x: wreck.x * CELL_WORLD_SIZE,
          y: SEA_SURFACE_WORLD_Y,
          z: wreck.y * CELL_WORLD_SIZE,
        });
        continue;
      }
      const at = groundPlace(ctx, wreck.x, wreck.y);
      if (at !== null) crash.play(at);
    }
    heardCrashes = present;
  }

  ctx.onFrame(() => {
    hum.begin();
    for (const [id, saucer] of scene.flying()) {
      const pitch = HUM_PITCHES[saucer.variant % HUM_PITCHES.length]!;
      hum.add(id, saucer.x * CELL_WORLD_SIZE, saucer.alt, saucer.y * CELL_WORLD_SIZE, 1, pitch);
    }
    hum.end();
    if (scene.bolts().length > 0 || heardBolts.size > 0) hearBolts();
    if (scene.crashes().length > 0 || heardCrashes.size > 0) hearCrashes();
  });
}
