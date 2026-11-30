import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { UNVERSIONED, appVersion, resolveAppVersion } from '../src/app-version.ts';

let fixtureDir: string;
let historyRepo: string;
let emptyRepo: string;

function importHistory(cwd: string, input: string): void {
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'fast-import', '--quiet'], {
    cwd, input,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
    },
  });
}

const branchRef = (branch: string): string => `refs/heads/${branch}`;

function commit(branch: string, subject: string, ...parents: string[]): string {
  return [
    `commit ${branchRef(branch)}`,
    'committer t <t@t> 0 +0000',
    'data <<END_SUBJECT', subject, 'END_SUBJECT',
    ...parents.map((parent, index) => `${index === 0 ? 'from' : 'merge'} ${branchRef(parent)}`),
    '',
  ].join('\n');
}

function selectHistory(branch: string): string {
  writeFileSync(join(historyRepo, '.git', 'HEAD'), `ref: ${branchRef(branch)}\n`);
  return historyRepo;
}

beforeAll(() => {
  fixtureDir = mkdtempSync(join(tmpdir(), 'terrace-version-'));
  historyRepo = join(fixtureDir, 'history');
  emptyRepo = join(fixtureDir, 'empty');
  // Bootstrap Git's empty repository layout without spawning a process for each fixture.
  for (const repo of [historyRepo, emptyRepo]) {
    const gitDir = join(repo, '.git');
    mkdirSync(join(gitDir, 'objects'), { recursive: true });
    mkdirSync(join(gitDir, 'refs'));
    writeFileSync(join(gitDir, 'HEAD'), `ref: ${branchRef('main')}\n`);
  }
  importHistory(historyRepo, [
    commit('before-feature', 'fix: a'),
    commit('patch', 'docs: b', 'before-feature'),
    commit('feature', 'feat: b', 'before-feature'),
    commit('after-feature', 'style(ui): c', 'feature'),
    commit('scoped-breaking', 'feat(ui): a'),
    commit('scoped-breaking', 'feat!: b'),
    commit('scoped-breaking', 'feature: not conventional'),
    commit('merge-base', 'feat: base'),
    commit('side', 'fix: side', 'merge-base'),
    commit('before-merge', 'fix: main', 'merge-base'),
    commit('after-merge', "Merge branch 'side'", 'before-merge', 'side'),
    commit('resolve', 'feat: a'),
    'done\n',
  ].join('\n'));
});
afterAll(() => {
  if (fixtureDir !== undefined) rmSync(fixtureDir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllEnvs());

describe('appVersion', () => {
  it('bumps patch for non-feature commits', () => {
    expect(appVersion(selectHistory('patch'))).toBe('0.0.2');
  });

  it('bumps minor for a feature and resets patch', () => {
    expect(appVersion(selectHistory('feature'))).toBe('0.1.0');
  });

  it('bumps patch after a feature', () => {
    expect(appVersion(selectHistory('after-feature'))).toBe('0.1.1');
  });

  it('counts scoped and breaking features', () => {
    expect(appVersion(selectHistory('scoped-breaking'))).toBe('0.2.1');
  });

  it('counts only the current branch patch before a merge', () => {
    expect(appVersion(selectHistory('before-merge'))).toBe('0.1.1');
  });

  it('counts the merged patch and ignores the merge commit', () => {
    expect(appVersion(selectHistory('after-merge'))).toBe('0.1.2');
  });

  it('refuses a checkout without commits', () => {
    expect(() => appVersion(emptyRepo)).toThrow(/git history/);
  });
});

describe('resolveAppVersion', () => {
  it('derives from git when TERRACE_VERSION is unset or blank', () => {
    vi.stubEnv('TERRACE_VERSION', ' ');
    expect(resolveAppVersion(selectHistory('resolve'))).toBe('0.1.0');
  });

  it('prefers TERRACE_VERSION', () => {
    vi.stubEnv('TERRACE_VERSION', ' 0.9.9 ');
    expect(resolveAppVersion(selectHistory('resolve'))).toBe('0.9.9');
  });

  it('is unversioned without a repository or override', () => {
    vi.stubEnv('TERRACE_VERSION', '');
    expect(resolveAppVersion(fixtureDir)).toBe(UNVERSIONED);
  });

  it('refuses an empty repository without an override', () => {
    vi.stubEnv('TERRACE_VERSION', '');
    expect(() => resolveAppVersion(emptyRepo)).toThrow(/git history/);
  });
});
