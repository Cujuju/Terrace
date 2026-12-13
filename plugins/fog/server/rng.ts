import { createPluginRandomSource } from '../../../server/src/plugins/kit/random.ts';

const source = createPluginRandomSource('fog');

export const fogRandom = source.random;

export const setFogRandomSource = source.setSource;
