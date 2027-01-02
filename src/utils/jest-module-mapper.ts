import { dirname, normalize, relative } from '@angular-devkit/core';
import { Tree } from '@angular-devkit/schematics';
import { parse, stringify } from 'comment-json';
import { inPlaceSortByKeys } from './object-sorting.js';

/**
 * Creates a unified moduleNameMapper configuration for Jest.
 * Uses the correct format from package.json: ^packageKey(|/.*)$ pattern
 * @param packageKey The package key (e.g., '@app/hello')
 * @param packageRoot The package root path (e.g., '<rootDir>/libs/hello/src')
 * @returns Record containing moduleNameMapper entries
 */
export function createModuleNameMapper(
  packageKey: string,
  packageRoot: string,
): Record<string, string> {
  const moduleNameMapper: Record<string, string> = {};

  // Use the correct format from package.json: ^packageKey(|/.*)$
  // This handles both exact match (@app/hello) and sub-paths (@app/hello/submodule)
  const packageKeyRegex = '^' + packageKey + '(|/.*)$';
  moduleNameMapper[packageKeyRegex] = packageRoot + '/$1';

  return moduleNameMapper;
}

/**
 * Lets the end-to-end tests that Jest runs with `configPath` import a library.
 * Jest resolves `<rootDir>` to the folder of that file, so the mapping depends
 * on where the file is: `test` in a standard project, `apps/<app>/test` in a
 * monorepo.
 * @param host The tree with the workspace at its root
 * @param configPath Path of the `jest-e2e.json` file, ignored when it's missing
 * @param packageKey The package key (e.g., '@app/hello')
 * @param sourceRoot The source folder of the library (e.g., 'libs/hello/src')
 */
export function addLibraryToJestE2eConfig(
  host: Tree,
  configPath: string,
  packageKey: string,
  sourceRoot: string,
): void {
  const source = host.read(configPath);
  if (!source) {
    return;
  }
  const jestOptions = parse(source.toString('utf-8')) as Record<string, any>;
  if (!jestOptions.moduleNameMapper) {
    jestOptions.moduleNameMapper = {};
  }
  const pathToSources = relative(
    dirname(normalize(`/${configPath}`)),
    normalize(`/${sourceRoot}`),
  );
  const newMapper = createModuleNameMapper(
    packageKey,
    `<rootDir>/${pathToSources}`,
  );
  for (const [key, target] of Object.entries(newMapper)) {
    const current = jestOptions.moduleNameMapper[key];
    // Keep a mapping written by hand, such as one to a mock.
    if (
      !current ||
      (typeof current === 'string' &&
        current.endsWith(`/${normalize(sourceRoot)}/$1`))
    ) {
      jestOptions.moduleNameMapper[key] = target;
    }
  }
  inPlaceSortByKeys(jestOptions.moduleNameMapper as Record<string, any>);
  host.overwrite(configPath, stringify(jestOptions, null, 2));
}
