import { Color, MathUtils } from 'three';
import type { VertexFinish } from '../../../client/src/render/rigFinish.ts';
import {
  CTHULHU_FAN_EXTENSION,
  CTHULHU_WING_BACKSET,
  CTHULHU_WIDTH_CELLS,
  CTHULHU_LURK_DEPTH,
} from './anatomy.ts';

const { sin, cos, hypot, atan2, abs } = Math;
const { smoothstep } = MathUtils;
const band = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));
const saturate = (value: number) => MathUtils.clamp(value, 0, 1);

const mantle = new Color(0x895079);
const mantleSpots = new Color(0xe49271);
const hood = new Color(0x925678);
const arms = new Color(0xae6071);
const underside = new Color(0xf7ae89);
const lid = new Color(0x693244);

type KrakenPart = 'mantle' | 'head' | 'arm' | 'brow';

export function krakenSkinFinish(part: KrakenPart): VertexFinish {
  return (p, n, rgb) => {
    const { x, y } = p,
      z = abs(p.z);
    const marbling =
      sin((x + z) * 7 + y * 8 + cos(4 * y - 2 * z)) * cos(z * 9 - 4 * x + sin(5 * y)) +
      sin(x * 16 - y * 8) * cos(z * 13 - y * 9) * 0.39;
    if (part === 'mantle') {
      const slope = y * 0.31 - x * 0.81,
        az = atan2(z, y + 0.53 * x - 1);
      const rib = cos(12 * az + 1.2 * sin(0.85 * slope));
      const crown = smoothstep(y, 1.38, 3.21);
      p.z *= 0.86 + 0.09 * smoothstep(y, 1.1, 2.8) + 0.035 * rib;
      p.x -= 0.24 * crown;
      p.y += 0.07 * rib * crown;
      rgb.setHex(0x37253f).lerp(mantle, saturate(0.4 + 0.29 * marbling + 0.27 * rib));
      rgb.lerp(mantleSpots, 0.65 * saturate((marbling - 0.68) * 2));
      rgb.multiplyScalar((0.55 + 0.69 * smoothstep(y, 0.68, 2)) * (0.67 + 0.35 * smoothstep(y, 1.84, 3.45)));
    } else if (part === 'head') {
      const socket = band(hypot(x - 0.95, y - 1.14, z - 1.22), 0.54);
      const crown = smoothstep(y, 0.79, 1.99);
      rgb.setHex(0x442347).lerp(hood, saturate(0.57 * crown + 0.27 * marbling));
      rgb.multiplyScalar(0.9 - 0.69 * socket + 0.14 * marbling);
      p.y += 0.052 * cos(z * 8) * crown;
    } else if (part === 'arm') {
      const radius = hypot(x, z),
        edge = band(radius - 1.65, 0.8);
      rgb.setHex(0x41223c).lerp(arms, saturate(0.27 + 0.21 * marbling + 0.41 * edge));
      rgb.lerp(underside, saturate(-n.y) * (0.6 + 0.21 * cos(radius * 32)));
      rgb.multiplyScalar(0.55 + 0.57 * smoothstep(radius, 0.72, 2));
    } else rgb.lerp(lid, 0.54 * saturate(n.y));
  };
}

const scales = new Color(0x437666);
const crownGreen = new Color(0x508366);
const beard = new Color(0x6ca08b);
const suckers = new Color(0x858366);
const membrane = new Color(0x4d8373);
const wingBone = new Color(0x346c5d);

type CthulhuPart = 'torso' | 'head' | 'tentacle' | 'membrane' | 'rib';

export function cthulhuSkinFinish(part: CthulhuPart): VertexFinish {
  return (p, n, rgb) => {
    const { x, y } = p,
      z = abs(p.z);
    const ridge =
      sin(7.1 * x + 2 * y + 1.1 * cos(3 * z)) * cos(6 * z - 4 * y) +
      0.49 * sin(7.5 * y + 3.42 * x) * cos(14 * z - 3 * x);
    if (part === 'torso') {
      const crest = band(y - 5.43, 0.72);
      rgb.setHex(0x103338).lerp(scales, 0.45 + 0.21 * ridge + 0.23 * crest);
      const chinShadow = band(y - 6.29, 0.84) * smoothstep(x, 0, 1.2);
      rgb.multiplyScalar((0.58 + 0.6 * smoothstep(y, 0.3, 5.2)) * (1 - 0.62 * chinShadow));
    } else if (part === 'head') {
      const eye = band(hypot(x - 2.2, y - 9, z - 1), 0.52);
      const crown = smoothstep(y, 8.6, 10.1);
      const crease = sin(9.5 * z - 1.82 * y + 4 * x);
      const forehead = band(y - 9.39, 0.19) * band(z - 0.89, 0.74) * saturate(x - 1.02);
      const sockets = band(y - 8.99, 0.25) * band(z - 0.92, 0.49) * saturate(x - 1.02);
      rgb.setHex(0x194447).lerp(crownGreen, 0.33 + 0.125 * ridge + 0.24 * crown + 0.07 * crease);
      rgb.multiplyScalar(
        (1 - 0.77 * eye) * (0.68 + 0.43 * smoothstep(y, 7.4, 9)) * (1 + 0.29 * forehead - 0.55 * sockets),
      );
      const lifts = band(y - 9.45, 0.57);
      p.x += 0.085 * crease * lifts + 0.19 * forehead - 0.08 * sockets;
      p.y += 0.1 * cos(5.8 * z + 1.7 * x) * crown;
      p.z *= 1 + 0.09 * lifts;
    } else if (part === 'tentacle') {
      rgb.setHex(0x215453).lerp(beard, saturate(0.23 + 0.25 * ridge + 0.23 * band(y - 6.24, 0.68)));
      rgb.lerp(suckers, 0.33 * saturate(n.x) * (0.55 + 0.4 * sin(29 * y + 4 * z)));
      rgb.multiplyScalar(0.63 + 0.37 * smoothstep(x, 1.5, 2.7));
    } else {
      if (part === 'membrane')
        rgb.setHex(0x132f32).lerp(membrane, saturate(0.29 + 0.27 * ridge + 0.22 * smoothstep(y, 6, 9)));
      else rgb.copy(wingBone).multiplyScalar(0.86 + 0.26 * ridge);
      // Spread the exposed fan, keeping the submerged wing within the swimming footprint.
      const unfold = saturate((-x - CTHULHU_WING_BACKSET) * 0.38);
      const spread = unfold * (CTHULHU_FAN_EXTENSION * (0.47 + 0.53 * smoothstep(y, 3.6, 8.2)));
      const clearance =
        CTHULHU_WIDTH_CELLS / 2 - z + CTHULHU_FAN_EXTENSION * smoothstep(y, CTHULHU_LURK_DEPTH, 8.2);
      p.z += Math.sign(p.z) * Math.min(spread, clearance);
      p.x += unfold * 0.59;
      rgb.multiplyScalar(0.82 + 0.24 * sin(y * 3 + 0.29 * z) + 0.19 * smoothstep(y, 6.4, 9.2));
    }
  };
}
