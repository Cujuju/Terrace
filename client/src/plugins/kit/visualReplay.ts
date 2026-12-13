import { createSeededRng } from '@terrace/shared';

const UINT32_RANGE = 2 ** 32;

interface VisualReplay {
  seconds: number;
  particles: () => number;
  lightning: () => number;
}

export let visualReplay: VisualReplay | undefined;

export function beginVisualReplay(seed: number): VisualReplay {
  const seeds = createSeededRng(seed);
  const nextStream = () => createSeededRng(Math.floor(seeds.next() * UINT32_RANGE)).next;
  visualReplay = { seconds: 0, particles: nextStream(), lightning: nextStream() };
  return visualReplay;
}
