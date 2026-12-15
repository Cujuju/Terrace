import {
  ACESFilmicToneMapping,
  Color,
  DataTexture,
  EquirectangularReflectionMapping,
  FloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  PMREMGenerator,
  RGBAFormat,
  Vector3,
  type CubeRenderTarget,
  type Renderer,
  type Texture,
} from 'three/webgpu';
import type { SkyRigState } from '../plugins/types.ts';
import {
  ACES_EXPOSURE_PRESCALE,
  ACES_INPUT,
  ACES_INPUT_INVERSE,
  ACES_OUTPUT,
  ACES_OUTPUT_INVERSE,
  rrtAndOdtFit,
  rrtAndOdtFitInverse,
  transform3,
  type Vec3,
} from './displayRadiance.ts';

export const SKY_ENVIRONMENT_WIDTH = 256;
const SKY_ENVIRONMENT_HEIGHT = SKY_ENVIRONMENT_WIDTH / 2;

export const SKY_ENVIRONMENT_REFRESH_MS = 1000;

const RADIANCE_SEARCH_MAX = 64;
const RADIANCE_SEARCH_STEPS = 40;

const GROUND_RADIANCE_FRACTION = 0.3;

const HORIZON_BRIGHTENING = 1.6;

// Glow exponent is 2 ** SUN_GLOW_SQUARINGS (256), raised by repeated squaring.
const SUN_GLOW_SQUARINGS = 8;
const SUN_GLOW_GAIN = 6;

const HORIZON_BLEND_HALF_HEIGHT = 0.1;

const TEXEL_COMPONENTS = 4;

// Texel-centre geometry depends only on resolution, so it is computed once.
const ROW_Y = new Float64Array(SKY_ENVIRONMENT_HEIGHT);
const ROW_HORIZONTAL = new Float64Array(SKY_ENVIRONMENT_HEIGHT);
for (let row = 0; row < SKY_ENVIRONMENT_HEIGHT; row++) {
  const v = (row + 0.5) / SKY_ENVIRONMENT_HEIGHT;
  const y = Math.sin((v - 0.5) * Math.PI);
  ROW_Y[row] = y;
  ROW_HORIZONTAL[row] = Math.sqrt(Math.max(0, 1 - y * y));
}
const COLUMN_COS = new Float64Array(SKY_ENVIRONMENT_WIDTH);
const COLUMN_SIN = new Float64Array(SKY_ENVIRONMENT_WIDTH);
for (let column = 0; column < SKY_ENVIRONMENT_WIDTH; column++) {
  const u = (column + 0.5) / SKY_ENVIRONMENT_WIDTH;
  const azimuth = (u - 0.5) * 2 * Math.PI;
  COLUMN_COS[column] = Math.cos(azimuth);
  COLUMN_SIN[column] = Math.sin(azimuth);
}

export interface SkyEnvironment {
  readonly texture: Texture;
  retint(state: SkyRigState): void;
  setActivePredicate(isActive: (() => boolean) | null): void;
  flush(nowMs: number): void;
  dispose(): void;
}

export function createSkyEnvironment(
  renderer: Renderer,
  initial: SkyRigState,
  nowMs: number,
): SkyEnvironment {
  const texels = new Float32Array(
    SKY_ENVIRONMENT_WIDTH * SKY_ENVIRONMENT_HEIGHT * TEXEL_COMPONENTS,
  );
  const source = new DataTexture(
    texels,
    SKY_ENVIRONMENT_WIDTH,
    SKY_ENVIRONMENT_HEIGHT,
    RGBAFormat,
    FloatType,
  );
  source.mapping = EquirectangularReflectionMapping;
  source.colorSpace = LinearSRGBColorSpace;
  source.minFilter = LinearFilter;
  source.magFilter = LinearFilter;

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const skyColor = new Color();
  const groundColor = new Color();
  const sunColor = new Color();
  const skyRadiance = new Color();
  const groundRadiance = new Color();
  const sunDirection = new Vector3();

  const paint = (state: SkyRigState): void => {
    skyColor.setHex(state.backgroundColor);
    groundColor.setHex(state.hemisphereGroundColor);
    sunColor.setHex(state.sunColor);
    sunDirection
      .set(state.sunDirection.x, state.sunDirection.y, state.sunDirection.z)
      .normalize();

    const zenithScale = radianceMatchingDisplay(skyColor, renderer) / HORIZON_BRIGHTENING;
    skyRadiance.copy(skyColor).multiplyScalar(zenithScale);
    groundRadiance.copy(groundColor).multiplyScalar(zenithScale * GROUND_RADIANCE_FRACTION);

    const sunX = sunDirection.x;
    const sunY = sunDirection.y;
    const sunZ = sunDirection.z;
    const sunIntensity = state.sunIntensity;
    let i = 0;
    for (let row = 0; row < SKY_ENVIRONMENT_HEIGHT; row++) {
      const y = ROW_Y[row];
      const horizontal = ROW_HORIZONTAL[row];
      const ySun = y * sunY;
      const t = Math.min(
        1,
        Math.max(0, (y + HORIZON_BLEND_HALF_HEIGHT) / (2 * HORIZON_BLEND_HALF_HEIGHT)),
      );
      const skyWeight = t * t * (3 - 2 * t);
      const horizonWeight = 1 - Math.max(0, y);
      const skyGain = 1 + (HORIZON_BRIGHTENING - 1) * horizonWeight;
      const skyR = skyRadiance.r * skyGain;
      const skyG = skyRadiance.g * skyGain;
      const skyB = skyRadiance.b * skyGain;
      const baseR = groundRadiance.r + (skyR - groundRadiance.r) * skyWeight;
      const baseG = groundRadiance.g + (skyG - groundRadiance.g) * skyWeight;
      const baseB = groundRadiance.b + (skyB - groundRadiance.b) * skyWeight;
      for (let column = 0; column < SKY_ENVIRONMENT_WIDTH; column++) {
        // Same operand order as Vector3.dot over (horizontal·cos, y, horizontal·sin).
        const towardSun =
          horizontal * COLUMN_COS[column] * sunX + ySun + horizontal * COLUMN_SIN[column] * sunZ;
        if (towardSun <= 0) {
          texels[i++] = baseR;
          texels[i++] = baseG;
          texels[i++] = baseB;
          texels[i++] = 1;
          continue;
        }
        let falloff = towardSun;
        for (let s = 0; s < SUN_GLOW_SQUARINGS; s++) falloff *= falloff;
        const glow = falloff * sunIntensity * SUN_GLOW_GAIN;
        texels[i++] = baseR + sunColor.r * glow;
        texels[i++] = baseG + sunColor.g * glow;
        texels[i++] = baseB + sunColor.b * glow;
        texels[i++] = 1;
      }
    }
    source.needsUpdate = true;
  };

  const fingerprintOf = (state: SkyRigState): string =>
    [
      state.sunDirection.x,
      state.sunDirection.y,
      state.sunDirection.z,
      state.sunColor,
      state.sunIntensity,
      state.backgroundColor,
      state.hemisphereGroundColor,
      renderer.toneMapping,
      renderer.toneMappingExposure,
    ].join(',');

  paint(initial);
  let target: CubeRenderTarget = pmrem.fromEquirectangular(source);
  let painted = fingerprintOf(initial);
  let lastPaintMs = nowMs;
  let pending: SkyRigState | null = null;
  let isActive: (() => boolean) | null = null;
  let wasActive = true;
  let disposed = false;

  return {
    texture: target.texture,
    retint(state: SkyRigState): void {
      if (fingerprintOf(state) === painted) {
        pending = null;
        return;
      }
      pending = state;
    },
    setActivePredicate(predicate: (() => boolean) | null): void {
      isActive = predicate;
      wasActive = predicate === null;
    },
    flush(now: number): void {
      if (pending === null || disposed) return;
      const active = isActive === null || isActive();
      if (!active) {
        wasActive = false;
        return;
      }
      // Catch up immediately on the first frame a consumer becomes visible; throttle steady updates.
      const justActivated = !wasActive;
      wasActive = true;
      if (!justActivated && now - lastPaintMs < SKY_ENVIRONMENT_REFRESH_MS) return;
      paint(pending);
      target = pmrem.fromEquirectangular(source, target);
      painted = fingerprintOf(pending);
      pending = null;
      lastPaintMs = now;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      target.dispose();
      source.dispose();
      pmrem.dispose();
    },
  };
}

const acesScratch = new Color();

function acesFilmic(color: Color, exposure: number): Color {
  const k = exposure * ACES_EXPOSURE_PRESCALE;
  const r = color.r * k;
  const g = color.g * k;
  const b = color.b * k;
  const fr = rrtAndOdtFit(ACES_INPUT[0][0] * r + ACES_INPUT[0][1] * g + ACES_INPUT[0][2] * b);
  const fg = rrtAndOdtFit(ACES_INPUT[1][0] * r + ACES_INPUT[1][1] * g + ACES_INPUT[1][2] * b);
  const fb = rrtAndOdtFit(ACES_INPUT[2][0] * r + ACES_INPUT[2][1] * g + ACES_INPUT[2][2] * b);
  color.r = Math.min(1, Math.max(0, ACES_OUTPUT[0][0] * fr + ACES_OUTPUT[0][1] * fg + ACES_OUTPUT[0][2] * fb));
  color.g = Math.min(1, Math.max(0, ACES_OUTPUT[1][0] * fr + ACES_OUTPUT[1][1] * fg + ACES_OUTPUT[1][2] * fb));
  color.b = Math.min(1, Math.max(0, ACES_OUTPUT[2][0] * fr + ACES_OUTPUT[2][1] * fg + ACES_OUTPUT[2][2] * fb));
  return color;
}

function luminance(color: Color): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

// WebGPU tone-maps every pixel, the clear colour included
// (`_getFrameBufferTarget`). A background authored as a display colour must be
// handed over as the radiance that tone-maps back to it.
export function backgroundRadiance(displayedHex: number, renderer: Renderer): Color {
  const displayed = new Color().setHex(displayedHex);
  if (renderer.toneMapping !== ACESFilmicToneMapping) return displayed;
  const fitted = transform3(ACES_OUTPUT_INVERSE, [displayed.r, displayed.g, displayed.b]);
  const mixed: Vec3 = [
    rrtAndOdtFitInverse(fitted[0]),
    rrtAndOdtFitInverse(fitted[1]),
    rrtAndOdtFitInverse(fitted[2]),
  ];
  const exposed = transform3(ACES_INPUT_INVERSE, mixed);
  const k = renderer.toneMappingExposure * ACES_EXPOSURE_PRESCALE;
  return displayed.setRGB(exposed[0] / k, exposed[1] / k, exposed[2] / k, LinearSRGBColorSpace);
}

function radianceMatchingDisplay(displayed: Color, renderer: Renderer): number {
  if (renderer.toneMapping !== ACESFilmicToneMapping) return 1;
  const target = luminance(displayed);
  let low = 0;
  let high = RADIANCE_SEARCH_MAX;
  for (let i = 0; i < RADIANCE_SEARCH_STEPS; i++) {
    const mid = (low + high) / 2;
    acesScratch.copy(displayed).multiplyScalar(mid);
    if (luminance(acesFilmic(acesScratch, renderer.toneMappingExposure)) < target) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}
