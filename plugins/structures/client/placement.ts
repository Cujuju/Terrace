import { CELL_WORLD_SIZE } from '@terrace/shared';
import {
  settlementRace,
  structureKey,
  structureVariation,
  type StructureCell,
  type StructureTier,
} from '../protocol.ts';
import type { StructurePlacement } from './models.ts';
import {
  SKIFF_MOORING_SPACING_CELLS_SQUARED,
  createSiteSurveyCache,
  surveyChunks,
  surveySite,
  type SiteSurvey,
  type SiteSurveyCache,
  type TerrainRevisionLookup,
} from './site.ts';
import { skiffsForSettlement, type SkiffPlacement } from './skiffs.ts';

export type GroundLookup = (x: number, y: number) => number | null;

export interface PlacementResult {
  readonly placements: StructurePlacement[];
  readonly skiffs: SkiffPlacement[];
  readonly pendingGround: number;
  readonly pendingSite: number;
  /** Cells whose ground or site survey awaits terrain the client does not hold yet. */
  readonly pendingCells: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

type Site =
  | { cell: StructureCell; groundY: null; survey: null }
  | { cell: StructureCell; groundY: number; survey: SiteSurvey };

function resolveSite(cell: StructureCell, drawnAt: GroundLookup, surveys?: SiteSurveyCache): Site {
  const groundY = drawnAt(cell.x, cell.y);
  if (groundY === null) return { cell, groundY, survey: null };
  const survey = surveys?.surveyAt(drawnAt, cell.x, cell.y) ?? surveySite(drawnAt, cell.x, cell.y);
  return { cell, groundY, survey };
}

export function placementsFor(
  cells: Iterable<StructureCell>,
  drawnAt: GroundLookup,
  surveys?: SiteSurveyCache,
): PlacementResult {
  surveys?.beginPass();
  const sites = Array.from(cells, (cell) => resolveSite(cell, drawnAt, surveys));
  surveys?.endPass();
  return assemble(sites);
}

function assemble(sites: Iterable<Site>): PlacementResult {
  const placements: StructurePlacement[] = [];
  const skiffs: SkiffPlacement[] = [];
  const harbours: Array<{
    key: number;
    tier: StructureTier;
    moorings: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  }> = [];
  let pendingGround = 0;
  let pendingSite = 0;
  const pendingCells: Array<{ x: number; y: number }> = [];

  for (const { cell, groundY, survey } of sites) {
    if (groundY === null) {
      pendingGround++;
      pendingCells.push({ x: cell.x, y: cell.y });
      continue;
    }
    if (survey.pending) {
      pendingSite++;
      pendingCells.push({ x: cell.x, y: cell.y });
    }

    const variation = structureVariation(cell.x, cell.y);
    placements.push({
      x: cell.x * CELL_WORLD_SIZE,
      z: cell.y * CELL_WORLD_SIZE,
      cellX: cell.x,
      cellY: cell.y,
      groundY,
      tier: cell.tier,
      kind: cell.kind,
      scale: variation.scale,
      yaw: variation.yaw,
      race: settlementRace(cell.x, cell.y),
      site: survey.kind,
    });

    if (survey.kind === 'coastal') {
      harbours.push({
        key: structureKey(cell.x, cell.y),
        tier: cell.tier,
        moorings: survey.moorings,
      });
    }
  }

  harbours.sort((a, b) => a.key - b.key);
  const claimed: Array<{ readonly x: number; readonly y: number }> = [];
  for (const harbour of harbours) {
    const free = harbour.moorings.filter((mooring) =>
      claimed.every((taken) => {
        const dx = mooring.x - taken.x;
        const dy = mooring.y - taken.y;
        return dx * dx + dy * dy >= SKIFF_MOORING_SPACING_CELLS_SQUARED;
      }),
    );
    const fleet = skiffsForSettlement(harbour.tier, free);
    for (const skiff of fleet) claimed.push({ x: skiff.x, y: skiff.z });
    skiffs.push(...fleet);
  }

  return { placements, skiffs, pendingGround, pendingSite, pendingCells };
}

function samePlacement(a: Site, b: Site): boolean {
  if (a.groundY !== b.groundY || a.survey?.kind !== b.survey?.kind) return false;
  if (a.survey === b.survey || a.survey === null || b.survey === null) return true;
  const next = b.survey.moorings;
  return a.survey.moorings.length === next.length &&
    a.survey.moorings.every(({ x, y }, i) => x === next[i].x && y === next[i].y);
}

export function createPlacementIndex(
  worldSize: () => number,
  drawnAt: GroundLookup,
  revisionAt: TerrainRevisionLookup,
) {
  const sites = new Map<number, Site>();
  const incoming = new Map<number, StructureCell>();
  const byChunk = new Map<number, Set<number>>();
  const surveys = createSiteSurveyCache(revisionAt);

  // Settlement messages can precede the first chunk publication. Index against the
  // dimensions of the terrain that actually supplied the dirty indices.
  let indexedSize = 0;
  let sampledSize = 0;
  let publishedSynced = true;

  function matchesSites(next: ReadonlyMap<number, StructureCell>): boolean {
    if (next.size !== sites.size) return false;
    for (const [key, cell] of next) {
      const current = sites.get(key);
      if (current === undefined || current.cell.tier !== cell.tier || current.cell.kind !== cell.kind) {
        return false;
      }
    }
    return true;
  }

  function track(key: number, { x, y }: StructureCell): void {
    for (const chunk of surveyChunks(indexedSize, x, y)) {
      let keys = byChunk.get(chunk);
      if (!keys) {
        keys = new Set();
        byChunk.set(chunk, keys);
      }
      keys.add(key);
    }
  }

  function put(cell: StructureCell): void {
    const key = structureKey(cell.x, cell.y);
    if (indexedSize && !sites.has(key)) track(key, cell);
    sites.set(key, resolveSite(cell, drawnAt, surveys));
  }

  function remove({ x, y }: { x: number; y: number }): void {
    const key = structureKey(x, y);
    if (!sites.delete(key)) return;
    surveys.forget(key);
    if (!indexedSize) return;
    for (const chunk of surveyChunks(indexedSize, x, y)) {
      const keys = byChunk.get(chunk);
      if (keys?.delete(key) && keys.size === 0) byChunk.delete(chunk);
    }
  }

  function affectedSites(dirty: ReadonlySet<number>): Iterable<number> | null {
    // An unscoped notification requires checking all sites.
    if (dirty.size === 0) return sites.keys();
    const size = worldSize();
    if (size !== indexedSize) {
      const resized = indexedSize !== 0;
      indexedSize = size;
      byChunk.clear();
      if (size) for (const [key, site] of sites) track(key, site.cell);
      if (resized) {
        surveys.clear();
        return sites.keys();
      }
    }
    if (!size) return sites.keys();
    const affected = new Set<number>();
    for (const chunk of dirty) {
      const keys = byChunk.get(chunk);
      if (keys) for (const key of keys) affected.add(key);
    }
    return affected.size ? affected : null;
  }

  return {
    invalidate(): void {
      publishedSynced = false;
    },

    confirmPublished(): void {
      publishedSynced = true;
    },

    reset(): PlacementResult {
      sites.clear();
      indexedSize = 0;
      sampledSize = 0;
      byChunk.clear();
      surveys.clear();
      return assemble(sites.values());
    },

    replace(cells: readonly StructureCell[]): PlacementResult | null {
      try {
        for (const cell of cells) incoming.set(structureKey(cell.x, cell.y), cell);
        const size = worldSize();
        const sizeMatches = sites.size === 0 || (sampledSize > 0 && size === sampledSize);
        if (publishedSynced && sizeMatches && matchesSites(incoming)) return null;

        if (sampledSize !== 0 && size !== sampledSize) surveys.clear();
        sites.clear();
        indexedSize = 0;
        sampledSize = size;
        byChunk.clear();
        // surveys stays warm across keepalives/updates; terrainRevisionAt invalidates stale sites.
        surveys.beginPass();
        for (const cell of incoming.values()) put(cell);
        surveys.endPass();
        return assemble(sites.values());
      } finally {
        incoming.clear();
      }
    },

    change(changes: {
      founded: readonly StructureCell[];
      upgraded: readonly StructureCell[];
      demolished: readonly { x: number; y: number }[];
    }): PlacementResult {
      const size = worldSize();
      if (sites.size === 0 && size > 0) sampledSize = size;
      for (const cell of changes.demolished) remove(cell);
      surveys.beginPass();
      for (const cell of changes.founded) put(cell);
      for (const cell of changes.upgraded) put(cell);
      surveys.endPass();
      return assemble(sites.values());
    },

    terrainChanged(dirty: ReadonlySet<number>): PlacementResult | null {
      if (sites.size === 0) return null;
      const size = worldSize();
      const affected = affectedSites(dirty);
      if (!affected) return null;

      let changed = false;
      if (size > 0) sampledSize = size;
      surveys.beginPass();
      for (const key of affected) {
        const previous = sites.get(key)!;
        const next = resolveSite(previous.cell, drawnAt, surveys);
        sites.set(key, next);
        if (!samePlacement(previous, next)) changed = true;
      }
      surveys.endPass();
      // Moorings compete across settlements, so keep the global key order when publishing.
      return changed ? assemble(sites.values()) : null;
    },
  };
}
