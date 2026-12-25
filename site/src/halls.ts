import { ACTIVE_TERRAIN_GRADIENT as terrain, type GradientStop } from '../../client/src/terrain/terrainGradient.ts';

interface HallEntry {
  readonly id: string;
  readonly name: string;
  readonly line: string;
  /** CSS colour of the hall's walls. */
  readonly wall: string;
}

export const VOID = '#030309';

function wallOf(stops: readonly GradientStop[], name: string, share: number): string {
  const stop = stops.find((candidate) => candidate.name === name);
  if (stop === undefined) throw new Error(`No terrain colour named "${name}"`);
  return `color-mix(in oklab, #${stop.hex.toString(16).padStart(6, '0')} ${share}%, ${VOID})`;
}

/** Top to bottom, as in the world. Walls take the game's own terrain colours, dimmed. */
export const HALLS = [
  { id: 'above', name: 'Above', line: 'You shape the land. Everything below responds.', wall: '#0a0a20' },
  { id: 'sky', name: 'Sky', line: 'Weather crosses the world. So do stranger things.', wall: '#101436' },
  { id: 'summit', name: 'Summit', line: 'High ground is cold, unstable and occupied.', wall: wallOf(terrain.land, 'rock', 30) },
  { id: 'meadow', name: 'Meadow', line: 'Level ground is where life settles.', wall: wallOf(terrain.land, 'deep-grass', 42) },
  { id: 'shore', name: 'Shore', line: 'Rivers reach the sea. Villages launch fleets.', wall: wallOf(terrain.land, 'dry-earth', 34) },
  { id: 'deep', name: 'Deep', line: 'The sea floor is terraced too, and inhabited.', wall: wallOf(terrain.seaColumn, 'twilight', 80) },
  { id: 'bedrock', name: 'Bedrock', line: 'What it all stands on: your machine, your files, your rules.', wall: wallOf(terrain.obsidian, 'obsidian', 85) },
] as const satisfies readonly HallEntry[];

export type Hall = (typeof HALLS)[number];
export type HallId = Hall['id'];
