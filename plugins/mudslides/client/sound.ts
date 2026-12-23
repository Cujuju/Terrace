import mudslideLoopUrl from './assets/mudslide-loop.ogg?url';
import { groundPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';

const SLIDE_CARRY = 35;
const LIGHTEST_SLIDE_GAIN = 0.4;

export interface HeardSlide {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly load: number;
}

export function attachMudslideSound(
  ctx: ClientPluginCtx,
  moving: () => Iterable<HeardSlide>,
): void {
  const rumble = createLoopEmitter(ctx, mudslideLoopUrl, { carry: SLIDE_CARRY });

  ctx.onFrame(() => {
    rumble.begin();
    for (const slide of moving()) {
      if (slide.load <= 0) continue;
      const at = groundPlace(ctx, slide.x, slide.y);
      if (at === null) continue;
      const weight = Math.min(1, slide.load);
      rumble.add(slide.id, at.x, at.y, at.z, LIGHTEST_SLIDE_GAIN + (1 - LIGHTEST_SLIDE_GAIN) * weight);
    }
    rumble.end();
  });
}
