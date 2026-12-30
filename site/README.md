# Terrace site

The showcase page: a static build with no server. It descends through the
world's elevation, one hall per level.

```sh
pnpm --filter @terrace/site dev
pnpm --filter @terrace/site build   # writes site/dist
```

The build uses relative URLs, so `site/dist` works at any path on any static host.

## Add a feature

Add one file to `src/exhibits/`, plus its picture if it has one. Nothing else needs
editing:

```ts
import { scene } from '../art.ts';
import aurora from '../assets/scenes/aurora.webp?sized';
import type { Exhibit } from '../types.ts';

export const exhibit: Exhibit = {
  hall: 'sky',
  order: 60,
  title: 'Aurora',
  text: 'Curtains of light on cold, clear nights.',
  layout: 'left',
  plugins: ['aurora'],
  art: scene(aurora, 'Green light over a snowy plateau'),
};
```

- `hall` is one of the ids in `src/halls.ts`. `order` places it within the hall.
- `layout` is `full`, `left` or `right` for where the art sits, or `note` for text alone.
- `plugins` names the folders under `plugins/` it covers. The build fails if any
  plugin is left uncovered, so a new plugin cannot ship without an exhibit.
- `art` is a `scene`, `specimens`, or `{ kind: 'live', piece: Component }`. Images are
  WebP, kept in `src/assets/` and imported with `?sized`, which adds their dimensions.
  A live piece is a component in `src/components/`.

A new hall is one entry in `src/halls.ts`.
