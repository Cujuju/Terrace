import { Group, Vector3, type Material } from 'three';
import { smoothEllipsoid, taperedTube } from './bodyKit.ts';
import type { SpeciesModelPool } from './speciesModel.ts';

interface LegSpec {
  readonly hipY: number;
  readonly foreX: number;
  readonly hindX: number;
  readonly halfStance: number;
  readonly rootRadius: number;
  readonly tipRadius: number;
  readonly radialSegments: number;
  readonly hoofHeight: number;
  readonly haunch: readonly [number, number, number];
}

const MUSCLE_SEGMENTS = 8;
const SHANK_SEGMENTS = 5;
const KNEE_HEIGHT = 0.48;
const FORE_KNEE_OFFSET = 0.035;
const HOCK_OFFSET = -0.13;
const ELBOW_OFFSET = -0.06;
const STIFLE_OFFSET = 0.09;
const JOINT_RADIUS_RATIO = 1.3;
const HOOF_LENGTH_RADII = 3;
const TOE_OFFSET_RADII = 0.45;

export function addQuadrupedLegs(
  pool: SpeciesModelPool, rig: Group, spec: LegSpec,
  legMaterial: Material, hoofMaterial: Material, haunchMaterial: Material = legMaterial,
) {
  const { hipY, hoofHeight, tipRadius, radialSegments } = spec;
  const haunch = pool.keepGeometry(smoothEllipsoid(...spec.haunch, MUSCLE_SEGMENTS, MUSCLE_SEGMENTS));
  const hoof = pool.keepGeometry(smoothEllipsoid(
    tipRadius * HOOF_LENGTH_RADII, hoofHeight, tipRadius * 2, radialSegments, SHANK_SEGMENTS,
  ));
  const jointRadius = tipRadius * JOINT_RADIUS_RATIO;
  const joint = pool.keepGeometry(smoothEllipsoid(
    jointRadius * 2, jointRadius * 2, jointRadius * 2, radialSegments, SHANK_SEGMENTS,
  ));

  function pair(fore: boolean) {
    const x = fore ? spec.foreX : spec.hindX;
    const bend = (fore ? ELBOW_OFFSET : STIFLE_OFFSET) * hipY;
    const knee = new Vector3((fore ? FORE_KNEE_OFFSET : HOCK_OFFSET) * hipY, (KNEE_HEIGHT - 1) * hipY, 0);
    const upper = pool.keepGeometry(taperedTube({
      path: [new Vector3(), new Vector3(bend, knee.y / 2, 0), knee],
      rootRadius: spec.rootRadius, tipRadius: jointRadius, tubularSegments: SHANK_SEGMENTS, radialSegments,
    }));
    const ankle = new Vector3(-knee.x, hoofHeight / 2 - hipY - knee.y, 0);
    const lower = pool.keepGeometry(taperedTube({
      path: [new Vector3(), ankle], rootRadius: jointRadius, tipRadius, tubularSegments: 1, radialSegments,
    }));

    function leg(side: number) {
      const hip = new Group();
      hip.position.set(x, hipY, side * spec.halfStance);
      hip.add(pool.part(haunch, haunchMaterial, 0, spec.haunch[1] / 4, 0));
      hip.add(pool.part(upper, legMaterial, 0, 0, 0));
      const shin = new Group();
      shin.position.copy(knee);
      shin.add(pool.part(joint, legMaterial, 0, 0, 0));
      shin.add(pool.part(lower, legMaterial, 0, 0, 0));
      shin.add(pool.part(hoof, hoofMaterial, ankle.x + tipRadius * TOE_OFFSET_RADII, ankle.y, 0));
      hip.add(shin);
      rig.add(hip);
      return { hip, shin };
    }
    return [leg(1), leg(-1)] as const;
  }

  const [fl, fr] = pair(true);
  const [hl, hr] = pair(false);
  return {
    foreLeft: fl.hip, foreRight: fr.hip, hindLeft: hl.hip, hindRight: hr.hip,
    FrontLowerLegL: fl.shin, FrontLowerLegR: fr.shin, BackLowerLegL: hl.shin, BackLowerLegR: hr.shin,
  };
}
