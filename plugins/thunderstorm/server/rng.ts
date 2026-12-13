import { createPluginRandomSource } from '../../../server/src/plugins/kit/random.ts';

const source = createPluginRandomSource('thunderstorm');

export const thunderstormRandom = source.random;

export const setThunderstormRandomSource = source.setSource;
