import { canProceedAlong, cellCentre, findRoute, type FreshwaterMap, type RouteBudget, type RouteCell } from '@terrace/shared';
import { walkerProfileOf, type HabitatWorld } from './census.ts';
import type { WildlifeEntity } from './population.ts';
import type { PursuitTarget } from './movement.ts';
import { profileOf } from './species.ts';

interface Chase {
  readonly freshwater?: FreshwaterMap;
  prey: PursuitTarget;
  route: readonly RouteCell[] | null;
  next: number;
}

const chases = new WeakMap<HabitatWorld, WeakMap<WildlifeEntity, Chase>>();

export function forgetPursuits(world: HabitatWorld): void {
  chases.delete(world);
}

/** Only explicit hunts have a destination. Schools, fleeing and ambient wandering keep their own steering. */
export function pursuitAim(
  world: HabitatWorld, hunter: WildlifeEntity, prey: PursuitTarget, pool?: RouteBudget,
): RouteCell {
  const pursuit = profileOf(hunter.species).hunts?.pursuit;
  if (!pursuit) return prey;
  if (hunter.huntSecondsRemaining === pursuit.maxSeconds) chases.get(world)?.delete(hunter);
  const profile = walkerProfileOf(hunter.species, hunter.size);
  const clear = (p: RouteCell) => canProceedAlong(world, profile, hunter.x, hunter.y, p.x, p.y);
  if (clear(prey)) {
    chases.get(world)?.delete(hunter);
    return prey;
  }

  let hunts = chases.get(world);
  if (!hunts) chases.set(world, hunts = new WeakMap());
  let chase = hunts.get(hunter);
  if (!chase || world.freshwater !== chase.freshwater || chase.prey.id !== prey.id ||
      Math.hypot(chase.prey.x - prey.x, chase.prey.y - prey.y) > pursuit.catchRadiusCells) {
    // Limit one attempt to a detection square. A miss is stable until the prey leaves catch range of the old target.
    const allowance = Math.ceil(pursuit.detectRadiusCells ** 2);
    if (pool && pool.remaining < allowance) return prey;
    const trial = { remaining: allowance };
    const route = findRoute(world, profile, hunter, prey, trial);
    if (pool) pool.remaining -= allowance - trial.remaining;
    chase = { freshwater: world.freshwater, prey: { ...prey }, route: route?.cells ?? null, next: 1 };
    hunts.set(hunter, chase);
  }
  if (!chase.route) return prey;
  for (let i = chase.route.length - 1; i >= chase.next; i--) {
    const point = cellCentre(chase.route[i]);
    if (!clear(point)) continue;
    chase.next = i;
    return point;
  }
  hunts.delete(hunter);
  return prey;
}
