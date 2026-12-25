import type { Art, Picture, Specimen } from './types.ts';

/** A framed capture. */
export const scene = (picture: Picture, alt: string): Art => ({ kind: 'scene', picture, alt });

/** A cut-out model. */
export const specimen = (picture: Picture, name: string, scale = 1): Specimen => ({ picture, name, scale });

export const specimens = (...items: readonly Specimen[]): Art => ({ kind: 'specimens', items });
