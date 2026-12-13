import { visualReplay } from './visualReplay.ts';
import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  LineSegments,
  PlaneGeometry,
  Sprite,
  type Object3D,
  type SpriteMaterial,
} from 'three';
import { LineBasicNodeMaterial, PointsNodeMaterial, type NodeMaterial } from 'three/webgpu';
import {
  attribute,
  cos,
  float,
  fract,
  int,
  normalize,
  select,
  sin,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import { compose, discard } from '../../render/materialSlots.ts';
import { createMassSlots } from './discSlots.ts';
import type { InterpolatedDisc } from './discInterpolator.ts';
import {
  CLOUD_BASE_WORLD_Y,
  PRECIPITATION_COLUMN_WORLD_UNITS,
  seedRadius,
  type PrecipitationProfile,
} from './precipitation.ts';

const TWO_PI = Math.PI * 2;

export const PRECIPITATION_FIELD_DRAW_OBJECTS = 1;

export interface PrecipitationFieldSpec {
  readonly maxMasses: number;
  readonly name: string;
  readonly renderOrder: number;
  readonly canopyFraction: number;
  readonly applyRevealClip: (material: NodeMaterial, label: string) => void;
}

export interface PrecipitationField {
  readonly object: Object3D;
  claimSlot(): number;
  setDensity(slot: number, fraction: number): void;
  update(slot: number, disc: InterpolatedDisc, elapsed: number): void;
  updateWorld(
    slot: number,
    x: number,
    z: number,
    radius: number,
    intensity: number,
    vx: number,
    vz: number,
    elapsed: number,
  ): void;
  park(slot: number): void;
  dispose(): void;
}

// One draw per kind, animated on the GPU: each particle's fall, sway and
// streak come from its seed attributes, the clock and its slot's uniforms.
export function createPrecipitationField(
  profile: PrecipitationProfile,
  spec: PrecipitationFieldSpec,
): PrecipitationField {
  const verticesPerParticle = profile.form === 'streak' ? 2 : 1;
  const particles = spec.maxMasses * profile.count;
  const vertices = particles * verticesPerParticle;

  const slotOf = new Float32Array(vertices);
  const disc = new Float32Array(vertices * 2);
  const births = new Float32Array(vertices);
  const phases = new Float32Array(vertices);
  const densities = new Float32Array(vertices);
  const ends = new Float32Array(vertices);
  const random = visualReplay?.particles ?? Math.random;
  let write = 0;
  for (let particle = 0; particle < particles; particle++) {
    const slot = Math.floor(particle / profile.count);
    const r = seedRadius(random(), profile.innerRadiusFraction, spec.canopyFraction);
    const angle = random() * TWO_PI;
    const birth = random();
    const phase = random() * TWO_PI;
    const densitySeed = random();
    for (let end = 0; end < verticesPerParticle; end++) {
      slotOf[write] = slot;
      disc[write * 2] = Math.cos(angle) * r;
      disc[write * 2 + 1] = Math.sin(angle) * r;
      births[write] = birth;
      phases[write] = phase;
      densities[write] = densitySeed;
      ends[write] = end;
      write++;
    }
  }

  const geometry = profile.form === 'streak' ? new BufferGeometry() : new PlaneGeometry();
  if (profile.form === 'streak') {
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(vertices * 3), 3));
  }
  const particleAttribute = (array: Float32Array, itemSize: number) =>
    profile.form === 'streak'
      ? new Float32BufferAttribute(array, itemSize)
      : new InstancedBufferAttribute(array, itemSize);
  geometry.setAttribute('aSlot', particleAttribute(slotOf, 1));
  geometry.setAttribute('aDisc', particleAttribute(disc, 2));
  geometry.setAttribute('aBirth', particleAttribute(births, 1));
  geometry.setAttribute('aPhase', particleAttribute(phases, 1));
  geometry.setAttribute('aDensity', particleAttribute(densities, 1));
  geometry.setAttribute('aEnd', particleAttribute(ends, 1));

  const slots = createMassSlots(spec.maxMasses);
  const massDensity: number[] = Array.from({ length: spec.maxMasses }, () => 1);
  const massXZNode = uniformArray<'vec2'>(slots.massXZ, 'vec2');
  const massSizeNode = uniformArray<'vec2'>(slots.massSize, 'vec2');
  const massVelocityNode = uniformArray<'vec2'>(slots.massVelocity, 'vec2');
  const massDensityNode = uniformArray<'float'>(massDensity, 'float');
  // Fall and sway phases advance in float64 on the CPU; the shader only wraps.
  const fallPhaseNode = uniform(0);
  const swayPhaseNode = uniform(0);

  const slot = int(attribute<'float'>('aSlot', 'float').add(0.5));
  const centre = massXZNode.element(slot);
  const size = massSizeNode.element(slot);
  const velocity = massVelocityNode.element(slot);
  const aDisc = attribute<'vec2'>('aDisc', 'vec2');
  const aBirth = attribute<'float'>('aBirth', 'float');
  const aPhase = attribute<'float'>('aPhase', 'float');
  const aDensitySeed = attribute<'float'>('aDensity', 'float');
  const aEnd = attribute<'float'>('aEnd', 'float');

  const fraction = fract(aBirth.add(fallPhaseNode));
  const swayAngle = swayPhaseNode.add(aPhase);
  const sway =
    profile.swayWorldUnits === 0
      ? vec2(0, 0)
      : vec2(sin(swayAngle), cos(swayAngle)).mul(profile.swayWorldUnits);
  const streak =
    profile.form === 'streak'
      ? normalize(vec3(velocity.x, float(-profile.fallSpeed), velocity.y))
          .mul(profile.streakLength)
          .mul(aEnd)
      : vec3(0, 0, 0);
  const head = vec3(
    centre.x.add(aDisc.x.mul(size.x)).add(sway.x),
    float(CLOUD_BASE_WORLD_Y).sub(fraction.mul(PRECIPITATION_COLUMN_WORLD_UNITS)),
    centre.y.add(aDisc.y.mul(size.x)).add(sway.y),
  );
  const lit = size.y.greaterThan(0);
  const parked = vec3(centre.x, float(CLOUD_BASE_WORLD_Y), centre.y);
  const dense = aDensitySeed.lessThanEqual(massDensityNode.element(slot));
  const densityGate = select(dense, float(1), float(0));
  const fade = varying(size.y.mul(profile.opacity).mul(densityGate), 'vPrecipitationFade');

  const material =
    profile.form === 'streak'
      ? new LineBasicNodeMaterial({ color: profile.color, transparent: true, depthWrite: false })
      : new PointsNodeMaterial({
          color: profile.color,
          size: profile.spriteSize,
          sizeAttenuation: true,
          transparent: true,
          depthWrite: false,
        });
  compose(material, 'position', () => select(lit, head.add(streak), parked));
  compose(material, 'opacity', (previous) => previous.mul(fade));
  discard(material, fade.lessThanEqual(0));
  const label = `${spec.name} precipitation`;
  material.name = label;
  spec.applyRevealClip(material, label);

  const object =
    material instanceof PointsNodeMaterial
      // Sprite accepts node materials at runtime; its typings still require SpriteMaterial.
      ? new Sprite(material as unknown as SpriteMaterial)
      : new LineSegments(geometry, material);
  if (object instanceof Sprite) {
    object.geometry = geometry;
    object.count = particles;
  }
  object.name = `${spec.name}:precipitation`;
  object.renderOrder = spec.renderOrder;
  object.visible = false;
  object.frustumCulled = false;

  function advanceClock(elapsed: number): void {
    fallPhaseNode.value = (elapsed * profile.fallSpeed) / PRECIPITATION_COLUMN_WORLD_UNITS % 1;
    swayPhaseNode.value = (elapsed * profile.swayHz * TWO_PI) % TWO_PI;
  }

  return {
    object,

    claimSlot(): number {
      return slots.claim();
    },

    setDensity(slot: number, fraction: number): void {
      if (slot < 0 || slot >= massDensity.length) return;
      massDensity[slot] = Math.min(1, Math.max(0, fraction));
    },

    update(slot: number, disc: InterpolatedDisc, elapsed: number): void {
      advanceClock(elapsed);
      object.visible = slots.update(slot, disc);
    },

    updateWorld(slot, x, z, radius, intensity, vx, vz, elapsed): void {
      advanceClock(elapsed);
      object.visible = slots.updateWorld(slot, x, z, radius, intensity, vx, vz);
    },

    park(slot: number): void {
      if (slot >= 0 && slot < massDensity.length) massDensity[slot] = 1;
      object.visible = slots.park(slot);
    },

    dispose(): void {
      geometry.dispose();
      material.dispose();
      slots.reset();
      massDensity.fill(1);
    },
  };
}
