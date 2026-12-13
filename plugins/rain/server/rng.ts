import { createPluginRandomSource } from '../../../server/src/plugins/kit/random.ts';

const source = createPluginRandomSource('rain');

export const rainRandom = source.random;

export const setRainRandomSource = source.setSource;
