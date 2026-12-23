import blastUrl0 from './assets/eruption-blast-0.ogg?url';
import blastUrl1 from './assets/eruption-blast-1.ogg?url';
import eruptionLoopUrl from './assets/eruption-loop.ogg?url';
import lavaLoopUrl from './assets/lava-loop.ogg?url';
import { CELL_WORLD_SIZE } from '@terrace/shared';
import { createLoopEmitter } from '../../../client/src/plugins/kit/loopEmitter.ts';
import { createSfxBank } from '../../../client/src/plugins/kit/sfxBank.ts';
import { groundPlace } from '../../../client/src/plugins/kit/soundPlaces.ts';
import type { ClientPluginCtx } from '../../../client/src/plugins/types.ts';
import {
  VOLCANOES_ALL_MESSAGE,
  VOLCANOES_CHANGES_MESSAGE,
  heatFromAge,
  lavaKey,
  parseAllPayload,
  parseChangesPayload,
  type LavaCellState,
  type VentState,
} from '../protocol.ts';

const ERUPTION_CARRY = 60;
const BLAST_CARRY = 110;
const LAVA_CARRY = 14;

/** Lava creeps: a few looks a second place its sound as well as every frame would. */
const LAVA_LOOK_SECONDS = 0.25;

interface HotCell {
  readonly x: number;
  readonly y: number;
  readonly bornSeconds: number;
}

export function attachVolcanoSound(
  ctx: ClientPluginCtx,
  vents: ReadonlyMap<number, VentState>,
): void {
  const eruptions = createLoopEmitter(ctx, eruptionLoopUrl, { carry: ERUPTION_CARRY });
  const lava = createLoopEmitter(ctx, lavaLoopUrl, { carry: LAVA_CARRY });
  const blast = createSfxBank(ctx, { urls: [blastUrl0, blastUrl1], carry: BLAST_CARRY });

  const erupting = new Set<number>();
  const hot = new Map<number, HotCell>();
  let elapsedSeconds = 0;
  let sinceLavaLook = 0;

  function pour(cells: readonly LavaCellState[]): void {
    for (const { x, y, ageSeconds } of cells) {
      hot.set(lavaKey(x, y), { x, y, bornSeconds: elapsedSeconds - ageSeconds });
    }
  }

  function noteVents(list: readonly VentState[], heardStart: boolean): void {
    const before = new Set(erupting);
    erupting.clear();
    for (const vent of list) {
      if (!vent.erupting) continue;
      erupting.add(vent.id);
      if (!heardStart || before.has(vent.id)) continue;
      const at = groundPlace(ctx, vent.x, vent.y);
      if (at !== null) blast.play(at);
    }
  }

  ctx.onMessage(VOLCANOES_ALL_MESSAGE, (payload) => {
    const all = parseAllPayload(payload);
    if (all === null) return;
    noteVents(all.vents, false);
    hot.clear();
    pour(all.lava);
  });

  ctx.onMessage(VOLCANOES_CHANGES_MESSAGE, (payload) => {
    const changes = parseChangesPayload(payload);
    if (changes === null) return;
    noteVents(changes.vents, true);
    for (const cell of changes.forgotten) hot.delete(lavaKey(cell.x, cell.y));
    pour(changes.molten);
  });

  ctx.onWorldReset(() => {
    erupting.clear();
    hot.clear();
  });

  ctx.onFrame((dt) => {
    elapsedSeconds += dt;

    eruptions.begin();
    for (const vent of vents.values()) {
      if (!vent.erupting) continue;
      const at = groundPlace(ctx, vent.x, vent.y);
      if (at !== null) eruptions.add(vent.id, at.x, at.y, at.z, 1);
    }
    eruptions.end();

    sinceLavaLook += dt;
    if (sinceLavaLook < LAVA_LOOK_SECONDS) return;
    sinceLavaLook = 0;
    lava.begin();
    for (const [key, cell] of hot) {
      const heat = heatFromAge(elapsedSeconds - cell.bornSeconds);
      if (heat <= 0) {
        hot.delete(key);
        continue;
      }
      const y = ctx.drawnGroundYAt(cell.x, cell.y);
      if (y !== null) lava.add(key, cell.x * CELL_WORLD_SIZE, y, cell.y * CELL_WORLD_SIZE, heat);
    }
    lava.end();
  });
}
