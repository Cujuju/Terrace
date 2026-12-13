import { Color, LatheGeometry, PlaneGeometry, Vector2, Vector3 } from 'three';
import { createRequire } from 'node:module';

const cli = createRequire(import.meta.resolve('@gltf-transform/cli'));
const sharp = cli('sharp');
const { sin, cos, PI, abs, hypot } = Math;

// A single two-sided sheet. The yard holds the head taut, the two clews pull the foot down.
export async function cutSail(doc, sail) {
  const source = sail.getAttribute('POSITION');
  const [, foot, port] = source.getMin([]);
  const [mast, head, starboard] = source.getMax([]);
  const panels = 8,
    courses = 5;
  const sheet = new PlaneGeometry(1, 1, panels, courses);
  const { position, uv } = sheet.attributes;
  const height = head - foot,
    width = starboard - port;
  const yardInset = 0.005;
  const belly = height * 0.24,
    clewDraft = height * 0.055,
    footRise = height * 0.085;
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i),
      v = 1 - uv.getY(i);
    const fullness = sin(PI * u);
    const draft = belly * sin(PI * v) * (0.48 + 0.52 * fullness) + clewDraft * v;
    position.setXYZ(
      i,
      mast - yardInset + draft,
      head - height * v + footRise * fullness * v ** 2,
      port + width * u,
    );
    uv.setY(i, v);
  }
  sheet.computeVertexNormals();
  for (const [key, attr] of Object.entries({
    POSITION: position,
    NORMAL: sheet.attributes.normal,
    TEXCOORD_0: uv,
  })) {
    const accessor = doc
      .createAccessor()
      .setType('VEC' + attr.itemSize)
      .setArray(attr.array)
      .setBuffer(source.getBuffer());
    sail.setAttribute(key, accessor);
  }
  sail.getIndices().setArray(sheet.index.array);

  // Neutral canvas and faded ochre edging multiply both the natural and combat instance tints.
  const w = 256,
    h = 192,
    cloth = Buffer.alloc(w * h * 3);
  const panel = w / panels,
    hem = 6,
    stitchPitch = 4;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const edge = Math.min(x, w - x - 1, y, h - y - 1);
      const seam = x % panel,
        lap = seam === 0 || (seam === 2 && y % stitchPitch !== 0);
      const weave = 0.017 * cos(x * PI) + 0.018 * sin(y * 2) + 0.012 * sin(17 * x + y);
      const fold = 0.96 - 0.035 * cos((2 * PI * seam) / panel) - 0.06 * (y / h) ** 3;
      const tint = edge < hem || edge === hem + 3 ? [144, 91, 51] : [255, 252, 244];
      const shade = (fold + weave) * (lap ? 0.8 : 1);
      cloth.set(
        tint.map((channel) => Math.min(255, Math.round(channel * shade))),
        (y * w + x) * 3,
      );
    }
  const image = await sharp(cloth, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
  const canvas = doc.createTexture('Hemmed flax').setMimeType('image/png').setImage(image);
  sail.getMaterial().setBaseColorTexture(canvas).setDoubleSided(true);
}

// Preserve hard corners at the rail, plank ends and deck. Blend matching longitudinal facets only.
export function fairPlanking(prim) {
  const p = prim.getAttribute('POSITION'),
    n = prim.getAttribute('NORMAL');
  const groups = new Map();
  const crease = cos(PI / 4);
  for (let i = 0; i < p.getCount(); i++) {
    const key = p.getElement(i, []).join(',');
    const neighbours = groups.get(key) ?? [];
    neighbours.push({ i, normal: new Vector3().fromArray(n.getElement(i, [])) });
    groups.set(key, neighbours);
  }
  for (const neighbours of groups.values()) {
    for (const { i, normal } of neighbours) {
      const blended = new Vector3();
      for (const other of neighbours) if (normal.dot(other.normal) > crease) blended.add(other.normal);
      n.setElement(i, blended.normalize().toArray());
    }
  }
}

// The skiff export used sRGB channel values directly as linear factors. Separate tarred boards from the oak seats.
export function skiffWood(rgb, p, n) {
  if (rgb.r === 1) return rgb.setHex(0xdfac69);
  const sole = rgb.r > 0.46,
    dark = rgb.r < 0.35;
  const upperFace = n.y > 0.7;
  const timber = sole ? 0xc58e51 : dark ? (upperFace ? 0xcd9756 : 0x8a512f) : 0xbd7746;
  const grain = 0.94 + 0.06 * sin(p.x * 137 + p.z * 59);
  const wetKeel = Math.min(1, 0.5 + p.y * 11);
  return rgb.setHex(timber).multiplyScalar(grain * wetKeel);
}

// A recessed gasket, raised metal retaining ring and curved lens within the original top anchor.
export function canopy(prim, id) {
  const pos = prim.getAttribute('POSITION');
  const [radius, top] = pos.getMax([]),
    bottom = pos.getMin([])[1];
  const shoulder = id === 'saucer-b' ? 0.65 : 0.76;
  const section = [
    [1, 0],
    [0.985, 0.19],
    [0.92, 0.27],
    [0.895, 0.14],
    [0.86, 0.14],
    [shoulder, 0.48],
    [0.56, 0.75],
    [0.34, 0.92],
    [0.16, 0.99],
    [0, 1],
  ];
  const segments = 48;
  const mesh = new LatheGeometry(
    section.map(([r, y]) => new Vector2(r * radius, bottom + y * (top - bottom))),
    segments,
  );
  // LatheGeometry emits coincident pole vertices and a second zero-area triangle per final quad.
  const pole = section.length - 1;
  for (let i = pole; i < mesh.attributes.normal.count; i += section.length)
    mesh.attributes.normal.setXYZ(i, 0, 1, 0);
  const faces = mesh.index.array.filter((_, i, indices) => indices[i - (i % 3)] % section.length !== pole);
  pos.setArray(mesh.attributes.position.array);
  prim.getAttribute('NORMAL').setArray(mesh.attributes.normal.array);
  prim.getIndices().setArray(faces);
}

const glass = {
  'saucer-a': new Color(0x407ba0),
  'saucer-b': new Color(0x426275),
  'saucer-c': new Color(0x8c5375),
};
const trim = new Color(0xbd9665);
export function finishSaucer(rim, part, p, n, rgb, id) {
  const radius = hypot(p.x, p.z);
  if (part === 'dome') {
    const edge = radius / rim;
    if (edge > 0.91) return rgb.copy(trim);
    if (edge > 0.84) return rgb.setHex(0x171a1f);
    return rgb.copy(glass[id]).multiplyScalar(1 - 0.8 * edge ** 2);
  }
  if (part === 'deck') return rgb.multiplyScalar(n.y > 0.8 ? 1 : 0.44);
  // Darken the undercut below the polished lip, keeping emitters independent of the hull finish.
  const underside = n.y < 0 ? 0.62 : 1;
  const bay = Math.atan2(p.z, p.x) * 16;
  const panel = 0.89 + 0.1 * cos(bay);
  return rgb.multiplyScalar(underside * panel);
}

export function finishBoat(part, p, n, rgb) {
  if (part === 'hull') {
    const waterline = 0.11;
    const wet = Math.min(1, Math.max(0, (waterline - p.y) / 0.06));
    rgb.multiplyScalar(1 - wet * 0.45);
    if (n.y > 0.8) rgb.multiply(new Color(0xffe8bd));
  } else if (part === 'deck') {
    rgb.multiplyScalar(0.89 + 0.1 * cos(p.z * 111));
  } else if (part.startsWith('oar')) {
    rgb.multiplyScalar(1 - abs(p.z) * 1.5);
  }
  return rgb;
}
