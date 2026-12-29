import { join, normalize, virtualFs } from '@angular-devkit/core';
import { NodeJsSyncHost } from '@angular-devkit/core/node';
import { HostTree, Rule, Tree } from '@angular-devkit/schematics';
import { existsSync } from 'fs';
import { dirname, join as joinPath } from 'path';
import { DEFAULT_PATH_NAME } from '../lib/defaults.js';
import { NEST_CLI_CONFIG_FILES } from './nest-cli-config.util.js';

/**
 * Checks if the project uses ESM by looking for "type": "module" in package.json.
 *
 * The tree is rooted at the cwd, so it holds no package.json when a schematic
 * runs from a subdirectory of the project. The closest one above the cwd is
 * read from the disk then, which is also how Node.js finds the module type.
 *
 * @param host - The file tree representing the project.
 * @returns True if the project uses ESM, otherwise false.
 */
export function isEsmProject(host: Tree): boolean {
  const packageJson = (
    host.exists('package.json') ? host : findProjectAboveCwd()?.tree
  )?.read('package.json');
  if (!packageJson) {
    return false;
  }
  try {
    return JSON.parse(packageJson.toString()).type === 'module';
  } catch {
    return false;
  }
}

/**
 * Finds the project a schematic runs in when the cwd is a subdirectory of it:
 * the closest directory above the cwd that holds a package.json.
 *
 * @returns The directory and a tree of it, or undefined if there is none.
 */
export function findProjectAboveCwd():
  { directory: string; tree: Tree } | undefined {
  let directory = process.cwd();
  while (directory !== dirname(directory)) {
    directory = dirname(directory);
    if (existsSync(joinPath(directory, 'package.json'))) {
      const host = new virtualFs.ScopedHost(
        new NodeJsSyncHost(),
        normalize(directory),
      );
      return { directory, tree: new HostTree(host) };
    }
  }
  return undefined;
}

/**
 * Checks if the current directory is the root directory.
 *
 * @param host - The file tree representing the project.
 * @param extraFiles - Additional files to check for in the root directory.
 * @returns True if the current directory is the root directory, otherwise false.
 */
export function isInRootDirectory(
  host: Tree,
  extraFiles: string[] = [],
): boolean {
  const files = NEST_CLI_CONFIG_FILES.concat(extraFiles || []);
  return files.map((file) => host.exists(file)).some((isPresent) => isPresent);
}

/**
 * Merges the source root with the provided options.
 * @param options - The options to merge with the source root.
 * @returns A rule to merge the source root with the provided options.
 */
export function mergeSourceRoot<
  T extends { sourceRoot?: string; path?: string } = any,
>(options: T): Rule {
  return (host: Tree) => {
    const isInRoot = isInRootDirectory(host, ['tsconfig.json', 'package.json']);
    if (!isInRoot) {
      return host;
    }
    const defaultSourceRoot =
      options.sourceRoot !== undefined ? options.sourceRoot : DEFAULT_PATH_NAME;

    options.path =
      options.path !== undefined
        ? join(normalize(defaultSourceRoot), options.path)
        : normalize(defaultSourceRoot);
    return host;
  };
}
