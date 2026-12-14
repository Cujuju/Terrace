import {
  DRAWN_GROUND_COORD_DENOM,
  LAND_WALKER_PROFILE,
  SEA_LEVEL,
  WORLD_UNITS_PER_BAND,
  canProceedAlong,
  climbingWalkerProfile,
  stepLeapRise,
  worldUnitsAcross,
} from '@terrace/shared';
import type { GroundSampler } from '../../../client/src/plugins/kit/groundFollow.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import type { InterpolatedEntity } from './interpolation.ts';
import { WALKER_FOOTPRINT_HALF_EXTENT_CELLS_BY_SPECIES, walkerStrideRadians } from './placement.ts';
import { WOLF_CONTACT_FRACTION, WOLF_EXIT_PHASE } from './species/wolf.ts';

// The low side needs room for the muzzle and for the forefeet to fold before reaching the wall.
const LOW_RUN_IN_HALF_EXTENTS = 2.5;
const HIGH_RUN_IN_HALF_EXTENTS = 1;
const EDGE_RESOLUTION_CELLS = 1 / DRAWN_GROUND_COORD_DENOM;
// Ibex walk to the shared sheer limit. This probe only asks whether a climb is required.
const IBEX_WALK = climbingWalkerProfile(0);

export interface WalkedStep {
  gait: 'stepUp' | 'stepDown';
  progress: number;
  stridePhase?: number;
  y: number;
}

/** Locate a single drawn riser along actual travel. Only the pose moves off the ground. */
export function walkedStep(
  ctx: ClientPluginCtx,
  sample: GroundSampler,
  entity: InterpolatedEntity,
  ground: number,
  dx: number,
  dy: number,
): WalkedStep | null {
  const { species, x, y } = entity;
  if (species !== 'wolf' && species !== 'bison' && species !== 'ibex') return null;
  const travel = Math.hypot(dx, dy);
  if (travel === 0) return null;
  const extent = WALKER_FOOTPRINT_HALF_EXTENT_CELLS_BY_SPECIES[species]!;
  const lowRun = extent * LOW_RUN_IN_HALF_EXTENTS;
  const highRun = extent * HIGH_RUN_IN_HALF_EXTENTS;
  const flight = lowRun + highRun;
  const contact = species === 'wolf' ? WOLF_CONTACT_FRACTION : 0;
  const total = flight / (1 - 2 * contact);
  const gather = contact * total;
  const reach = lowRun + gather;
  const ux = dx / travel, uy = dy / travel;
  for (const direction of [1, -1]) {
    const endX = x + ux * direction * reach;
    const endY = y + uy * direction * reach;
    const other = sample(endX, endY);
    if (other === null || Math.abs(other - ground) !== WORLD_UNITS_PER_BAND) continue;
    const profile = species === 'ibex' ? IBEX_WALK : LAND_WALKER_PROFILE;
    if (!canProceedAlong({
      worldSize: ctx.worldSize(),
      heightAt: (cx, cy) => ctx.terrainSampleAt(cx, cy) ?? SEA_LEVEL,
    }, profile, x, y, endX, endY)) continue;

    let near = 0, far = reach;
    while (far - near > EDGE_RESOLUTION_CELLS) {
      const mid = (near + far) / 2;
      const support = sample(x + ux * direction * mid, y + uy * direction * mid);
      if (support === ground) near = mid;
      else if (support === other) far = mid;
      else return null;
    }
    const distance = (near + far) / 2;
    if (ground > other && distance >= highRun + gather) continue;
    const descending = (other < ground) === (direction > 0);
    const approach = descending ? highRun : lowRun;
    const along = approach - direction * distance;
    const progress = (along + gather) / total;
    const airborne = Math.max(0, Math.min(1, along / flight));
    return {
      gait: descending ? 'stepDown' : 'stepUp',
      progress,
      stridePhase: species === 'wolf'
        ? WOLF_EXIT_PHASE - walkerStrideRadians(species, worldUnitsAcross((1 - progress) * total))
        : undefined,
      y: Math.min(ground, other) + WORLD_UNITS_PER_BAND * stepLeapRise(airborne, descending),
    };
  }
  return null;
}
