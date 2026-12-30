// Local verification plan: the checks a change can affect, or every check when that cannot be known.
// Run with `node ~/.claude/skills/cujuju/portfolio/verify.mjs`.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { importGraph, isModule, isTest, repositoryFiles } from './scripts/lib/affectedTests.mjs';

const PACKAGE = /^(?:client|server|shared|site|plugins\/[^/]+)(?=\/)/;
const SITE = /^site\//;
// Tool configuration and runner hooks, whose effect no import graph limits.
const SUITE_WIDE = /(?:^|\/)(?:vite|vitest|oxlint)(?:\.\w+)?\.config\.[cm]?[jt]s$|^scripts\/viteAssetUrls\.mjs$/;
// Tests can see these only by scanning the repository, and tests that do so always run.
const NO_TEST_INPUT = /\.md$|^(?:docs|bench|tools|site|\.github|\.githooks|\.agents|\.census|\.boat-ref|scratch-[^/]+)\/|^(?:LICENSE|\.gitignore|\.gitattributes|\.mcp\.json|t3\.json)$/;
const MANIFEST = /(?:^|\/)package\.json$/;
const SELECTION = ['verify.config.mjs', 'scripts/lib/affectedTests.mjs', 'scripts/verify.test.mjs'];
// Per package, because concurrent Vitest runs collide on the default workspace-wide cache (#550).
const VITEST_CACHE = 'node_modules/.vitest-cache';
const COMMENT_CHECKER = 'node_modules/eslint-plugin-comment-budget/dist/bin/check-file.js';

// Bounded so a small selection can share the machine; the full suite takes it whole.
const MAX_AFFECTED_WORKERS = 4;
// Isolating each file costs more than it saves once most of the suite is selected.
const MAX_AFFECTED_SHARE = 0.5;

/** Chooses test files, with the reason when only the full suite is safe. */
export function select(root, changed, full = false) {
  const files = repositoryFiles(root);
  const { reaching, computed } = importGraph(root, files);
  const reached = reaching(changed);
  const packageTests = (paths) => [...paths].filter((file) => isTest(file) && PACKAGE.test(file) && existsSync(path.join(root, file)));

  const tests = [...new Set([...packageTests(reached), ...packageTests(reaching(computed))])].sort();
  const suite = packageTests(files).length;

  function fullReason() {
    if (full) return '--full';
    if (!changed.length) return 'no changes';
    for (const file of changed) {
      if (!existsSync(path.join(root, file))) return `removed ${file}`;
      if (SUITE_WIDE.test(file) || MANIFEST.test(file)) return `suite-wide ${file}`;
      if (!NO_TEST_INPUT.test(file) && !isModule(file)) return `untraceable ${file}`;
    }
    if (tests.length > suite * MAX_AFFECTED_SHARE) return `${tests.length} of ${suite} test files affected`;
    return null;
  }

  return {
    reason: fullReason(),
    tests,
    site: [...changed, ...reached].some((file) => SITE.test(file)),
  };
}

function testSteps(root, tests) {
  return [...Map.groupBy(tests, (file) => PACKAGE.exec(file)[0])].map(([cwd, files]) => {
    const step = { name: `test ${cwd} (${files.length})`, cwd };
    const { scripts } = JSON.parse(readFileSync(path.join(root, cwd, 'package.json'), 'utf8'));
    if (!scripts.test.startsWith('vitest run')) return { ...step, command: 'pnpm run test' };
    const workers = Math.min(files.length, MAX_AFFECTED_WORKERS);
    // Files share workers by default, and which ones share changes with the selection (#682).
    return { ...step, command: [process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '--isolate',
      `--maxWorkers=${workers}`, `--fsModuleCachePath=${VITEST_CACHE}`,
      ...files.map((file) => `./${file.slice(cwd.length + 1)}`)] };
  });
}

export default function terraceChecks({ root, changed, full }) {
  const { reason, tests, site } = select(root, changed, full);
  const commented = changed.filter((file) => /\.tsx?$/.test(file) && existsSync(path.join(root, file)));
  const steps = [
    { name: 'lint', command: 'pnpm lint' },
    { name: 'typecheck', command: 'pnpm typecheck' },
    ...commented.map((file) => ({ name: `comment budget ${file}`, command: [process.execPath, COMMENT_CHECKER, file], resources: 'light' })),
    ...(reason || site ? [{ name: 'site build', command: 'pnpm --filter @terrace/site build' }] : []),
    ...(reason || changed.some((file) => SELECTION.includes(file))
      ? [{ name: 'selection tests', command: [process.execPath, '--test', '--test-concurrency=1', 'scripts/verify.test.mjs'] }] : []),
    ...(reason ? [{ name: 'test', command: 'pnpm test' }] : testSteps(root, tests)),
  ];
  return { steps, summary: reason ? `full suite: ${reason}` : `${tests.length} affected test files` };
}
