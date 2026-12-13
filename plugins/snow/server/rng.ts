import { createPluginRandomSource } from '../../../server/src/plugins/kit/random.ts';

const source = createPluginRandomSource('snow');

export const snowRandom = source.random;

export const setSnowRandomSource = source.setSource;
