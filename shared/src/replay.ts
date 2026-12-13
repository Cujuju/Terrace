export const REPLAY_FORMAT = 'terrace-replay-v1';

export interface ReplayInput {
  tick: number;
  type: string;
  payload: unknown;
}

export interface ReplayMessage {
  type: string;
  payload: unknown;
}

export interface ReplayStep {
  messages: ReplayMessage[];
  outcomes: string[];
  streams: Record<string, number>;
}

export interface Replay {
  format: typeof REPLAY_FORMAT;
  scene: 'fresh' | 'frostwick';
  seed: number;
  tickHz: number;
  inputs: ReplayInput[];
  initial: string;
  steps: ReplayStep[];
  final: string;
}
