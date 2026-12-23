import birdsLoopUrl from './assets/birds-loop.ogg?url';
import cricketsLoopUrl from './assets/crickets-loop.ogg?url';
import highWindUrl from './assets/high-wind-loop.ogg?url';
import surfLoopUrl from './assets/surf-loop.ogg?url';
import { daylight } from '../../../client/src/plugins/kit/daylight.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import { createSurroundings, lookAround } from './surroundings.ts';

/** The world changes slowly under a camera; the layers fade between looks. */
const LOOK_SECONDS = 0.25;

/** Camera height at which the ground can no longer be heard. */
const GROUND_FADE_WORLD_UNITS = 240;

const WIND_FROM_WORLD_UNITS = 50;
const WIND_FULL_WORLD_UNITS = 420;
const WIND_LEVEL = 0.8;

/** Waves break on a shore; open water only laps. */
const OPEN_SEA_SURF = 0.3;
const SHORE_FULL_SHARE = 0.25;

/** How far into the day or night the birds and crickets are in full voice. */
const FULL_VOICE_DAYLIGHT = 0.35;
const BIRD_LEVEL = 0.7;
const CRICKET_LEVEL = 0.55;

/** Rain overhead that silences every bird and cricket. */
const SILENCING_RAIN = 0.4;

const RAIN_GAUGE = { plugin: 'rain', key: 'weightUnderCamera' } as const;
const STORM_GAUGE = { plugin: 'thunderstorm', key: 'weightUnderCamera' } as const;

function unit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(value: number): number {
  const t = unit(value);
  return t * t * (3 - 2 * t);
}

export function attachAir(ctx: ClientPluginCtx): void {
  const around = createSurroundings();
  let sinceLook = LOOK_SECONDS;

  function silence(): void {
    for (const url of [surfLoopUrl, birdsLoopUrl, cricketsLoopUrl, highWindUrl]) {
      ctx.audio.ambience(url, 0);
    }
  }

  function look(): void {
    if (ctx.worldSize() <= 0) {
      silence();
      return;
    }
    lookAround(ctx, around);

    const near = (1 - unit(around.height / GROUND_FADE_WORLD_UNITS)) ** 2;
    const shore = unit(Math.min(around.sea, around.land) / SHORE_FULL_SHARE);
    ctx.audio.ambience(surfLoopUrl, near * Math.max(shore, around.sea * OPEN_SEA_SURF));

    const rain = Math.max(
      ctx.gauge(RAIN_GAUGE.plugin, RAIN_GAUGE.key) ?? 0,
      ctx.gauge(STORM_GAUGE.plugin, STORM_GAUGE.key) ?? 0,
    );
    const life = near * around.living * (1 - unit(rain / SILENCING_RAIN));
    const light = daylight(ctx) / FULL_VOICE_DAYLIGHT;
    ctx.audio.ambience(birdsLoopUrl, BIRD_LEVEL * life * smooth(light));
    ctx.audio.ambience(cricketsLoopUrl, CRICKET_LEVEL * life * smooth(-light));

    const climb = (around.height - WIND_FROM_WORLD_UNITS) / (WIND_FULL_WORLD_UNITS - WIND_FROM_WORLD_UNITS);
    ctx.audio.ambience(highWindUrl, WIND_LEVEL * smooth(climb));
  }

  ctx.onWorldReset(silence);

  ctx.onFrame((dt) => {
    sinceLook += dt;
    if (sinceLook < LOOK_SECONDS) return;
    sinceLook = 0;
    look();
  });
}
