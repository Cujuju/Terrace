import type { Component } from 'solid-js';
import type { HallId } from './halls.ts';

export interface Picture {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

export interface Specimen {
  readonly picture: Picture;
  /** Caption under the piece. Empty when the exhibit's own title names it. */
  readonly name: string;
  /** Drawn size, as a multiple of the usual specimen width. */
  readonly scale: number;
}

/** What hangs beside the label: a framed scene, loose models, or a working piece. */
export type Art =
  | { readonly kind: 'scene'; readonly picture: Picture; readonly alt: string }
  | { readonly kind: 'specimens'; readonly items: readonly Specimen[] }
  | { readonly kind: 'live'; readonly piece: Component };

/** `full` spans the wall; `left` and `right` place the art beside its label; `note` is a label alone. */
export type Layout = 'full' | 'left' | 'right' | 'note';

export interface Exhibit {
  readonly hall: HallId;
  /** Position within the hall, low to high. */
  readonly order: number;
  readonly title: string;
  readonly text: string;
  readonly layout: Layout;
  readonly art?: Art;
  /** Folders under `plugins/` this exhibit covers. The build checks every plugin is covered. */
  readonly plugins?: readonly string[];
}
