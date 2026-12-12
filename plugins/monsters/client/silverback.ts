import { Color, Float32BufferAttribute, MathUtils, type BufferGeometry, type Vector3 } from 'three';
import { YETI_TOTAL_HEIGHT } from './yeti-anatomy.ts';
import type { SkinFinish } from './geometry.ts';

const LOCK_LENGTH = YETI_TOTAL_HEIGHT / 75;
const MANTLE_LOFT = 0.024;
const roots = new Color(0x3e4d68);
const tips = new Color(0xbac8d2);
const mask = new Color(0x344563);
const saddle = new Color(0xdbccb0);
const { sin, cos, abs } = Math;
const band = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));
const saturate = (x: number) => MathUtils.clamp(x, 0, 1);

// Base coat and shells use the same bind-space field so the guard hairs line up.
export function silverbackCoat(skin: SkinFinish, origin: Vector3, isSaddle: boolean): SkinFinish {
  const paint = (geometry: BufferGeometry) => {
    const { position, normal } = geometry.attributes;
    const colours = new Float32BufferAttribute(new Float32Array(position.count * 3), 3);
    const rgb = new Color();
    for (let i = 0; i < position.count; i++) {
      const x = (position.getX(i) + origin.x) / YETI_TOTAL_HEIGHT;
      const y = (position.getY(i) + origin.y) / YETI_TOTAL_HEIGHT;
      const z = abs(position.getZ(i) + origin.z) / YETI_TOTAL_HEIGHT;
      const guard =
        saturate(
          0.44 +
            0.36 * sin(68 * y + cos(z * 73) + x * 30) +
            0.18 * cos(z * 121 - y * 35) +
            0.08 * cos(164 * x + 256 * z),
        ) ** 2;
      const mantle = band(y - 0.785, 0.139) * MathUtils.smoothstep(z, -0.027, 0.253);
      const shade = MathUtils.smoothstep(y, 0.093, 0.933) * (0.66 + 0.25 * normal.getY(i)) + 0.24 * mantle;
      rgb.copy(roots).lerp(tips, saturate(shade + 0.19 * guard));
      rgb.multiplyScalar(0.79 + 0.37 * guard);
      if (isSaddle) rgb.lerp(saddle, 0.87);
      rgb.lerp(mask, 0.85 * band(x - 0.427, 0.071) * band(y - 0.77, 0.083));
      const underarm = band(z - 0.21, 0.09) * band(y - 0.47, 0.18);
      rgb.multiplyScalar(1 - 0.36 * underarm);
      const drop = LOCK_LENGTH * guard * saturate(-normal.getY(i)) * MathUtils.smoothstep(y, 0.4, 0.6);
      position.setY(i, position.getY(i) - drop);
      position.setZ(i, position.getZ(i) + (position.getZ(i) + origin.z) * MANTLE_LOFT * guard * mantle);
      colours.setXYZ(i, rgb.r, rgb.g, rgb.b);
    }
    geometry.setAttribute('color', colours);
  };
  return { ...skin, pigment: { key: ['silverback', ...origin.toArray(), isSaddle].join('/'), paint } };
}
