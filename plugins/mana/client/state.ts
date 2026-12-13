import { visualReplay } from '../../../client/src/plugins/kit/visualReplay.ts';
import { createSignal } from 'solid-js';
import {
  sculptProfileOf,
  type CellDiff,
} from '@terrace/shared';
import type { SculptIntent, SculptTool } from '@terrace/shared';
import {
  chunkOriginCell,
  chunkUnlockFee,
  closedStrokeChunks,
  sculptIntentCost,
  sculptManaCost,
  strokeChargeCost,
} from '../pricing.ts';
import { dryRunSculpt, type LocalHeights } from './quote.ts';
import { createHoverQuoteCache } from './hoverQuote.ts';
import { pointSculptIntent } from '../../../client/src/input/sculpt/intent.ts';
import { parseManaDeniedPayload, type ManaBalanceMessage, type ManaDeniedMessage, type ManaUnlockPolicy } from '../protocol.ts';
import {
  brushProfile,
  brushRadius,
  brushTool,
  carveDepthBands,
  effectiveSculptMode,
  hoverPick,
  sculptDirection,
  sculptAlt,
} from '../../../client/src/state/hudState.ts';

export interface ManaPool {
  readonly balance: number;
  readonly capacity: number;
  readonly manaPerBandCell: number;
  readonly regenPerSecond: number;
  readonly unlockPolicy?: ManaUnlockPolicy;
}

let displayBalanceAsOfMs = 0;
let displayBalanceAtDebit = 0;

const nowMs = (): number => visualReplay?.milliseconds ?? performance.now();

export function liveBalance(pool: ManaPool, at: number = nowMs()): number {
  const earned = ((at - displayBalanceAsOfMs) / 1000) * pool.regenPerSecond;
  const base = pool === manaPool() ? displayBalanceAtDebit : pool.balance;
  const grown = earned > 0 ? base + earned : base;
  return grown > pool.capacity ? pool.capacity : grown;
}

const [manaPool, setPoolSignal] = createSignal<ManaPool | null>(null);

const [quoteRevision, setQuoteRevision] = createSignal(0);
const hoverQuotes = createHoverQuoteCache(() => setQuoteRevision((revision) => revision + 1));

export function invalidateHoverQuotes(): void {
  hoverQuotes.invalidate();
}

function setManaPool(value: ManaPool | null | ((previous: ManaPool | null) => ManaPool | null)): ManaPool | null {
  const pool = typeof value === 'function' ? value(manaPool()) : value;
  displayBalanceAsOfMs = nowMs();
  displayBalanceAtDebit = pool?.balance ?? 0;
  return setPoolSignal(pool);
}

function debitLocally(pool: ManaPool, cost: number): void {
  displayBalanceAtDebit = Math.max(0, liveBalance(pool) - cost);
  displayBalanceAsOfMs = nowMs();
  setPoolSignal({ ...pool, balance: pool.balance - cost });
}

interface InFlightDebit {
  readonly seq: number | null;
  readonly cost: number;
  readonly debitedAtMs: number;
}

const IN_FLIGHT_DEBIT_TTL_MS = 1000;

let inFlight: InFlightDebit[] = [];

function settleInFlight(asOfSeq: number | undefined, at: number): number {
  inFlight = inFlight.filter(
    (debit) =>
      debit.seq !== null &&
      at - debit.debitedAtMs < IN_FLIGHT_DEBIT_TTL_MS &&
      (asOfSeq === undefined || debit.seq > asOfSeq),
  );
  let owed = 0;
  for (const debit of inFlight) owed += debit.cost;
  return owed;
}

export function applyBalancePush(msg: ManaBalanceMessage): void {
  const owed = settleInFlight(msg.asOfSeq, nowMs());
  setManaPool({
    balance: Math.max(0, msg.balance - owed),
    capacity: msg.capacity,
    manaPerBandCell: msg.manaPerBandCell,
    regenPerSecond: msg.regenPerSecond,
    unlockPolicy: msg.unlockPolicy ?? 'none',
  });
}

export function applyDenial(denied: ManaDeniedMessage): void {
  const owed = settleInFlight(denied.asOfSeq, nowMs());
  setManaPool((pool) =>
    pool === null ? null : { ...pool, balance: Math.max(0, denied.balance - owed) },
  );
}

/**
 * Server `mana:denied` handler shared by index.ts and tests (kept in state.ts so
 * tests can cover it without pulling in ManaGauge.tsx). Returns false for a
 * malformed payload, recording nothing.
 */
export function handleManaDenied(payload: unknown): boolean {
  const denied = parseManaDeniedPayload(payload);
  if (denied === null) return false;
  applyDenial(denied);
  recordDenial(denied.cost);
  return true;
}

export function clearInFlightDebits(): void {
  inFlight = [];
}

const [deniedCount, setDeniedCount] = createSignal(0);

const [lastDeniedCost, setLastDeniedCost] = createSignal<number | null>(null);

export { manaPool, setManaPool, deniedCount, lastDeniedCost };

export function resetManaSession(): void {
  clearInFlightDebits();
  setManaPool(null);
  hoverQuotes.dispose();
  setDeniedCount(0);
  setLastDeniedCost(null);
}

/**
 * Brush-refused pulse: every denial, local gate or server `mana:denied`, bumps
 * deniedCount and records the cost the hint shows.
 */
export function recordDenial(cost?: number): void {
  if (cost !== undefined) setLastDeniedCost(cost);
  setDeniedCount((n) => n + 1);
}

export interface LocalTerritory extends LocalHeights {
  revealedAt(x: number, y: number): boolean;
}

/**
 * What the client knows of its own reveal mask. The gate is handed one per
 * intent; the HUD quote has no intent, so the plugin parks it here at attach.
 */
let localTerritory: LocalTerritory | null = null;

export function setLocalTerritory(territory: LocalTerritory | null): void {
  localTerritory = territory;
  hoverQuotes.dispose();
}

function openedChunksAt(pool: ManaPool, territory: LocalTerritory | null, intent: SculptIntent, diff?: readonly CellDiff[]): number {
  if (pool.unlockPolicy !== 'reveal' || territory === null) return 0;
  const worldSize = territory.worldSize();
  if (worldSize <= 0) return 0;
  return closedStrokeChunks(worldSize, intent, (cx, cy) => {
    const origin = chunkOriginCell(cx, cy);
    return territory.revealedAt(origin.x, origin.y);
  }, diff).length;
}

function admissionCost(pool: ManaPool, territory: LocalTerritory | null, intent: SculptIntent): number {
  return sculptIntentCost(pool.manaPerBandCell, intent, openedChunksAt(pool, territory, intent));
}

function admits(pool: ManaPool, required: number): boolean {
  return pool.balance >= required;
}

function nominalAimIntent(tool: SculptTool): SculptIntent | null {
  const aim = hoverPick();
  return aim === null ? null : {
    type: 'sculpt' as const, x: aim.x, y: aim.y, radius: brushRadius(),
    dir: sculptDirection(effectiveSculptMode()), tool, profile: sculptProfileOf(tool, brushProfile()),
  };
}

/**
 * A quote is measured when the client could run the stroke itself; otherwise it
 * is the nominal worst case the server admits against, and says so.
 */
export interface BrushQuote {
  readonly cost: number;
  readonly estimated: boolean;
  readonly unlockCost: number;
  readonly required: number;
  readonly affordable: boolean;
}

/** The tools a hover alone fully describes; a carve and a drag need a grasp. */
const SELF_DESCRIBING_TOOLS: readonly SculptTool[] = ['stamp', 'smooth', 'nudge'];

function aimedIntent(tool: SculptTool): SculptIntent | null {
  const aim = hoverPick();
  if (aim?.sculptTarget == null || !SELF_DESCRIBING_TOOLS.includes(tool)) return null;
  return pointSculptIntent(aim.sculptTarget, tool, sculptDirection(effectiveSculptMode()), sculptAlt());
}

export function currentBrushQuote(): BrushQuote {
  quoteRevision();
  const pool = manaPool();
  if (pool === null) return { cost: 0, estimated: false, unlockCost: 0, required: 0, affordable: true };

  const tool = brushTool();
  const intent = aimedIntent(tool);
  const measured = intent === null || localTerritory === null
    ? null
    : hoverQuotes.read(localTerritory, intent);
  const unlockIntent = intent ?? nominalAimIntent(tool);
  const unlock = unlockIntent === null ? 0
    : chunkUnlockFee(openedChunksAt(pool, localTerritory, unlockIntent, measured?.diff));
  if (intent !== null && measured !== null) {
    const required = admissionCost(pool, localTerritory, intent);
    return {
      cost: strokeChargeCost(measured.units, pool.manaPerBandCell, intent) + unlock,
      estimated: false,
      unlockCost: unlock,
      required,
      affordable: admits(pool, required),
    };
  }

  const nominal = sculptManaCost(
    pool.manaPerBandCell,
    brushRadius(),
    sculptProfileOf(tool, brushProfile()),
    tool,
    carveDepthBands(),
  );
  const required = intent === null ? nominal + unlock : admissionCost(pool, localTerritory, intent);
  return { cost: nominal + unlock, estimated: true, unlockCost: unlock, required, affordable: admits(pool, required) };
}

export function currentBrushCost(): number {
  return currentBrushQuote().cost;
}

export function currentBalance(): number | null {
  const pool = manaPool();
  return pool === null ? null : liveBalance(pool);
}

/** What the server will charge for a stroke, run on local ground; null where that ground is unknown. */
function measuredCharge(pool: ManaPool, territory: LocalTerritory, intent: SculptIntent): number | null {
  const measured = dryRunSculpt(territory, intent);
  if (measured === null) return null;
  return strokeChargeCost(measured.units, pool.manaPerBandCell, intent) +
    chunkUnlockFee(openedChunksAt(pool, territory, intent, measured.diff));
}

export function gateLocalSculpt(intent: SculptIntent, territory: LocalTerritory): boolean {
  const pool = manaPool();
  if (pool === null) return true;

  const required = admissionCost(pool, territory, intent);

  if (!admits(pool, required)) {
    recordDenial(required);
    return false;
  }
  // Admit on the nominal, as the server does; debit what it will charge.
  const charge = measuredCharge(pool, territory, intent) ?? required;
  debitLocally(pool, charge);
  inFlight.push({ seq: intent.seq ?? null, cost: charge, debitedAtMs: nowMs() });
  return true;
}
