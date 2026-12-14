import { describe, expect, it } from 'vitest';
import { Group, InstancedMesh, type Object3D } from 'three';
import type { ClientPluginCtx, MoverPose } from '../../../client/src/plugins/types.ts';
import { serverWorldPosition } from '../../../client/src/plugins/kit/groundFollow.ts';
import { clientPlugin as pilgrimsClientPlugin } from '../client/index.ts';
import {
  ARM_SWING_RADIANS,
  LEG_SWING_RADIANS,
  STRIDE_HZ,
  createPilgrimModels,
} from '../client/models.ts';
import {
  PILGRIMS_ENTITIES_MESSAGE,
  SETTLER_RACES,
  WALKER_KINDS,
  type SettlerRace,
  type WalkerKind,
} from '../protocol.ts';

const TWO_PI = Math.PI * 2;

function drawnObjects(root: Object3D): Object3D[] {
  const drawn: Object3D[] = [];
  root.traverse((node) => {
    if ((node as { isMesh?: boolean }).isMesh === true) drawn.push(node);
  });
  return drawn;
}

const RACES = SETTLER_RACES;
const KINDS = WALKER_KINDS;

const RACE_KINDS = RACES.flatMap((race: SettlerRace) =>
  KINDS.map((kind: WalkerKind) => ({ race, kind })),
);

describe('pilgrim models (rigSkin)', () => {
  it('draws each walker as exactly 1 skinned surface, every race × kind', () => {
    const models = createPilgrimModels();
    try {
      for (const { race, kind } of RACE_KINDS) {
        const walker = models.create(race, kind);
        const drawn = drawnObjects(walker.root);
        expect(drawn.length).toBe(1);
      }
    } finally {
      models.dispose();
    }
  });

  it('keeps the gait: legs counter-swing, arms counter-swing their own leg', () => {
    const models = createPilgrimModels();
    try {
      for (const race of RACES) {
        const walker = models.create(race, 'wanderer');
        const seconds = 0.21;
        walker.animate(seconds, 0);
        const stride = Math.sin(seconds * TWO_PI * STRIDE_HZ);
        expect(Math.abs(stride)).toBeGreaterThan(0.1);

        const { leftLeg, rightLeg, leftArm, rightArm } = walker.joints;
        expect(leftLeg.rotation.z).toBeCloseTo(stride * LEG_SWING_RADIANS, 10);
        expect(rightLeg.rotation.z).toBeCloseTo(-stride * LEG_SWING_RADIANS, 10);
        expect(Math.sign(leftArm.rotation.z)).toBe(-Math.sign(leftLeg.rotation.z));
        expect(Math.sign(rightArm.rotation.z)).toBe(-Math.sign(rightLeg.rotation.z));
      }
    } finally {
      models.dispose();
    }
  });
});

describe('culled mover pose continuity', () => {
  it('keeps supplying live moverPose for an off-screen pilgrim while skipping herd draws', () => {
    const layer = new Group();
    let onEntities: ((payload: unknown) => void) | null = null;
    let onFrame: ((dt: number) => void) | null = null;
    let lookupMover: ((id: number) => MoverPose | null) | null = null;
    const ctx = {
      layer,
      drawnGroundYAt: () => 2,
      isSphereInView: () => false,
      markPickable: () => () => {},
      publishMovers: (lookup: (id: number) => MoverPose | null) => {
        lookupMover = lookup;
        return () => {};
      },
      onMessage: (type: string, handler: (payload: unknown) => void) => {
        if (type === PILGRIMS_ENTITIES_MESSAGE) onEntities = handler;
        return () => {};
      },
      onFrame: (handler: (dt: number) => void) => {
        onFrame = handler;
        return () => {};
      },
      onWorldReset: () => () => {},
    } as unknown as ClientPluginCtx;

    pilgrimsClientPlugin.attach(ctx);
    try {
      onEntities!({ pilgrims: [{ id: 7, race: 'rudy', kind: 'wanderer', x: 10, y: 12, heading: 0 }] });
      onFrame!(1);
      onEntities!({ pilgrims: [{ id: 7, race: 'rudy', kind: 'wanderer', x: 18, y: 12, heading: 0 }] });
      onFrame!(1);

      const pose = lookupMover!(7);
      expect(pose).not.toBeNull();
      expect(pose!.x).toBeCloseTo(serverWorldPosition(18), 5);
      expect(pose!.y).toBe(2);

      let drawnInstances = 0;
      layer.traverse((node) => {
        if (node instanceof InstancedMesh) drawnInstances += node.count;
      });
      expect(drawnInstances).toBe(0);
    } finally {
      pilgrimsClientPlugin.dispose?.();
    }
  });
});
