const VITE_ASSET_URLS = new URL('./scripts/viteAssetUrls.mjs', import.meta.url).href;

export default {
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
    experimental: {
      viteModuleRunner: false,
    },
    isolate: false,
    // Tests run in plain Node, which cannot load Vite's `?url` imports on its own.
    execArgv: ['--import', VITE_ASSET_URLS],
  },
};
