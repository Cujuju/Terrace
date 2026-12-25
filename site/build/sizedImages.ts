import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const SUFFIX = '?sized';
const CHUNK_TYPE_AT = 12;
const LOSSY_SIZE_AT = 26;
const LOSSLESS_SIZE_AT = 21;
const EXTENDED_SIZE_AT = 24;
const FOURTEEN_BITS = 0x3fff;

interface Size {
  readonly width: number;
  readonly height: number;
}

/** Reads the picture size from a WebP header, in any of the format's three layouts. */
function webpSize(file: string): Size {
  const bytes = readFileSync(file);
  const layout = bytes.toString('latin1', CHUNK_TYPE_AT, CHUNK_TYPE_AT + 4);
  if (layout === 'VP8 ') {
    return {
      width: bytes.readUInt16LE(LOSSY_SIZE_AT) & FOURTEEN_BITS,
      height: bytes.readUInt16LE(LOSSY_SIZE_AT + 2) & FOURTEEN_BITS,
    };
  }
  if (layout === 'VP8L') {
    const bits = bytes.readUInt32LE(LOSSLESS_SIZE_AT);
    return { width: (bits & FOURTEEN_BITS) + 1, height: ((bits >>> 14) & FOURTEEN_BITS) + 1 };
  }
  if (layout === 'VP8X') {
    return {
      width: bytes.readUIntLE(EXTENDED_SIZE_AT, 3) + 1,
      height: bytes.readUIntLE(EXTENDED_SIZE_AT + 3, 3) + 1,
    };
  }
  throw new Error(`${file} is not a WebP image`);
}

/** `import art from './x.webp?sized'` gives `{ src, width, height }`, so pages reserve room before art loads. */
export function sizedImages(): Plugin {
  return {
    name: 'terrace-sized-images',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith(SUFFIX)) return null;
      const file = id.slice(0, -SUFFIX.length);
      this.addWatchFile(file);
      const { width, height } = webpSize(file);
      return `import src from ${JSON.stringify(`${file}?url`)};\nexport default { src, width: ${width}, height: ${height} };`;
    },
  };
}
