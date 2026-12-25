import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const PLUGINS_FIELD = /plugins:\s*\[([^\]]*)\]/g;
const QUOTED_NAME = /'([^']+)'/g;

function namesShown(exhibitsDir: string): Set<string> {
  const shown = new Set<string>();
  for (const file of readdirSync(exhibitsDir)) {
    const source = readFileSync(join(exhibitsDir, file), 'utf8');
    for (const [, list] of source.matchAll(PLUGINS_FIELD)) {
      for (const [, name] of list!.matchAll(QUOTED_NAME)) shown.add(name!);
    }
  }
  return shown;
}

/** Fails the build when a game plugin has no exhibit, or an exhibit names a plugin that is gone. */
export function pluginCoverage(pluginsDir: string, exhibitsDir: string): Plugin {
  return {
    name: 'terrace-plugin-coverage',
    buildStart() {
      const installed = readdirSync(pluginsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
      const shown = namesShown(exhibitsDir);
      const missing = installed.filter((name) => !shown.has(name));
      const stale = [...shown].filter((name) => !installed.includes(name));
      const problems = [
        missing.length > 0 ? `No exhibit lists: ${missing.join(', ')}.` : '',
        stale.length > 0 ? `Exhibits list plugins that do not exist: ${stale.join(', ')}.` : '',
      ].filter(Boolean);
      if (problems.length > 0) this.error(`${problems.join(' ')} See site/README.md.`);
    },
  };
}
