import { createRandomSource, type RandomSource } from '@terrace/shared';

type StreamFactory = (name: string) => () => number;

let replayStream: StreamFactory | undefined;

// The offline runner owns a fresh process and installs its streams before plugin discovery.
export function installReplayStreams(factory: StreamFactory): void {
  replayStream = factory;
}

export function pluginRandom(name: string): () => number {
  return replayStream?.(name) ?? (() => Math.random());
}

export function createPluginRandomSource(name: string): RandomSource {
  const source = createRandomSource();
  if (replayStream) source.setSource(replayStream(name));
  return source;
}
