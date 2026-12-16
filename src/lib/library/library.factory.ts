import { join, normalize, Path, strings } from '@angular-devkit/core';
import {
  apply,
  branchAndMerge,
  chain,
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
import { parse, stringify } from 'comment-json';
import { formatFiles } from '../../utils/format-files.rule.js';
import { JSONFile } from '../../utils/json-file.util.js';
import {
  addRspackDependencies,
  usesRspackBuilder,
} from '../../utils/rspack-dependencies.rule.js';
import {
  createModuleNameMapper,
  findNestCliConfigPath,
  inPlaceSortByKeys,
  NEST_CLI_CONFIG_FILES,
  normalizeToKebabOrSnakeCase,
  warnAboutLegacyNestCliConfig,
} from '../../utils/index.js';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_LIB_PATH,
  DEFAULT_PATH_NAME,
  PROJECT_TYPE,
} from '../defaults.js';
import type { LibraryOptions } from './library.schema.js';
import { FileSystemReader } from '../readers/index.js';
import { isEsmProject } from '../../utils/source-root.helpers.js';

type UpdateJsonFn<T> = (obj: T) => T | void;
interface TsConfigPartialType {
  compilerOptions: {
    baseUrl?: string;
    paths: {
      [key: string]: string[];
    };
  };
}

export function main(options: LibraryOptions): Rule {
  options = transform(options);
  return chain([
    warnAboutLegacyNestCliConfig,
    addLibraryToCliOptions(options.path!, options.name),
    addRspackDependencies(options),
    updatePackageJson(options),
    updateJestEndToEnd(options),
    updateTsConfig(options.name, options.prefix!, options.path!),
    widenRootDir,
    (tree) => {
      (options as any).isEsm = isEsmProject(tree);
      return tree;
    },
    branchAndMerge(mergeWith(generate(options))),
    options.format === true ? formatFiles() : noop(),
  ]);
}

function getDefaultLibraryPrefix(defaultLibraryPrefix = '@app') {
  const fileSystemReader = new FileSystemReader(process.cwd());
  const content: string | undefined = fileSystemReader.readSyncAnyOf(
    NEST_CLI_CONFIG_FILES,
  );

  try {
    const nestJson = JSON.parse(content || '{}');
    if (
      Object.prototype.hasOwnProperty.call(nestJson, 'defaultLibraryPrefix')
    ) {
      return nestJson['defaultLibraryPrefix'] as string;
    }
  } catch {
    return defaultLibraryPrefix;
  }

  return defaultLibraryPrefix;
}

function transform(options: LibraryOptions): LibraryOptions {
  const target: LibraryOptions = Object.assign({}, options);
  const defaultSourceRoot =
    options.rootDir !== undefined ? options.rootDir : DEFAULT_LIB_PATH;

  if (!target.name) {
    throw new SchematicsException('Option (name) is required.');
  }
  target.language = target.language ? target.language : DEFAULT_LANGUAGE;
  target.name = normalizeToKebabOrSnakeCase(target.name);
  target.path =
    target.path !== undefined
      ? join(normalize(defaultSourceRoot), target.path)
      : normalize(defaultSourceRoot);

  target.prefix = target.prefix || getDefaultLibraryPrefix();
  target.specFileSuffix = normalizeToKebabOrSnakeCase(
    target.specFileSuffix || 'spec',
  );
  return target;
}

function updatePackageJson(options: LibraryOptions) {
  return (host: Tree) => {
    if (!host.exists('package.json')) {
      return host;
    }
    const distRoot = join(options.path as Path, options.name, 'src');
    const packageKey = options.prefix
      ? options.prefix + '/' + options.name
      : options.name;

    return updateJsonFile(
      host,
      'package.json',
      (packageJson: Record<string, Record<string, any>>) => {
        updateNpmScripts(packageJson.scripts, options);
        updateJestConfig(packageJson.jest, options, packageKey, distRoot);
      },
    );
  };
}

function updateJestConfig(
  jestOptions: Record<string, any>,
  options: LibraryOptions,
  packageKey: string,
  distRoot: string,
) {
  if (!jestOptions) {
    return;
  }
  if (jestOptions.rootDir === DEFAULT_PATH_NAME) {
    jestOptions.rootDir = '.';
    jestOptions.coverageDirectory = './coverage';
  }
  const defaultSourceRoot =
    options.rootDir !== undefined ? options.rootDir : DEFAULT_LIB_PATH;

  const jestSourceRoot = `<rootDir>/${defaultSourceRoot}/`;
  if (!jestOptions.roots) {
    jestOptions.roots = ['<rootDir>/src/', jestSourceRoot];
  } else if (jestOptions.roots.indexOf(jestSourceRoot) < 0) {
    jestOptions.roots.push(jestSourceRoot);
  }

  if (!jestOptions.moduleNameMapper) {
    jestOptions.moduleNameMapper = {};
  }
  const packageRoot = join('<rootDir>' as Path, distRoot);
  const newMapper = createModuleNameMapper(packageKey, packageRoot);
  Object.assign(jestOptions.moduleNameMapper, newMapper);

  inPlaceSortByKeys(jestOptions.moduleNameMapper as Record<string, any>);
}

function updateNpmScripts(
  scripts: Record<string, any>,
  options: LibraryOptions,
) {
  if (!scripts) {
    return;
  }
  const defaultSourceRoot =
    options.rootDir !== undefined ? options.rootDir : DEFAULT_LIB_PATH;
  // The generated script names the root folders, so a library would be skipped.
  if (typeof scripts.lint === 'string') {
    scripts.lint = scripts.lint.replace(
      /(?<=^|\s)src\/( test\/)?$/,
      `$& ${defaultSourceRoot}/`,
    );
  }
  const defaultFormatScriptName = 'format';
  if (!scripts[defaultFormatScriptName]) {
    return;
  }

  if (
    scripts[defaultFormatScriptName] &&
    scripts[defaultFormatScriptName].indexOf(DEFAULT_PATH_NAME) >= 0
  ) {
    scripts[defaultFormatScriptName] =
      `prettier --write "src/**/*.ts" "test/**/*.ts" "${defaultSourceRoot}/**/*.ts"`;
  }
}

function updateJestEndToEnd(options: LibraryOptions) {
  return (host: Tree) => {
    const pathToFile = join('test' as Path, 'jest-e2e.json');
    if (!host.exists(pathToFile)) {
      return host;
    }
    const distRoot = join(options.path as Path, options.name, 'src');
    const packageKey = options.prefix
      ? options.prefix + '/' + options.name
      : options.name;

    return updateJsonFile(
      host,
      pathToFile,
      (jestOptions: Record<string, any>) => {
        if (!jestOptions.moduleNameMapper) {
          jestOptions.moduleNameMapper = {};
        }
        const packageRoot = '<rootDir>/../' + distRoot;
        const newMapper = createModuleNameMapper(packageKey, packageRoot);
        Object.assign(jestOptions.moduleNameMapper, newMapper);

        inPlaceSortByKeys(jestOptions.moduleNameMapper as Record<string, any>);
      },
    );
  };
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
  packageName: string,
  packagePrefix: string,
  root: string,
) {
  return (host: Tree) => {
    if (!host.exists('tsconfig.json')) {
      return host;
    }
    const distRoot = join(root as Path, packageName, 'src');
    const packageKey = packagePrefix
      ? packagePrefix + '/' + packageName
      : packageName;
    // ESM performs no directory-index resolution, so the alias has to name the
    // entry file; CommonJS keeps resolving `./libs/x/src` through index.*.
    const aliasTarget =
      './' + distRoot + (isEsmProject(host) ? '/index.ts' : '');

    return updateJsonFile(
      host,
      'tsconfig.json',
      (tsconfig: TsConfigPartialType) => {
        if (!tsconfig.compilerOptions) {
          tsconfig.compilerOptions = {} as any;
        }
        delete tsconfig.compilerOptions.baseUrl;
        if (!tsconfig.compilerOptions.paths) {
          tsconfig.compilerOptions.paths = {};
        }
        if (!tsconfig.compilerOptions.paths[packageKey]) {
          tsconfig.compilerOptions.paths[packageKey] = [];
        }
        tsconfig.compilerOptions.paths[packageKey].push(aliasTarget);

        const deepPackagePath = packageKey + '/*';
        if (!tsconfig.compilerOptions.paths[deepPackagePath]) {
          tsconfig.compilerOptions.paths[deepPackagePath] = [];
        }
        tsconfig.compilerOptions.paths[deepPackagePath].push(
          './' + distRoot + '/*',
        );

        inPlaceSortByKeys(tsconfig.compilerOptions.paths);
      },
    );
  };
}

/**
 * A standard project roots its build at the source folder, so the type check
 * rejects the library, which lies outside of it. Rspack writes the same bundle
 * whatever the root is; `tsc` and `swc` would move the entry file.
 */
function widenRootDir(host: Tree): void {
  if (!usesRspackBuilder(host)) {
    return;
  }
  for (const path of ['tsconfig.json', 'tsconfig.build.json']) {
    if (!host.exists(path)) {
      continue;
    }
    const tsconfig = new JSONFile(host, path);
    const rootDir = tsconfig.get(['compilerOptions', 'rootDir']);
    if (
      typeof rootDir === 'string' &&
      normalize(rootDir) === DEFAULT_PATH_NAME
    ) {
      tsconfig.modify(['compilerOptions', 'rootDir'], '.');
    }
  }
}

function addLibraryToCliOptions(
  projectRoot: string,
  projectName: string,
): Rule {
  const rootPath = join(projectRoot as Path, projectName);
  const project = {
    type: PROJECT_TYPE.LIBRARY,
    root: rootPath,
    entryFile: 'index',
    sourceRoot: join(rootPath, 'src'),
    compilerOptions: {
      tsConfigPath: join(rootPath, 'tsconfig.lib.json'),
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
        if (!optionsFile.projects) {
          optionsFile.projects = {} as any;
        }
        if (!optionsFile.compilerOptions) {
          optionsFile.compilerOptions = {};
        }
        if (optionsFile.compilerOptions.builder === undefined) {
          optionsFile.compilerOptions.builder = 'rspack';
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

function generate(options: LibraryOptions): Source {
  return (context: SchematicContext) => {
    const path = join(options.path as Path, options.name);
    return apply(url(join('./files' as Path, options.language!)), [
      // The CLI asks for none where `@nestjs/testing` isn't installed, as in
      // a project created with `nest new --skip-tests`.
      options.spec === false
        ? filter(
            (file) =>
              !file.endsWith(`__specFileSuffix__.${options.language}`) &&
              !file.endsWith(`.spec.${options.language}`),
          )
        : noop(),
      template({
        ...strings,
        ...options,
      }),
      move(path),
    ])(context);
  };
}
