import { Rule, Tree } from '@angular-devkit/schematics';
import {
  addPackageJsonDependency,
  getPackageJsonDependency,
} from '../../../utils/dependencies.utils.js';
import {
  collectSourceFiles,
  getSourceRoots,
  parseMajor,
  UpgradeReport,
} from '../upgrade.utils.js';

// Peer ranges of `@nestjs/platform-fastify` v12
const MULTIPART_V10 = '^10.1.0';
const STATIC_V10 = '^10.1.10';

/**
 * `@nestjs/platform-fastify` v12 only accepts v10 of its optional plugins, so
 * npm does not install it next to the v8 and v9 releases that v11 projects
 * use. v10 of each plugin changes one API, which is reported per file.
 */
export function migrateFastify(report: UpgradeReport): Rule {
  return (tree: Tree) => {
    if (!getPackageJsonDependency(tree, '@nestjs/platform-fastify')) {
      return tree;
    }
    const isNewMultipart = raisePlugin(
      tree,
      report,
      '@fastify/multipart',
      MULTIPART_V10,
    );
    const isNewStatic = raisePlugin(
      tree,
      report,
      '@fastify/static',
      STATIC_V10,
    );
    if (!isNewMultipart && !isNewStatic) {
      return tree;
    }

    for (const path of collectSourceFiles(tree, getSourceRoots(tree))) {
      const content = tree.read(path)!.toString('utf-8');
      if (isNewMultipart && /\.saveRequestFiles\s*\(/.test(content)) {
        report.action(
          `${path}: "saveRequestFiles()" of @fastify/multipart v10 resolves to "{ files, values }" instead of an array of files. Read the files from "files".`,
        );
      }
      if (isNewStatic && /(?<![.\w])setHeaders\b/.test(content)) {
        report.action(
          `${path}: "setHeaders" of @fastify/static v10 receives the Fastify reply instead of the raw response. Replace "res.setHeader(name, value)" with "reply.header(name, value)".`,
        );
      }
    }
    return tree;
  };
}

/**
 * Raises a plugin that is older than the given range, including v10 releases
 * that are pinned (`10.1.3`). Returns `true` when it moves to a new major.
 */
function raisePlugin(
  tree: Tree,
  report: UpgradeReport,
  name: string,
  range: string,
): boolean {
  const plugin = getPackageJsonDependency(tree, name);
  const major = parseMajor(plugin?.version);
  if (!plugin || major === null || !isOlder(plugin.version, range)) {
    return false;
  }
  addPackageJsonDependency(tree, {
    ...plugin,
    version: range,
    overwrite: true,
  });
  report.change(
    `Updated "${name}" from "${plugin.version}" to "${range}" (required by @nestjs/platform-fastify v12)`,
  );
  return major < 10;
}

function isOlder(range: string, required: string): boolean {
  const numbers = (value: string) => (value.match(/\d+/g) ?? []).map(Number);
  const current = numbers(range);
  const minimum = numbers(required);
  const index = minimum.findIndex((part, i) => part !== (current[i] ?? 0));
  return index !== -1 && (current[index] ?? 0) < minimum[index];
}
