import { For, type JSX } from 'solid-js';
import { CONTOUR_BOX, contourPaths } from '../contours.ts';

/** The stepped edge between two halls: each contour drops one terrace toward the next wall colour. */
export function Strata(props: { readonly from: string; readonly to: string; readonly seed: number }): JSX.Element {
  const paths = (): string[] => contourPaths(props.seed);
  const tread = (step: number): string =>
    `color-mix(in oklab, ${props.to} ${((step + 1) / paths().length) * 100}%, ${props.from})`;
  return (
    <svg
      class="strata"
      viewBox={`0 0 ${CONTOUR_BOX.width} ${CONTOUR_BOX.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ background: props.from }}
    >
      <For each={paths()}>
        {(path, step) => (
          <>
            <path d={path} style={{ fill: `color-mix(in oklab, ${tread(step())} 45%, black)` }} />
            <path d={path} transform={`translate(0 ${CONTOUR_BOX.riser})`} style={{ fill: tread(step()) }} />
          </>
        )}
      </For>
    </svg>
  );
}
