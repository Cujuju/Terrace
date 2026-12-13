import { createSeededRng } from '@terrace/shared';

const MS_PER_SECOND = 1000;
const UINT32_RANGE = 2 ** 32;

interface VisualReplay {
  seconds: number;
  readonly milliseconds: number;
  particles: () => number;
  lightning: () => number;
}

export let visualReplay: VisualReplay | undefined;

export function beginVisualReplay(seed: number): VisualReplay {
  const seeds = createSeededRng(seed);
  const nextStream = () => createSeededRng(Math.floor(seeds.next() * UINT32_RANGE)).next;
  visualReplay = {
    seconds: 0,
    get milliseconds() { return this.seconds * MS_PER_SECOND; },
    particles: nextStream(),
    lightning: nextStream(),
  };
  return visualReplay;
}
