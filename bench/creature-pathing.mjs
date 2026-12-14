// Node 24, node --random-seed=678 bench/creature-pathing.mjs. No server, storage or sockets.
import { createHash } from 'node:crypto';
import { BAND_HEIGHT, CHUNK_SIZE, canProceedAlong, DEFAULT_WORLD_SIZE, newStillness, roundBroadcastCell, roundBroadcastPosition } from '../shared/src/index.ts';
import { Pilgrimage, PILGRIMAGE_ONSET_SECONDS, PILGRIM_WALKER_PROFILE, walkerHasArrived } from '../plugins/pilgrims/server/pilgrimage.ts';
import { Wandering } from '../plugins/pilgrims/server/wandering.ts';
import { PilgrimInterpolator } from '../plugins/pilgrims/client/interpolation.ts';
import { advanceMovement, advanceEntity } from '../plugins/wildlife/server/movement.ts';
import { replacePopulation, livingEntities, entityStates } from '../plugins/wildlife/server/population.ts';
import { erodedSamplerFor, isHullPoseValid } from '../plugins/wildlife/server/hull.ts';
import { WildlifeInterpolator } from '../plugins/wildlife/client/interpolation.ts';
import { WILDLIFE_POPULATION_CAP } from '../plugins/wildlife/protocol.ts';

const DT = 0.1;
const BROADCAST = 2;
const FPS = 60;
const LAND = BAND_HEIGHT * 3;
const SEA = -BAND_HEIGHT * 4;
const SIZE = DEFAULT_WORLD_SIZE;
const CENTRE = SIZE / 2;
const WALL = CENTRE + 48;
const HOME_COUNT = 8;
const ROW_SPACING = 4;
const ticks = (seconds) => Math.round(seconds / DT);

function measure(name, count, step) {
  const samples = [];
  const hash = createHash('sha256');
  let reads = 0;
  const stats = {};
  const world = {
    worldSize: SIZE, chunksPerEdge: SIZE / CHUNK_SIZE,
    isCellUnlocked: () => true, isChunkUnlocked: () => true,
    heightAt(x, y) { reads++; return world.ground(x, y); },
  };
  for (let tick = 0; tick < count; tick++) {
    const time = (advance) => {
      const start = performance.now();
      advance();
      samples.push(performance.now() - start);
    };
    const states = step(world, tick, time, stats);
    hash.update(JSON.stringify(states));
  }
  samples.sort((a,b) => a - b);
  const ms = (n) => Number(n.toFixed(3));
  console.log(name, JSON.stringify({
    ticks: count, mean: ms(samples.reduce((a,b) => a+b, 0)/count),
    p99: ms(samples[Math.ceil(count * 0.99) - 1]), max: ms(samples.at(-1)),
    reads, ...stats, hash: hash.digest('hex').slice(0, 12),
  }));
}

function presentation(interpolator) {
  let last;
  return (tick, states, stats) => {
    if (tick % BROADCAST !== 0) return;
    interpolator.receive(states);
    for (let i = 0; i < FPS * DT * BROADCAST; i++) {
      interpolator.advance(1/FPS);
      const pose = interpolator.sample().get(1);
      if (pose && last) {
        const distance = Math.hypot(pose.x-last.x, pose.y-last.y);
        stats.peakFrameCells = Math.max(stats.peakFrameCells ?? 0, distance);
        if (!distance) stats.heldFrames = (stats.heldFrames ?? 0) + 1;
      }
      last = pose && { ...pose };
    }
  };
}

const homes = Array.from({length: HOME_COUNT}, (_, i) => ({
  x: CENTRE, y: CENTRE + i * ROW_SPACING,
}));
const goal = { x: CENTRE + 96, y: CENTRE, age: 0 };

function walk(scenario) {
  const sim = new Wandering(undefined, 1);
  const show = presentation(new PilgrimInterpolator());
  const visited = new Set(), returned = new Set();
  let previous = [];
  let walkers = [];
  const edit = ticks(10);
  const reopen = ticks(30);
  measure(scenario, ticks(460), (world, tick, time, stats) => {
    const blocked = scenario === 'detour' || (scenario === 'edit' && tick >= edit && tick < reopen);
    world.ground = (x,y) => blocked && x === WALL && Math.abs(y-CENTRE) <= 160 ? SEA : LAND;
    if (scenario === 'edit' && (tick === edit || tick === reopen)) sim.forgetRouteFailures?.();
    time(() => sim.advance(world, tick < ticks(50) ? [...homes, goal] : [], DT));
    const states = sim.states();
    // Keep the last live objects to check the actual exit position on the tick of removal.
    const active = sim.walkers();
    for (const p of active) if (p.leg === 'visiting') visited.add(p.id);
    for (const p of walkers) {
      if (visited.has(p.id) && p.leg === 'homebound' && !active.includes(p) &&
          p.goalX === p.homeX + 0.5 && p.goalY === p.homeY + 0.5 && walkerHasArrived(world, p)) {
        returned.add(p.id);
      }
    }
    walkers = active;
    for (const p of states) {
      const prev = previous.find(a => a.id === p.id);
      if (prev && !canProceedAlong(world, PILGRIM_WALKER_PROFILE, prev.x, prev.y, p.x, p.y)) {
        stats.illegal = (stats.illegal ?? 0) + 1;
      }
    }
    stats.departed = Math.max(stats.departed ?? 0, states.length);
    stats.visited = visited.size;
    stats.returned = returned.size;
    show(tick, states.map(p => ({ ...p, x: roundBroadcastCell(p.x, SIZE), y: roundBroadcastCell(p.y, SIZE), heading: roundBroadcastPosition(p.heading) })), stats);
    previous = states;
    return states;
  });
}

function dispatch() {
  const sim = new Pilgrimage();
  const monster = [{ id: 1, x: CENTRE, y: CENTRE }];
  measure('moat', ticks(12), (world, tick, time, stats) => {
    world.ground = x => x === WALL ? SEA : LAND;
    if (!tick) sim.advance(world, monster, homes, DT);
    time(() => sim.advance(world, monster, homes, tick ? DT : PILGRIMAGE_ONSET_SECONDS));
    stats.departed = sim.populationCount();
    return sim.states();
  });
}

function animal(id, species, x, y) {
  return {id, species, schoolId:id, size:'medium', x,y,heading:0, idle:false, climb:null,
    fleeSecondsRemaining:0, huntTargetId:null, huntSecondsRemaining:0, huntRestSecondsRemaining:0,
    ...newStillness(x,y)};
}

function swim(barriers, species = 'fish') {
  const deep = species === 'whale';
  const spacing = 64;
  const columns = SIZE / spacing;
  const start = spacing/4;
  const fish = Array.from({length:deep ? 64 : WILDLIFE_POPULATION_CAP}, (_, i) =>
    animal(i+1, species, i%columns*spacing+start, Math.floor(i/columns)*spacing+spacing/2));
  replacePopulation(fish, fish.length+1, fish.length+1);
  const show = presentation(new WildlifeInterpolator());
  const crossed = new Set();
  const held = fish.map(() => 0);
  measure(deep ? 'whales' : barriers ? 'headlands' : 'open sea', ticks(30), (world,tick,time,stats) => {
    world.ground = (x,y) => barriers && x%spacing === spacing/2 && Math.abs(y%spacing-spacing/2) <= 6 ? LAND : deep ? -BAND_HEIGHT * 24 : SEA;
    time(() => advanceMovement(world,DT));
    for (const p of livingEntities()) {
      const prev = fish[p.id-1];
      if (p.x === prev.x && p.y === prev.y) {
        stats.longestHold = Math.max(stats.longestHold ?? 0, ++held[p.id-1]);
      } else held[p.id-1] = 0;
      if (!isHullPoseValid(world, erodedSamplerFor(world,p.species,p.size,p.id),p.species,p.size,p.x,p.y,p.heading,p.id)) {
        stats.invalid = (stats.invalid ?? 0)+1;
      }
      if (p.x > Math.floor((p.id-1)%columns)*spacing + spacing/2+1) crossed.add(p.id);
      prev.x = p.x;
      prev.y = p.y;
    }
    stats.crossed = crossed.size;
    const states = entityStates(SIZE);
    show(tick, states.slice(0,1),stats);
    return states;
  });
}

function herd() {
  const spacing = 48;
  const columns = Math.floor(SIZE / spacing);
  const kinds = ['grazer', 'ibex', 'bison', 'wolf'];
  const population = Array.from({length: WILDLIFE_POPULATION_CAP}, (_, i) => {
    const group = Math.floor(i / 3);
    const x = spacing * (group % columns + 0.5);
    const y = spacing * (Math.floor(group / columns) + 1);
    return { ...animal(i+1, kinds[group % kinds.length], x, y + (i%3)*3), schoolId: group+1 };
  });
  replacePopulation(population, population.length+1, population.length+1);
  measure('herds', ticks(30), (world, _tick, time, stats) => {
    world.ground = (x, y) => x % spacing === spacing - 1 && y % spacing < spacing / 2 ? SEA : LAND;
    time(() => advanceMovement(world, DT));
    for (const p of livingEntities()) {
      if (world.heightAt(Math.floor(p.x),Math.floor(p.y)) === SEA) stats.illegal = (stats.illegal ?? 0)+1;
      const prev = population[p.id-1];
      if (p.x !== prev.x || p.y !== prev.y) stats.moving = (stats.moving ?? 0) + 1;
      prev.x = p.x;
      prev.y = p.y;
    }
    return entityStates(SIZE);
  });
}

function hunt(pocket) {
  const target = {id:2, x:CENTRE+10.5, y:CENTRE+0.5};
  const wolf = animal(1,'wolf',CENTRE-9.5,target.y);
  wolf.huntTargetId = target.id;
  measure(pocket ? 'pocket pursuit' : 'pursuit', ticks(4), (world,_tick,time,stats) => {
    world.ground = (x,y) => {
      const wall = x===CENTRE && Math.abs(y-CENTRE)<=5;
      const lip = pocket && x>=CENTRE-6 && x<=CENTRE && Math.abs(y-CENTRE)===5;
      return wall || lip ? SEA : LAND;
    };
    time(() => advanceEntity(world,wolf,DT,undefined,[],target));
    stats.closest = Math.min(stats.closest ?? Infinity,Math.hypot(target.x-wolf.x,target.y-wolf.y));
    return wolf;
  });
}

dispatch();
for (const scenario of ['flat','detour','edit']) walk(scenario);
swim(false);
swim(true);
swim(true, 'whale');
herd();
hunt(false);
hunt(true);
