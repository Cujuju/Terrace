export const CONTOUR_BOX = { width: 1600, height: 300, riser: 7 } as const;

const TERRACES = 4;
const POINT_SPACING = 20;
/** Swell of a contour line: waves across the page, and each wave's reach in box units. */
const WAVES = [
  { cycles: 0.8, reach: 34 },
  { cycles: 2.1, reach: 17 },
  { cycles: 4.7, reach: 6 },
] as const;
/** How far neighbouring contours drift out of step, in radians. */
const DRIFT = 0.7;
const FIRST_LINE = 68;
const LINE_GAP = 50;

function lineAt(seed: number, terrace: number, x: number): number {
  const across = (x / CONTOUR_BOX.width) * Math.PI * 2;
  const swell = WAVES.reduce(
    (sum, wave, i) => sum + Math.sin(across * wave.cycles + seed * (i + 2.3) + terrace * DRIFT) * wave.reach,
    0,
  );
  return FIRST_LINE + terrace * LINE_GAP + swell;
}

/** Closed paths, top terrace first, each covering everything below its contour. */
export function contourPaths(seed: number): string[] {
  return Array.from({ length: TERRACES }, (_, terrace) => {
    const points: string[] = [];
    for (let x = 0; x <= CONTOUR_BOX.width; x += POINT_SPACING) {
      points.push(`${x} ${lineAt(seed, terrace, x).toFixed(1)}`);
    }
    return `M${points.join('L')}V${CONTOUR_BOX.height}H0Z`;
  });
}
