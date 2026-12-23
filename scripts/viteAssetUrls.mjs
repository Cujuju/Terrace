import { registerHooks } from 'node:module';

/** Vite turns `file?url` into a module exporting the file's address; plain Node needs telling. */
const ASSET_URL_QUERY = '?url';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(ASSET_URL_QUERY)) return nextLoad(url, context);
    return {
      format: 'module',
      source: `export default ${JSON.stringify(url)};`,
      shortCircuit: true,
    };
  },
});
