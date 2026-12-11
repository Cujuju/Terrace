export interface StarGridSpec {
  seed: number;
  radius: number;
  depth: number;
  scale: number;
  density: number;
}

export interface StarGridBuffers {
  count: number;
  viewCount: number;
  position: Float32Array;
  shape: Float32Array;
}

const STAR_POINT_BOOST = 3;

const STAR_RADIUS_MIN_CELLS = 0.03;
const STAR_RADIUS_SPAN_CELLS = 0.05;

const STAR_BRIGHTNESS_FLOOR = 0.5;

const TAU = 2 * Math.PI;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function starGridCount(spec: StarGridSpec): number {
  return Math.round(
    spec.density * STAR_POINT_BOOST * Math.PI * spec.radius * spec.radius * spec.scale * spec.scale,
  );
}

export function generateStarGrid(spec: StarGridSpec, viewRadius = spec.radius): StarGridBuffers {
  const count = starGridCount(spec);
  const position = new Float32Array(count * 3);
  const shape = new Float32Array(count * 3);
  const random = mulberry32(spec.seed);
  let viewCount = 0;
  let outer = count;
  for (let i = 0; i < count; i++) {
    const r = spec.radius * Math.sqrt(random());
    const theta = TAU * random();
    // Pack the view's stars first in seed order. The world anchor draws both ends of the same buffer.
    const offset = (r <= viewRadius ? viewCount++ : --outer) * 3;
    position[offset] = r * Math.cos(theta);
    position[offset + 1] = r * Math.sin(theta);
    position[offset + 2] = -spec.depth * random();
    shape[offset] = (STAR_RADIUS_MIN_CELLS + STAR_RADIUS_SPAN_CELLS * random()) / spec.scale;
    shape[offset + 1] = random();
    shape[offset + 2] = STAR_BRIGHTNESS_FLOOR + (1 - STAR_BRIGHTNESS_FLOOR) * random();
  }
  return { count, viewCount, position, shape };
}
