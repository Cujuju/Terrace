import rotorLoopUrl from './assets/rotor-loop.ogg?url';
import type { Object3D } from 'three';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';

const ROTOR_CARRY = 45;

/** One helicopter flies at a time. */
const ROTOR_ID = 0;

export function attachRotorSound(ctx: ClientPluginCtx, airframe: () => Object3D | null): void {
  const rotor = createLoopEmitter(ctx, rotorLoopUrl, { carry: ROTOR_CARRY });

  ctx.onFrame(() => {
    const root = airframe();
    rotor.begin();
    if (root !== null && root.visible) {
      rotor.add(ROTOR_ID, root.position.x, root.position.y, root.position.z, 1);
    }
    rotor.end();
  });
}
