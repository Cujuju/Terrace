import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync, type Plugin } from 'vite';

interface SyntaxNode {
  readonly type: string;
  readonly [field: string]: unknown;
}

const isNode = (value: unknown): value is SyntaxNode =>
  typeof value === 'object' && value !== null && typeof (value as SyntaxNode).type === 'string';

function* nodesIn(value: unknown): Generator<SyntaxNode> {
  if (Array.isArray(value)) {
    for (const item of value) yield* nodesIn(item);
  } else if (isNode(value)) {
    yield value;
    for (const field of Object.values(value)) yield* nodesIn(field);
  }
}

const nameOf = (value: unknown): unknown => (isNode(value) ? (value.name ?? value.value) : undefined);

interface ExhibitFile {
  readonly exportsExhibit: boolean;
  readonly plugins: readonly string[];
}

function readExhibit(path: string): ExhibitFile {
  const { program, errors } = parseSync(path, readFileSync(path, 'utf8'));
  if (errors.length > 0) throw new Error(`${path}: ${errors[0].message}`);
  const nodes = [...nodesIn(program)];
  return {
    exportsExhibit: nodes.some(
      (node) =>
        node.type === 'ExportNamedDeclaration' &&
        [...nodesIn(node.declaration)].some((inner) => inner.type === 'VariableDeclarator' && nameOf(inner.id) === 'exhibit'),
    ),
    plugins: nodes
      .filter((node) => node.type === 'Property' && nameOf(node.key) === 'plugins')
      .flatMap((node) => (isNode(node.value) ? (node.value.elements as unknown[] | undefined) : undefined) ?? [])
      .map((element) => String(nameOf(element))),
  };
}

/** Fails the build when a game plugin has no exhibit, or an exhibit names a plugin that is gone. */
export function pluginCoverage(pluginsDir: string, exhibitsDir: string): Plugin {
  return {
    name: 'terrace-plugin-coverage',
    buildStart() {
      const installed = readdirSync(pluginsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
      const files = readdirSync(exhibitsDir).map((name) => ({ name, ...readExhibit(join(exhibitsDir, name)) }));
      const shown = new Set(files.flatMap((file) => file.plugins));
      const problems = [
        ['No exhibit lists', installed.filter((name) => !shown.has(name))],
        ['Exhibits list plugins that do not exist', [...shown].filter((name) => !installed.includes(name))],
        ['Files without an "exhibit" export', files.filter((file) => !file.exportsExhibit).map((file) => file.name)],
      ] as const;
      const found = problems.filter(([, names]) => names.length > 0);
      if (found.length > 0) {
        this.error(`${found.map(([what, names]) => `${what}: ${names.join(', ')}.`).join(' ')} See site/README.md.`);
      }
    },
  };
}
