import { join, normalize, Path, strings } from '@angular-devkit/core';
import {
  apply,
  branchAndMerge,
  chain,
  FileEntry,
  filter,
  mergeWith,
  move,
  noop,
  Rule,
  SchematicContext,
  SchematicsException,
  Source,
  template,
  Tree,
  url,
} from '@angular-devkit/schematics';
import { existsSync, readFileSync } from 'fs';
import { parse, stringify } from 'comment-json';
import { formatFiles } from '../../utils/format-files.rule.js';
import { addRspackDependencies } from '../../utils/rspack-dependencies.rule.js';
import {
  addLibraryToJestE2eConfig,
  findNestCliConfigPath,
  inPlaceSortByKeys,
  normalizeToKebabOrSnakeCase,
  readJsonFile,
  readProjects,
  warnAboutLegacyNestCliConfig,
} from '../../utils/index.js';
import {
  DEFAULT_APPS_PATH,
  DEFAULT_APP_NAME,
  DEFAULT_DIR_ENTRY_APP,
  DEFAULT_LANGUAGE,
  DEFAULT_LIB_PATH,
  DEFAULT_PATH_NAME,
  PROJECT_TYPE,
  TEST_ENV,
} from '../defaults.js';
import type { SubAppOptions } from './sub-app.schema.js';
import { isEsmProject } from '../../utils/source-root.helpers.js';

/** The builder `nest g app` writes when it converts a workspace to a monorepo. */
const DEFAULT_BUILDER = 'rspack';

/** What the CLI itself assumes when `nest-cli.json` names no builder. */
const CLI_DEFAULT_BUILDER = 'tsc';

/** Covers what the project tsconfigs leave out: spec files and libraries. */
const SPEC_TSCONFIG = 'tsconfig.spec.json';

type UpdateJsonFn<T> = (obj: T) => T | void;
interface TsConfigPartialType {
  compilerOptions?: Record<string, any>;
  files?: string[];
  include?: string[];
  exclude?: string[];
  references?: Array<{ path: string }>;
}

export function main(options: SubAppOptions): Rule {
  const appName = getAppNameFromPackageJson();
  options = transform(options);
  return chain([
    warnAboutLegacyNestCliConfig,
    updateTsConfig(options.path!, appName, options.sourceRoot),
    updatePackageJson(options, appName),
    (tree, context) =>
      isMonorepo(tree)
        ? noop()(tree, context)
        : chain([
            branchAndMerge(mergeWith(generateWorkspace(options, appName))),
            moveDefaultAppToApps(options.path!, appName, options.sourceRoot),
            addLibrariesToJestEndToEnd(options.path!, appName),
          ])(tree, context),
    addAppsToCliOptions(options.path!, options.name, appName),
    addRspackDependencies(options),
    addTsConfigReference(options.path!, options.name),
    addSpecTsConfig(options.path!),
    applyStartProdScript(options, appName),
    (tree) => {
      (options as any).isEsm = isEsmProject(tree);
      (options as any).testRunner = detectTestRunner(tree);
      return tree;
    },
    branchAndMerge(mergeWith(generate(options))),
    addLibrariesToJestEndToEnd(options.path!, options.name),
    options.format === true ? formatFiles() : noop(),
  ]);
}

type TestRunner = 'jest' | 'vitest' | 'none';

const JEST_CONFIG = /^jest\.config\.(ts|js|mjs|cjs|json)$/;
const VITEST_CONFIG = /^vitest\.config(\.e2e)?\.(ts|js|mts|mjs|cts|cjs)$/;

/**
 * The runner the workspace tests with, read from the root package.json and
 * config files. A project created with the CommonJS template uses Jest, one
 * created with the ESM template uses Vitest, and one created with `--minimal`
 * has none. Jest wins when both are named. Without a readable package.json
 * there is nothing to go by, so the app gets the Jest setup it always had.
 */
function detectTestRunner(host: Tree): TestRunner | undefined {
  const buffer = host.read('package.json');
  if (!buffer) {
    return undefined;
  }
  let packageJson: Record<string, any>;
  try {
    packageJson = JSON.parse(stripBom(buffer.toString()));
  } catch {
    return undefined;
  }
  const dependencies = {
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
  };
  const scripts = Object.values(packageJson.scripts ?? {}).filter(
    (script): script is string => typeof script === 'string',
  );
  const rootFiles = host.getDir('/').subfiles;
  const uses = (runner: string, config: RegExp) =>
    runner in dependencies ||
    scripts.some((script) => new RegExp(`\\b${runner}\\b`).test(script)) ||
    rootFiles.some((file) => config.test(file));
  if (packageJson.jest !== undefined || uses('jest', JEST_CONFIG)) {
    return 'jest';
  }
  return uses('vitest', VITEST_CONFIG) ? 'vitest' : 'none';
}

function getAppNameFromPackageJson(): string {
  try {
    if (!existsSync('./package.json')) {
      return DEFAULT_DIR_ENTRY_APP;
    }
    const packageJson = JSON.parse(
      stripBom(readFileSync('./package.json', 'utf-8')),
    );
    if (!packageJson.name) {
      return DEFAULT_DIR_ENTRY_APP;
    }
    let name = packageJson.name as string;
    name = name.replace(/[^\w.]+/g, '-').replace(/-+/g, '-');
    return name[0] === '-' ? name.substr(1) : name;
  } catch {
    return DEFAULT_DIR_ENTRY_APP;
  }
}

function stripBom(value: string): string {
  if (value.charCodeAt(0) === 0xfeff) {
    return value.slice(1);
  }
  return value;
}

function transform(options: SubAppOptions): SubAppOptions {
  const target: SubAppOptions = Object.assign({}, options);
  const defaultSourceRoot =
    options.rootDir !== undefined ? options.rootDir : DEFAULT_APPS_PATH;

  if (!target.name) {
    target.name = DEFAULT_APP_NAME;
  }
  target.language = target.language ? target.language : DEFAULT_LANGUAGE;
  target.name = normalizeToKebabOrSnakeCase(target.name);
  target.path =
    target.path !== undefined
      ? join(normalize(defaultSourceRoot), target.path)
      : normalize(defaultSourceRoot);

  return target;
}

function isMonorepo(host: Tree) {
  const filename = findNestCliConfigPath(host);
  if (!filename) {
    return false;
  }
  const source = host.read(filename);
  if (!source) {
    return false;
  }
  const sourceText = source.toString('utf-8');
  const optionsObj = parse(sourceText) as Record<string, any>;
  return !!optionsObj.monorepo;
}

type DefaultAppRootConfig = { monorepo?: unknown; root?: unknown };

/**
 * The folder of a monorepo's default app, which the CLI config names. It can
 * differ from the name in package.json once either of them is renamed.
 */
function readDefaultAppRoot(host: Tree): Path | undefined {
  const path = findNestCliConfigPath(host);
  const config = path ? readJsonFile<DefaultAppRootConfig>(host, path) : null;
  if (!config?.monorepo || typeof config.root !== 'string') {
    return undefined;
  }
  return normalize(config.root);
}

function updateJsonFile<T>(
  host: Tree,
  path: string,
  callback: UpdateJsonFn<T>,
): Tree {
  const source = host.read(path);
  if (source) {
    const sourceText = source.toString('utf-8');
    const json = parse(sourceText);
    callback(json as unknown as T);
    host.overwrite(path, stringify(json, null, 2));
  }
  return host;
}

function updateTsConfig(
  projectRoot: string,
  appName: string,
  sourceRoot = DEFAULT_PATH_NAME,
) {
  return (host: Tree) => {
    if (!host.exists('tsconfig.json')) {
      return host;
    }
    return updateJsonFile(
      host,
      'tsconfig.json',
      (tsconfig: TsConfigPartialType) => {
        if (!tsconfig.compilerOptions) {
          tsconfig.compilerOptions = {};
        }
        // Remove deprecated baseUrl. `paths` is kept: entries are relative to
        // the tsconfig location once baseUrl is gone, and dropping them would
        // wipe the aliases written by the library schematic.
        delete tsconfig.compilerOptions.baseUrl;
        // A minimal application roots the build at its source folder, which
        // moves into the apps folder. The project tsconfigs set their own
        // rootDir, but the spec tsconfig would inherit this one and then
        // cover files outside it.
        const rootDir = tsconfig.compilerOptions.rootDir;
        if (
          typeof rootDir === 'string' &&
          normalize(rootDir) === normalize(sourceRoot)
        ) {
          tsconfig.compilerOptions.rootDir = '.';
        }

        // Convert to solution-style tsconfig
        if (!tsconfig.files) {
          tsconfig.files = [];
        }
        delete tsconfig.include;
        delete tsconfig.exclude;

        if (!tsconfig.references) {
          tsconfig.references = [];
        }

        // Add reference for the workspace (original) app
        const workspaceAppRoot =
          readDefaultAppRoot(host) ?? join(projectRoot as Path, appName);
        const workspaceAppTsConfigPath = join(
          workspaceAppRoot,
          'tsconfig.app.json',
        );
        const hasWorkspaceRef = tsconfig.references.some(
          (ref) => ref.path === `./${workspaceAppTsConfigPath}`,
        );
        if (
          !hasWorkspaceRef &&
          (!isMonorepo(host) || host.exists(workspaceAppTsConfigPath))
        ) {
          tsconfig.references.push({
            path: `./${workspaceAppTsConfigPath}`,
          });
        }
      },
    );
  };
}

function addTsConfigReference(projectRoot: string, projectName: string): Rule {
  return (host: Tree) => {
    if (!host.exists('tsconfig.json')) {
      return host;
    }
    return updateJsonFile(
      host,
      'tsconfig.json',
      (tsconfig: TsConfigPartialType) => {
        if (!tsconfig.references) {
          tsconfig.references = [];
        }
        const refPath = `./${join(projectRoot as Path, projectName, 'tsconfig.app.json')}`;
        const hasRef = tsconfig.references.some((ref) => ref.path === refPath);
        if (!hasRef) {
          tsconfig.references.push({ path: refPath });
        }
      },
    );
  };
}

/**
 * The solution-style `tsconfig.json` covers no file itself, and the project
 * tsconfigs exclude spec files. Tools that look up the tsconfig of each file,
 * like Vitest through Vite, find none for spec files and libraries, so they
 * compile them without the decorator options and the `paths` aliases.
 *
 * It emits nothing, so a root `tsc -b` keeps spec files out of `dist`. Its
 * reference stays last, because those tools take the first project that has
 * the file, and a project's own tsconfig has to win over this catch-all.
 */
function addSpecTsConfig(projectRoot: string): Rule {
  return (host: Tree) => {
    if (!host.exists('tsconfig.json')) {
      return host;
    }
    if (!host.exists(SPEC_TSCONFIG)) {
      host.create(
        SPEC_TSCONFIG,
        stringify(
          {
            extends: './tsconfig.json',
            compilerOptions: { noEmit: true },
            include: [`${projectRoot}/**/*`, `${DEFAULT_LIB_PATH}/**/*`],
          },
          null,
          2,
        ),
      );
    }
    return updateJsonFile(
      host,
      'tsconfig.json',
      (tsconfig: TsConfigPartialType) => {
        if (!tsconfig.references) {
          tsconfig.references = [];
        }
        const refPath = `./${SPEC_TSCONFIG}`;
        const index = tsconfig.references.findIndex(
          (ref) => ref.path === refPath,
        );
        if (index !== -1) {
          tsconfig.references.splice(index, 1);
        }
        tsconfig.references.push({ path: refPath });
      },
    );
  };
}

function updatePackageJson(options: SubAppOptions, defaultAppName: string) {
  return (host: Tree) => {
    if (!host.exists('package.json')) {
      return host;
    }
    return updateJsonFile(
      host,
      'package.json',
      (packageJson: Record<string, Record<string, any>>) => {
        updateNpmScripts(packageJson.scripts, options, defaultAppName);
        updateJestOptions(packageJson.jest, options);
      },
    );
  };
}

type BuilderConfig = { compilerOptions?: { builder?: unknown } };

/**
 * Reads the builder in use. `builder` is either a name or a `{ type }` object,
 * and the CLI falls back to `tsc` when it is absent - which only happens in a
 * workspace that was already a monorepo, since the conversion writes one.
 */
function readBuilder(host: Tree): string {
  const path = findNestCliConfigPath(host);
  const config = path ? readJsonFile<BuilderConfig>(host, path) : null;
  const builder = config?.compilerOptions?.builder;
  const name =
    typeof builder === 'string'
      ? builder
      : (builder as { type?: unknown } | undefined)?.type;
  return typeof name === 'string' && name ? name : CLI_DEFAULT_BUILDER;
}

/**
 * Builders that emit one bundle per project rather than mirroring the source
 * tree into `outDir`. Everything else - `tsc`, and `swc`, whose
 * `stripLeadingPaths` is off whenever `rootDir` sits above the source root -
 * writes the nested `dist/<root>/<root>/src/main.js` entry.
 */
function isBundler(builder: string): boolean {
  return builder === 'rspack' || builder === 'webpack';
}

function updateNpmScripts(
  scripts: Record<string, any>,
  options: SubAppOptions,
  defaultAppName: string,
) {
  if (!scripts) {
    return;
  }
  // The generated script names the root folders, which are moved or gone now.
  if (typeof scripts.lint === 'string') {
    const defaultSourceRoot =
      options.rootDir !== undefined ? options.rootDir : DEFAULT_APPS_PATH;
    scripts.lint = scripts.lint.replace(
      /(?<=^|\s)src\/( test\/)?( libs\/)?$/,
      `${defaultSourceRoot}/ ${DEFAULT_LIB_PATH}/`,
    );
  }
  const defaultFormatScriptName = 'format';
  const defaultTestScriptName = 'test:e2e';
  if (!scripts[defaultTestScriptName] && !scripts[defaultFormatScriptName]) {
    return;
  }
  const jestCommand =
    'node --experimental-vm-modules ./node_modules/jest/bin/jest.js';
  const testScript = scripts[defaultTestScriptName];
  const appConfig = (name: string) =>
    `"./${join(options.path as Path, name, 'test', 'jest-e2e.json')}"`;
  // Without spec files the new app has no e2e config for Jest to run.
  const newAppConfigs = options.spec === false ? [] : [appConfig(options.name)];
  if (testScript === `${jestCommand} --config ./test/jest-e2e.json`) {
    scripts[defaultTestScriptName] = [
      `${jestCommand} --projects`,
      appConfig(defaultAppName),
      ...newAppConfigs,
    ].join(' ');
  } else if (
    typeof testScript === 'string' &&
    testScript.startsWith(`${jestCommand} --projects `)
  ) {
    const config = appConfig(options.name);
    if (options.spec !== false && !testScript.includes(config)) {
      scripts[defaultTestScriptName] = `${testScript} ${config}`;
    }
  } else if (testScript && testScript.indexOf(options.path as string) < 0) {
    const defaultTestDir = 'test';
    const newTestDir = join(
      options.path as Path,
      defaultAppName,
      defaultTestDir,
    );
    // Only the root `test` directory moves, so rewrite `./test` and `test/...`
    // where they start a path, not `src/test/`, `vitest` or `npm test`. The
    // ESM script needs nothing: its root config globs every app's e2e specs.
    scripts[defaultTestScriptName] = (
      scripts[defaultTestScriptName] as string
    ).replace(
      /(^|[\s"'=])(?:(\.\/)test(?![\w.-])|test(?=\/))/g,
      `$1$2${newTestDir}`,
    );
  }
  if (
    scripts[defaultFormatScriptName] &&
    scripts[defaultFormatScriptName].indexOf(DEFAULT_PATH_NAME) >= 0
  ) {
    const defaultSourceRoot =
      options.rootDir !== undefined ? options.rootDir : DEFAULT_APPS_PATH;
    scripts[defaultFormatScriptName] =
      `prettier --write "${defaultSourceRoot}/**/*.ts" "${DEFAULT_LIB_PATH}/**/*.ts"`;
  }
}

/**
 * Writes `start:prod` for the builder the workspace ends up using. This has to
 * run after the CLI options are final: `nest g app` forces `rspack` when it
 * converts a single app into a monorepo, so reading the builder earlier would
 * write a script that does not match the final config.
 */
function applyStartProdScript(
  options: SubAppOptions,
  defaultAppName: string,
): Rule {
  return (host: Tree) => {
    if (!host.exists('package.json')) {
      return host;
    }
    const builder = readBuilder(host);
    return updateJsonFile(
      host,
      'package.json',
      (packageJson: Record<string, Record<string, any>>) => {
        const scripts = packageJson.scripts;
        const startScript = scripts?.['start:prod'];
        if (
          typeof startScript !== 'string' ||
          !/^node dist\/(.+\/)?main$/.test(startScript)
        ) {
          return;
        }
        const defaultSourceRoot =
          options.rootDir !== undefined ? options.rootDir : DEFAULT_APPS_PATH;
        // A bundler ignores `rootDir` and writes `dist/<root>/main.js`, which
        // is also where `nest start` falls back to looking. A per-file
        // compiler mirrors the source tree under `rootDir` (the workspace
        // root) into the project's `outDir`, so the project path appears
        // twice: dist/apps/<app>/apps/<app>/src/main.
        const projectRoot =
          readDefaultAppRoot(host) ??
          join(defaultSourceRoot as Path, defaultAppName);
        const entry = isBundler(builder)
          ? join('dist' as Path, projectRoot, 'main')
          : join('dist' as Path, projectRoot, projectRoot, 'src/main');
        // Leave the script alone if the folder would need shell quoting.
        if (/^[\w./-]+$/.test(entry)) {
          scripts['start:prod'] = `node ${entry}`;
        }
      },
    );
  };
}

function updateJestOptions(
  jestOptions: Record<string, any>,
  options: SubAppOptions,
) {
  if (!jestOptions) {
    return;
  }
  if (jestOptions.rootDir === DEFAULT_PATH_NAME) {
    jestOptions.rootDir = '.';
    jestOptions.coverageDirectory = './coverage';
  }
  const defaultSourceRoot =
    options.rootDir !== undefined ? options.rootDir : DEFAULT_APPS_PATH;
  const jestSourceRoot = `<rootDir>/${defaultSourceRoot}/`;
  if (!jestOptions.roots) {
    jestOptions.roots = [jestSourceRoot];
  } else if (jestOptions.roots.indexOf(jestSourceRoot) < 0) {
    jestOptions.roots.push(jestSourceRoot);

    const originalSourceRoot = `<rootDir>/src/`;
    const originalSourceRootIndex = jestOptions.roots.indexOf(
      originalSourceRoot,
    ) as number;
    if (originalSourceRootIndex >= 0) {
      (jestOptions.roots as string[]).splice(originalSourceRootIndex, 1);
    }
  }
}

function moveDefaultAppToApps(
  projectRoot: string,
  appName: string,
  sourceRoot = DEFAULT_PATH_NAME,
): Rule {
  return (host: Tree) => {
    if (process.env.NODE_ENV === TEST_ENV) {
      return host;
    }
    const appDestination = join(projectRoot as Path, appName);

    moveDirectoryTo(sourceRoot, appDestination, host);

    moveDirectoryTo('test', appDestination, host);
    return host;
  };
}

/**
 * Maps the libraries the workspace already has in the Jest e2e config of an
 * app. Jest doesn't read the `paths` that `nest g library` adds to
 * tsconfig.json, and the mapping it adds to the e2e config of a standard
 * project is relative to the `test` folder, which moves with the app.
 */
function addLibrariesToJestEndToEnd(
  projectRoot: string,
  appName: string,
): Rule {
  return (host: Tree) => {
    const configPath = join(
      projectRoot as Path,
      appName,
      'test',
      'jest-e2e.json',
    );
    const tsconfig = readJsonFile<TsConfigPartialType>(host, 'tsconfig.json');
    const aliases = Object.entries<string[]>(
      tsconfig?.compilerOptions?.paths ?? {},
    );
    for (const { type, sourceRoot } of readProjects(host)) {
      if (type !== PROJECT_TYPE.LIBRARY || !sourceRoot) {
        continue;
      }
      const sources = join(normalize(sourceRoot), '*');
      const alias = aliases.find(
        ([key, targets]) =>
          key.endsWith('/*') &&
          targets.some((target) => normalize(target) === sources),
      );
      if (alias) {
        const packageKey = alias[0].slice(0, -'/*'.length);
        addLibraryToJestE2eConfig(host, configPath, packageKey, sourceRoot);
      }
    }
    return host;
  };
}

function moveDirectoryTo(
  srcDir: string,
  destination: string,
  tree: Tree,
): void {
  let srcDirExists = false;
  tree
    .getDir(srcDir)
    .visit((filePath: Path, file: Readonly<FileEntry> | null | undefined) => {
      if (!file) return;
      srcDirExists = true;
      const newFilePath = join(destination as Path, filePath);
      tree.create(newFilePath, file.content);
    });
  if (srcDirExists) {
    tree.delete(srcDir);
  }
}

function addAppsToCliOptions(
  projectRoot: string,
  projectName: string,
  appName: string,
): Rule {
  const rootPath = join(projectRoot as Path, projectName);
  const project = {
    type: PROJECT_TYPE.APPLICATION,
    root: rootPath,
    entryFile: 'main',
    sourceRoot: join(rootPath, DEFAULT_PATH_NAME),
    compilerOptions: {
      tsConfigPath: join(rootPath, 'tsconfig.app.json'),
    },
  };
  return (host: Tree) => {
    let configPath = findNestCliConfigPath(host);
    if (!configPath) {
      configPath = 'nest-cli.json';
      host.create(configPath, '{}');
    }
    return updateJsonFile(
      host,
      configPath,
      (optionsFile: Record<string, any>) => {
        updateMainAppOptions(optionsFile, projectRoot, appName);
        if (!optionsFile.projects) {
          optionsFile.projects = {} as any;
        }
        if (optionsFile.projects[projectName]) {
          throw new SchematicsException(
            `Project "${projectName}" exists in this workspace already.`,
          );
        }
        optionsFile.projects[projectName] = project;

        inPlaceSortByKeys(optionsFile.projects as Record<string, any>);
      },
    );
  };
}

function updateMainAppOptions(
  optionsFile: Record<string, any>,
  projectRoot: string,
  appName: string,
) {
  if (optionsFile.monorepo) {
    return;
  }
  const rootFilePath = join(projectRoot as Path, appName);
  const tsConfigPath = join(rootFilePath, 'tsconfig.app.json');

  optionsFile.monorepo = true;
  optionsFile.root = rootFilePath;
  optionsFile.sourceRoot = join(
    projectRoot as Path,
    appName,
    (optionsFile.sourceRoot as string) || DEFAULT_PATH_NAME,
  );
  if (!optionsFile.compilerOptions) {
    optionsFile.compilerOptions = {};
  }
  optionsFile.compilerOptions.builder = DEFAULT_BUILDER;
  optionsFile.compilerOptions.tsConfigPath = tsConfigPath;

  if (!optionsFile.projects) {
    optionsFile.projects = {} as any;
  }
  optionsFile.projects[appName] = {
    type: PROJECT_TYPE.APPLICATION,
    root: rootFilePath,
    entryFile: optionsFile.entryFile || 'main',
    sourceRoot: join(rootFilePath, DEFAULT_PATH_NAME),
    compilerOptions: {
      tsConfigPath,
    },
  };
}

function generateWorkspace(options: SubAppOptions, appName: string): Source {
  const path = join(options.path as Path, appName);
  return apply(url(join('./workspace' as Path, options.language!)), [
    template({
      ...strings,
      ...options,
      name: appName,
    }),
    move(path),
  ]);
}

function generate(options: SubAppOptions): Source {
  return (context: SchematicContext) => {
    const path = join(options.path as Path, options.name);
    const testRunner: TestRunner | undefined = (options as any).testRunner;
    // The CLI asks for no spec files where `@nestjs/testing` isn't installed,
    // as in a project created with `nest new --minimal`. Called without it,
    // the app gets them only if the workspace has a runner to run them.
    const spec = options.spec ?? testRunner !== 'none';
    // Only Jest reads the e2e config: in a Vitest workspace the root e2e
    // config already finds every app's e2e specs.
    const jestE2eConfig =
      spec && (testRunner === undefined || testRunner === 'jest');
    return apply(url(join('./files' as Path, options.language!)), [
      spec
        ? noop()
        : filter((filePath) => !isTestFile(filePath, options.language!)),
      jestE2eConfig
        ? noop()
        : filter((filePath) => !filePath.endsWith('/test/jest-e2e.json')),
      template({
        ...strings,
        ...options,
      }),
      move(path),
    ])(context);
  };
}

/** The app's spec files and its e2e folder, with the runner config in it. */
function isTestFile(path: string, languageExtension: string): boolean {
  return (
    path.endsWith(`__specFileSuffix__.${languageExtension}`) ||
    path.startsWith('/test/')
  );
}
