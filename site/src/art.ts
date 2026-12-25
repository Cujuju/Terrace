import type { Art, Picture, Specimen } from './types.ts';

const SCENES = import.meta.glob<Picture>('./assets/scenes/*.webp', { eager: true, query: '?sized', import: 'default' });
const SPECIMENS = import.meta.glob<Picture>('./assets/specimens/*.webp', {
  eager: true,
  query: '?sized',
  import: 'default',
});

function pictureAt(files: Record<string, Picture>, path: string): Picture {
  const picture = files[path];
  if (picture === undefined) throw new Error(`Missing art file ${path}`);
  return picture;
}

export const scenePicture = (name: string): Picture => pictureAt(SCENES, `./assets/scenes/${name}.webp`);

/** A framed capture: `assets/scenes/<name>.webp`. */
export const scene = (name: string, alt: string): Art => ({ kind: 'scene', picture: scenePicture(name), alt });

/** A cut-out model: `assets/specimens/<file>.webp`. */
export const specimen = (file: string, name: string, scale = 1): Specimen => ({
  picture: pictureAt(SPECIMENS, `./assets/specimens/${file}.webp`),
  name,
  scale,
});

export const specimens = (...items: readonly Specimen[]): Art => ({ kind: 'specimens', items });
