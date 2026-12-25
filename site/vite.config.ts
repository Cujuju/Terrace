import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { pluginCoverage } from './build/pluginCoverage.ts';
import { sizedImages } from './build/sizedImages.ts';

const here = import.meta.dirname;

export default defineConfig({
  // Relative URLs, so the build works from any path on any static host.
  base: './',
  assetsInclude: ['**/*.bands'],
  plugins: [solid(), sizedImages(), pluginCoverage(resolve(here, '../plugins'), resolve(here, 'src/exhibits'))],
});
