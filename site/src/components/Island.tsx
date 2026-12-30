import type { Heightmap } from '@terrace/shared';
import { For, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { BRUSH_MODES, BRUSH_RADIUS } from '../island/brushes.ts';
import { NO_CELL, castShadows, createReliefTarget, drawRelief, type ReliefTarget } from '../island/relief.ts';
import { loadIsland } from '../island/terrain.ts';
import { NARROW_FRAMING, NARROW_WINDOW, WIDE_FRAMING, fitView } from '../island/view.ts';

const RISE_MS = 1800;
/** Quicker than the game's repeat, so a short visit still moves land. */
const STROKE_INTERVAL_MS = 70;
const MAX_CANVAS_WIDTH = 1500;
const KEY_STEP_CELLS = 6;

const ARROWS: Readonly<Record<string, readonly [x: number, y: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const easeOut = (t: number): number => 1 - (1 - t) ** 4;

export function Island(): JSX.Element {
  let canvas!: HTMLCanvasElement;
  const [mode, setMode] = createSignal(BRUSH_MODES[0]);
  const [failed, setFailed] = createSignal(false);

  onMount(() => {
    const context = canvas.getContext('2d')!;
    let map: Heightmap | null = null;
    let shadows = new Uint8Array(0);
    let target: ReliefTarget | null = null;
    let cursor: { x: number; y: number } | null = null;
    let riseStart: number | null = null;
    let sculpting = false;
    /** The pointer holding the brush. Others are ignored until it lets go. */
    let holder: number | null = null;
    let lastStroke = 0;
    /** A touch that may yet turn out to be a scroll. */
    let undecided: { x: number; y: number } | null = null;
    let frame = 0;
    let disposed = false;

    const requestDraw = (): void => {
      if (frame === 0 && !disposed) frame = requestAnimationFrame(draw);
    };

    const sculptAtCursor = (): void => {
      if (map === null || cursor === null) return;
      mode().apply(map, cursor.x, cursor.y);
      castShadows(map, shadows);
    };

    function draw(now: number): void {
      frame = 0;
      if (map === null || target === null) return;
      if (sculpting && now - lastStroke >= STROKE_INTERVAL_MS) {
        lastStroke = now;
        sculptAtCursor();
      }
      riseStart ??= now;
      const rise = easeOut(Math.min(1, (now - riseStart) / RISE_MS));
      const { width, height } = canvas;
      const framing = matchMedia(NARROW_WINDOW).matches ? NARROW_FRAMING : WIDE_FRAMING;
      const brush = cursor === null ? null : { ...cursor, radius: BRUSH_RADIUS };
      drawRelief(target, map, shadows, fitView(map.size, width, height, framing), rise, brush);
      context.putImageData(target.image, 0, 0);
      if (rise < 1 || sculpting) requestDraw();
    }

    const pointAt = (event: PointerEvent): void => {
      if (map === null || target === null) return;
      const box = canvas.getBoundingClientRect();
      const column = Math.floor(((event.clientX - box.left) / box.width) * canvas.width);
      const row = Math.floor(((event.clientY - box.top) / box.height) * canvas.height);
      // A captured pointer can leave the canvas, and a column past the edge would read a neighbouring row.
      const across = column >= 0 && column < canvas.width;
      const cell = across ? (target.cellAt[row * canvas.width + column] ?? NO_CELL) : NO_CELL;
      cursor = cell === NO_CELL ? null : { x: cell % map.size, y: Math.floor(cell / map.size) };
      requestDraw();
    };

    const beginStroke = (): void => {
      undecided = null;
      sculpting = true;
      lastStroke = performance.now();
      sculptAtCursor();
      requestDraw();
    };

    const release = (): void => {
      holder = null;
      undecided = null;
      sculpting = false;
    };

    const isFree = (event: PointerEvent): boolean => holder === null || holder === event.pointerId;

    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || holder !== null) return;
      pointAt(event);
      if (cursor === null) return;
      holder = event.pointerId;
      if (event.pointerType === 'mouse') {
        canvas.setPointerCapture(event.pointerId);
        beginStroke();
      } else {
        undecided = { x: event.clientX, y: event.clientY };
      }
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!event.isPrimary || !isFree(event)) return;
      pointAt(event);
      // Up and down belongs to the page's scroll; sideways is a stroke.
      if (undecided !== null && Math.abs(event.clientX - undecided.x) > Math.abs(event.clientY - undecided.y)) beginStroke();
    });
    canvas.addEventListener('pointerup', (event) => {
      if (event.pointerId !== holder) return;
      if (undecided !== null) beginStroke();
      release();
    });
    canvas.addEventListener('pointercancel', (event) => {
      if (event.pointerId === holder) release();
    });
    canvas.addEventListener('pointerleave', (event) => {
      if (!isFree(event)) return;
      release();
      cursor = null;
      requestDraw();
    });
    canvas.addEventListener('blur', () => {
      release();
      cursor = null;
      requestDraw();
    });
    canvas.addEventListener('keydown', (event) => {
      if (map === null) return;
      const arrow = ARROWS[event.key];
      const sculpts = event.key === 'Enter' || event.key === ' ';
      if (arrow === undefined && !sculpts) return;
      event.preventDefault();
      const last = map.size - 1;
      const from = cursor ?? { x: map.size >> 1, y: map.size >> 1 };
      const [dx, dy] = arrow ?? [0, 0];
      cursor = {
        x: Math.min(last, Math.max(0, from.x + dx * KEY_STEP_CELLS)),
        y: Math.min(last, Math.max(0, from.y + dy * KEY_STEP_CELLS)),
      };
      if (sculpts) sculptAtCursor();
      requestDraw();
    });

    const resize = new ResizeObserver(() => {
      const ratio = Math.min(window.devicePixelRatio, 2, MAX_CANVAS_WIDTH / canvas.clientWidth);
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      if (width === 0 || height === 0 || (width === canvas.width && height === canvas.height && target !== null)) return;
      canvas.width = width;
      canvas.height = height;
      target = createReliefTarget(width, height);
      requestDraw();
    });
    resize.observe(canvas);

    loadIsland().then(
      (island) => {
        map = island;
        shadows = new Uint8Array(island.cells.length);
        castShadows(island, shadows);
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) riseStart = -RISE_MS;
        requestDraw();
      },
      () => setFailed(true),
    );

    onCleanup(() => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
    });
  });

  return (
    <div class="island" classList={{ 'island--failed': failed() }}>
      <canvas
        ref={canvas}
        class="island__canvas"
        tabindex="0"
        role="application"
        aria-label="A terraced island you can sculpt. Arrow keys move the brush, Enter sculpts."
      />
      <div class="island__tools" role="group" aria-label="Brush">
        <For each={BRUSH_MODES}>
          {(entry) => (
            <button type="button" aria-pressed={mode() === entry} onClick={() => setMode(entry)}>
              <Dynamic component={entry.icon} />
              {entry.name}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
