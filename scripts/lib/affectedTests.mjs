// Which files can reach which others, read from path literals. Extra edges run extra tests; a missing edge would skip one.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MODULE = /\.[cm]?[jt]sx?$/;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TYPE_ONLY = /\b(?:import|export)\s+type\s+(?:\{[^}]*\}|\*\s+as\s+\w+|\*|\w+)\s+from\s*(['"])[^'"\n]*\1/g;
const RELATIVE_LITERAL = /(['"`])(\.\.?\/[^'"`\n]*)\1/g;
const PACKAGE_LITERAL = /(['"`])(@terrace\/[^'"`\n]+)\1/g;
// Modules whose loads a literal may not show: file system access, child processes, and computed imports or requires.
const COMPUTED_LOAD = /(['"`])(?:node:)?(?:fs(?:\/promises)?|child_process)\1|\bcreateRequire\b|\b(?:import|require)\(\s*(?!\s|['"]|`[^`$]*`)/;
// Named imports that only create or remove files cannot make a test depend on repository content.
const WRITE_ONLY_FS = /\bimport\s*\{(?:\s*(?:mkdirSync|mkdtempSync|rmSync|createWriteStream|type \w+)\s*,?)+\s*\}\s*from\s*(['"])node:fs\1/g;
const IMPLIED_SUFFIXES = ['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx'];

export const isModule = (file) => MODULE.test(file);
export const isTest = (file) => TEST.test(file);

export function repositoryFiles(root) {
  return execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter((file) => file && existsSync(path.join(root, file)));
}

/** Maps `@terrace/shared` style specifiers to source files through each package's `exports`. */
function packageEntries(root, files) {
  const entries = new Map();
  for (const file of files) {
    if (path.posix.basename(file) !== 'package.json') continue;
    const { name, exports = {} } = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    if (!name?.startsWith('@terrace/')) continue;
    for (const [subpath, target] of Object.entries(exports)) {
      entries.set(path.posix.join(name, subpath), path.posix.join(path.posix.dirname(file), target));
    }
  }
  return entries;
}

export function importGraph(root, files) {
  const known = new Set(files);
  const packages = packageEntries(root, files);
  const consumers = new Map();
  const scanners = new Map();
  const computed = [];
  const add = (map, key, consumer) => map.set(key, (map.get(key) ?? new Set()).add(consumer));

  function link(consumer, literal) {
    const request = literal.replace(/[?#].*$/, '');
    const pattern = request.search(/[*{$]/);
    const literalPart = pattern < 0 ? request : request.slice(0, request.lastIndexOf('/', pattern) + 1);
    // A bare '../' is a base for joining, so the file that reads the joined path is the one that counts.
    if (/^[./]*$/.test(literalPart)) return;
    const target = path.posix.join(path.posix.dirname(consumer), literalPart).replace(/\/$/, '');
    const exact = pattern < 0 && [target, target.replace(/\.([cm]?)js(x?)$/, '.$1ts$2'),
      ...IMPLIED_SUFFIXES.map((suffix) => target + suffix)].find((file) => known.has(file));
    if (exact) add(consumers, exact, consumer);
    else add(scanners, target, consumer);
  }

  for (const file of files.filter(isModule)) {
    const source = readFileSync(path.join(root, file), 'utf8').replace(TYPE_ONLY, '');
    for (const [, , literal] of source.matchAll(RELATIVE_LITERAL)) link(file, literal);
    for (const [, , name] of source.matchAll(PACKAGE_LITERAL)) {
      if (packages.has(name)) add(consumers, packages.get(name), file);
    }
    if (COMPUTED_LOAD.test(source.replace(WRITE_ONLY_FS, ''))) computed.push(file);
  }

  /** Every file that can load one of `sources`, including the sources. */
  function reaching(sources) {
    const reached = new Set(sources);
    for (const file of reached) {
      for (const consumer of consumers.get(file) ?? []) reached.add(consumer);
      for (let folder = path.posix.dirname(file); folder !== '.'; folder = path.posix.dirname(folder)) {
        for (const consumer of scanners.get(folder) ?? []) reached.add(consumer);
      }
    }
    return reached;
  }

  return { reaching, computed };
}
