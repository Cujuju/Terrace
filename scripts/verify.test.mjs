// Selection contract for the local verify plan. Runs with `node --test scripts/verify.test.mjs`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import terraceChecks, { select } from '../verify.config.mjs';

const VALUE = 'server/src/value.ts';
const VALUE_TEST = 'server/test/value.test.ts';
const manifest = (name, extra = {}) => JSON.stringify({ name: `@terrace/${name}`, scripts: { test: 'vitest run' }, ...extra });

function fixture(t, extra = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'terrace-verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    'client/package.json': manifest('client'),
    'server/package.json': manifest('server'),
    'shared/package.json': manifest('shared', { exports: { '.': './src/index.ts' } }),
    'plugins/a/package.json': manifest('plugin-a'),
    'plugins/n/package.json': manifest('plugin-n', { scripts: { test: 'node --test test/*.test.ts' } }),
    'shared/src/index.ts': "export * from './math.ts';",
    'shared/src/math.ts': '',
    [VALUE]: '',
    [VALUE_TEST]: "import { value } from '../src/value.ts';",
    ...Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`client/test/unrelated${index}.test.ts`, ''])),
    ...extra,
  };
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  execFileSync('git', ['init', '--quiet', root]);
  return root;
}

test('follows every kind of load from a changed file to its tests', (t) => {
  const loads = {
    reexport: "import { value } from '../src/barrel.ts';",
    lazy: "await import('../src/value.ts');",
    required: "const { value } = createRequire(import.meta.url)('../src/value');",
    mocked: "vi.mock('../src/value.ts', () => ({}));",
    worker: "import '../src/pool.ts';",
    multiline: "import {\n  type Kind,\n  value,\n} from '../src/value.ts';",
    template: 'await import(`../src/${name}.ts`);',
  };
  const root = fixture(t, {
    'server/src/barrel.ts': "export * from './value.ts';",
    'server/src/pool.ts': "new Worker(new URL('./job.ts', import.meta.url));",
    'server/src/job.ts': "import './value.ts';",
    'plugins/a/server/index.ts': "import '../../../server/src/value.ts';",
    'plugins/a/test/a.test.ts': "import '../server/index.ts';",
    ...Object.fromEntries(Object.entries(loads).map(([name, source]) => [`server/test/${name}.test.ts`, source])),
  });
  const { reason, tests } = select(root, [VALUE]);
  assert.equal(reason, null);
  assert.deepEqual(tests, ['plugins/a/test/a.test.ts', ...Object.keys(loads).map((name) => `server/test/${name}.test.ts`), VALUE_TEST].sort());
});

test('follows workspace package names to their source', (t) => {
  const root = fixture(t, { 'plugins/a/test/a.test.ts': "import { add } from '@terrace/shared';" });
  assert.deepEqual(select(root, ['shared/src/math.ts']).tests, ['plugins/a/test/a.test.ts']);
});

test('ignores type-only imports, which typecheck covers', (t) => {
  const root = fixture(t, { 'server/test/typed.test.ts': "import type { Value } from '../src/value.ts';" });
  assert.deepEqual(select(root, [VALUE]).tests, [VALUE_TEST]);
});

test('always runs tests that can read a computed path, including through helpers', (t) => {
  const root = fixture(t, {
    'server/test/scan.test.ts': "import { readdirSync } from 'node:fs';",
    'server/test/spawned.test.ts': "import { spawnSync } from 'node:child_process';",
    'server/test/computed.test.ts': 'await import(pathToFileURL(entry).href);',
    'server/src/discovery.ts': "import { readdir } from 'node:fs/promises';",
    'server/test/helped.test.ts': "import '../src/discovery.ts';",
    'server/test/writes.test.ts': "import { mkdirSync, rmSync } from 'node:fs';",
  });
  assert.deepEqual(select(root, ['docs/a.md']).reason, 'removed docs/a.md');
  assert.deepEqual(select(root, [VALUE]).tests,
    ['computed', 'helped', 'scan', 'spawned', 'value'].map((name) => `server/test/${name}.test.ts`));
});

test('falls back to the full suite when a change cannot be traced', (t) => {
  const untraced = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'vitest.base.config.ts', 'server/vitest.config.ts',
    'oxlint.config.mts', '.comment-budget.json',
    'scripts/viteAssetUrls.mjs', 'client/src/model.glb', 'shared/test/fixtures/arch.golden.json', 'plugins/a/spawn-bands.json'];
  const root = fixture(t, { ...Object.fromEntries(untraced.map((file) => [file, ''])), 'docs/a.md': '' });
  for (const file of [...untraced, 'server/package.json', 'server/src/deleted.ts']) {
    assert.ok(select(root, [VALUE, file]).reason?.includes(file), file);
  }
  assert.equal(select(root, []).reason, 'no changes');
  assert.equal(select(root, [VALUE], true).reason, '--full');
  assert.equal(select(root, ['docs/a.md']).reason, null);
});

test('runs the full suite once most test files are affected', (t) => {
  const consumers = Array.from({ length: 30 }, (_, index) => [`server/test/c${index}.test.ts`, "import '../src/value.ts';"]);
  assert.match(select(fixture(t, Object.fromEntries(consumers)), [VALUE]).reason, /31 of 51/);
});

test('builds the site when the site or a plugin folder it scans changes', (t) => {
  const root = fixture(t, {
    'site/package.json': manifest('site'), 'site/vite.config.ts': "resolve(here, '../plugins');", 'plugins/a/server/index.ts': '',
  });
  const builds = (file) => terraceChecks({ root, changed: [file], full: false }).steps.some(({ name }) => name === 'site build');
  assert.ok(builds('plugins/a/server/index.ts'));
  assert.ok(!builds(VALUE));
});

test('a narrowed plan runs exactly the selected files, and a full plan runs the test script', (t) => {
  const root = fixture(t, { 'plugins/n/test/n.test.ts': "import '../../../server/src/value.ts';" });
  const steps = (full) => terraceChecks({ root, changed: [VALUE], full }).steps.filter(({ name }) => /^test\b/.test(name));
  const [node, vitest] = steps(false);
  assert.deepEqual([node.cwd, node.command], ['plugins/n', 'pnpm run test']);
  assert.equal(vitest.cwd, 'server');
  assert.deepEqual(vitest.command.slice(2), ['run', '--isolate', '--maxWorkers=1',
    '--fsModuleCachePath=node_modules/.vitest-cache', './test/value.test.ts']);
  assert.deepEqual(steps(true).map(({ command }) => command), ['pnpm test']);
});
