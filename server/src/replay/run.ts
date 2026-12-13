import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { REPLAY_FORMAT, type Replay, type ReplayInput } from '@terrace/shared';
import { DEFAULT_TICK_HZ } from '../config.ts';
import { digest, record } from './record.ts';

const DEFAULT_SECONDS = 10;
const DEFAULT_SEED = 1;
const MAX_SEED = 2 ** 32 - 1;

const { values } = parseArgs({
  options: {
    fresh: { type: 'boolean' },
    seed: { type: 'string' },
    ticks: { type: 'string' },
    inputs: { type: 'string' },
    out: { type: 'string' },
    compare: { type: 'string' },
  },
});

function orderedInputs(inputs: unknown, ticks: number): ReplayInput[] {
  if (!Array.isArray(inputs)) throw new Error('Expected an array of ticked inputs');
  let previous = 1;
  for (const input of inputs) {
    if (!Number.isSafeInteger(input?.tick) || input.tick < previous || input.tick > ticks ||
        typeof input.type !== 'string' || !('payload' in input)) {
      throw new Error(`Expected ordered {tick, type, payload} entries in ticks 1..${ticks}`);
    }
    previous = input.tick;
  }
  return inputs;
}

function difference(a: Replay, b: Replay): string {
  for (const key of ['format', 'scene', 'seed', 'tickHz', 'inputs', 'initial'] as const) {
    if (digest(a[key]) !== digest(b[key])) return key;
  }
  if (a.steps.length !== b.steps.length) return 'tick count';
  for (const [tick, step] of a.steps.entries()) {
    if (digest(step) !== digest(b.steps[tick])) return `tick ${tick}`;
  }
  return 'final state';
}

function readReplay(path: string): Replay {
  const replay = JSON.parse(readFileSync(path, 'utf8')) as Replay;
  if (replay?.format !== REPLAY_FORMAT || !Array.isArray(replay.steps) ||
      (replay.scene !== 'fresh' && replay.scene !== 'frostwick')) throw new Error('Invalid replay file');
  return replay;
}

const baseline = values.compare === undefined ? null : readReplay(values.compare);
const scene = values.fresh ? 'fresh' : baseline?.scene ?? 'frostwick';
const seed = Number(values.seed ?? baseline?.seed ?? DEFAULT_SEED);
const ticks = Number(values.ticks ?? (baseline ? baseline.steps.length - 1 : DEFAULT_SECONDS * DEFAULT_TICK_HZ));
if (values.seed?.trim() === '' || !Number.isSafeInteger(seed) || seed < 0 || seed > MAX_SEED) {
  throw new Error('--seed must be an unsigned 32-bit integer');
}
if (!Number.isSafeInteger(ticks) || ticks < 1) throw new Error('--ticks must be a positive integer');
const inputs = values.inputs === undefined ? baseline?.inputs ?? [] : JSON.parse(readFileSync(values.inputs, 'utf8'));
const replay = await record(scene, seed, ticks, orderedInputs(inputs, ticks));
const hash = digest(replay);
if (values.out !== undefined) writeFileSync(values.out, JSON.stringify(replay), { flag: 'wx' });
console.log(`${replay.scene} seed=${seed} ticks=${ticks} sha256=${hash}`);
for (const [tick, step] of replay.steps.entries()) {
  for (const outcome of step.outcomes) console.log(`tick ${tick} ${outcome}`);
}
if (baseline) {
  if (digest(baseline) === hash) console.log('MATCH');
  else {
    console.error(`MISMATCH: ${difference(baseline, replay)}`);
    process.exitCode = 1;
  }
}
