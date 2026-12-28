import { join, normalize } from '@angular-devkit/core';
import { Rule, Tree } from '@angular-devkit/schematics';
import { readFileSync } from 'fs';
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
  const packageJson =
    host.read('package.json') ?? readClosestPackageJson(dirname(process.cwd()));
  if (!packageJson) {
    return false;
  }
  try {
    return JSON.parse(packageJson.toString()).type === 'module';
  } catch {
    return false;
  }
}

function readClosestPackageJson(directory: string): Buffer | undefined {
  try {
    return readFileSync(joinPath(directory, 'package.json'));
  } catch {
    const parent = dirname(directory);
    return parent === directory ? undefined : readClosestPackageJson(parent);
  }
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
