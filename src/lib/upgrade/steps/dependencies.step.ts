import { Rule, SchematicContext, Tree } from '@angular-devkit/schematics';
import { NodePackageInstallTask } from '@angular-devkit/schematics/tasks';
import {
  addPackageJsonDependency,
  detectPackageManager,
  getPackageJsonDependency,
  NodeDependencyType,
} from '../../../utils/dependencies.utils.js';
import type { UpgradeOptions } from '../upgrade.schema.js';
import { JSONFile } from '../../../utils/json-file.util.js';
import {
  isOlder,
  parseMajor,
  parseMajorMinor,
  readPackageJson,
  UpgradeReport,
} from '../upgrade.utils.js';

const NEST_V12 = '^12.0.0';
const GRAPHQL_V14 = '^14.0.0';

/**
 * NestJS packages whose v12-compatible major is known. Any other `@nestjs/*`
 * package found in the project is reported so the user can review it.
 */
export const NEST_V12_PACKAGES: Record<string, string> = {
  '@nestjs/common': NEST_V12,
  '@nestjs/core': NEST_V12,
  '@nestjs/testing': NEST_V12,
  '@nestjs/platform-express': NEST_V12,
  '@nestjs/platform-fastify': NEST_V12,
  '@nestjs/platform-ws': NEST_V12,
  '@nestjs/platform-socket.io': NEST_V12,
  '@nestjs/websockets': NEST_V12,
  '@nestjs/microservices': NEST_V12,
  '@nestjs/cli': NEST_V12,
  '@nestjs/schematics': NEST_V12,
  '@nestjs/swagger': NEST_V12,
  '@nestjs/config': NEST_V12,
  '@nestjs/graphql': GRAPHQL_V14,
  '@nestjs/apollo': GRAPHQL_V14,
  '@nestjs/mercurius': GRAPHQL_V14,
};

/**
 * Companion packages moved to v12 together with the framework. Their v11
 * releases cap the `@nestjs/*` peers at v11, so they have to be bumped too.
 * Their dist-tags do not follow the framework, so `--tag` is not applied.
 */
export const NEST_V12_COMPANION_PACKAGES: Record<string, string> = {
  '@nestjs/axios': NEST_V12,
  '@nestjs/bull': NEST_V12,
  '@nestjs/bullmq': NEST_V12,
  '@nestjs/cache-manager': NEST_V12,
  '@nestjs/cqrs': NEST_V12,
  '@nestjs/devtools-integration': NEST_V12,
  '@nestjs/elasticsearch': NEST_V12,
  '@nestjs/event-emitter': NEST_V12,
  '@nestjs/jwt': NEST_V12,
  '@nestjs/mapped-types': NEST_V12,
  '@nestjs/mongoose': NEST_V12,
  '@nestjs/passport': NEST_V12,
  '@nestjs/schedule': NEST_V12,
  '@nestjs/sequelize': NEST_V12,
  '@nestjs/serve-static': NEST_V12,
  '@nestjs/terminus': NEST_V12,
  '@nestjs/typeorm': NEST_V12,
};

/** Packages that are not tied to a NestJS major. */
const VERSION_AGNOSTIC_PACKAGES = ['@nestjs/mau', '@nestjs/observe'];

const THROTTLER = '@nestjs/throttler';
const THROTTLER_FOR_NEST_V12 = '^6.6.0';

// Optional peers of `@nestjs/cli` v12 that v11 projects list themselves
const CLI_V12_PEERS: Record<string, string> = {
  '@swc/cli': '^0.8.0',
  '@swc/core': '^1.15.18',
  'ts-loader': '^9.5.4',
};

const TYPESCRIPT_V6 = '^6.0.0';
const TYPESCRIPT_ESLINT_PACKAGES = [
  'typescript-eslint',
  '@typescript-eslint/eslint-plugin',
  '@typescript-eslint/parser',
];
const TYPESCRIPT_ESLINT_FOR_TYPESCRIPT_V6 = '^8.58.0';
const MIN_NODE_ENGINE = '>=20.19.0';

const ALL_DEPENDENCY_TYPES = [
  NodeDependencyType.Default,
  NodeDependencyType.Dev,
  NodeDependencyType.Peer,
  NodeDependencyType.Optional,
];

export function updateNestDependencies(
  options: UpgradeOptions,
  report: UpgradeReport,
): Rule {
  return (tree: Tree) => {
    const updated: string[] = [];
    for (const [name, version] of [
      ...Object.entries(NEST_V12_PACKAGES),
      ...Object.entries(NEST_V12_COMPANION_PACKAGES),
    ]) {
      const dependency = getPackageJsonDependency(tree, name);
      if (!dependency) {
        continue;
      }
      const target =
        options.tag && name in NEST_V12_PACKAGES ? options.tag : version;
      if (dependency.version !== target) {
        addPackageJsonDependency(tree, {
          ...dependency,
          version: target,
          overwrite: true,
        });
      }
      updated.push(`${name}@${target}`);
    }
    if (updated.length > 0) {
      report.change(`Updated NestJS packages: ${updated.join(', ')}`);
    }

    updateThrottler(tree, report);
    updateCliPeers(tree, report);

    const unknown = findUnknownNestPackages(tree);
    if (unknown.length > 0) {
      report.warn(
        `The following @nestjs packages were left untouched because their v12-compatible release is not known to this schematic: ${unknown.join(', ')}. ` +
          `Review them with "npx npm-check-updates '/^@nestjs\\//i' -u" and update them to releases that support NestJS 12.`,
      );
    }

    const typescript = getPackageJsonDependency(tree, 'typescript');
    const typescriptMajor = parseMajor(typescript?.version);
    if (typescript && typescriptMajor !== null && typescriptMajor < 6) {
      addPackageJsonDependency(tree, {
        ...typescript,
        version: TYPESCRIPT_V6,
        overwrite: true,
      });
      report.change(
        `Updated "typescript" from "${typescript.version}" to "${TYPESCRIPT_V6}" (required by @nestjs/cli v12)`,
      );
      report.warn(
        'TypeScript 6 deprecates several legacy "tsconfig.json" options (e.g. "baseUrl", "esModuleInterop" defaults changed). Run "npx tsc --noEmit" after installing and adjust your configuration if needed.',
      );
    }
    updateTypescriptEslint(tree, report);
    updateNodeEngine(tree, report);
    return tree;
  };
}

/**
 * `@nestjs/throttler` has its own majors, and 6.6.0 is the first release whose
 * peers accept NestJS 12. A lockfile holds on to an older 6.x that the range
 * still allows, and npm then fails to install. Majors before 6 come with
 * breaking changes of their own, so they are left to the user to review.
 */
function updateThrottler(tree: Tree, report: UpgradeReport): void {
  const throttler = getPackageJsonDependency(tree, THROTTLER);
  if (!throttler || parseMajor(throttler.version) !== 6) {
    return;
  }
  const [, minor] = parseMajorMinor(throttler.version) ?? [6, 0];
  if (minor >= 6) {
    return;
  }
  addPackageJsonDependency(tree, {
    ...throttler,
    version: THROTTLER_FOR_NEST_V12,
    overwrite: true,
  });
  report.change(
    `Updated "${THROTTLER}" from "${throttler.version}" to "${THROTTLER_FOR_NEST_V12}" (first release supporting NestJS 12)`,
  );
}

/**
 * npm does not install `@nestjs/cli` v12 next to a build tool older than its
 * peers accept, e.g. the `@swc/cli@^0.6.0` that `nest new` used to add.
 */
function updateCliPeers(tree: Tree, report: UpgradeReport): void {
  if (!getPackageJsonDependency(tree, '@nestjs/cli')) {
    return;
  }
  for (const [name, version] of Object.entries(CLI_V12_PEERS)) {
    const dependency = getPackageJsonDependency(tree, name);
    if (
      !dependency ||
      parseMajor(dependency.version) === null ||
      !isOlder(dependency.version, version)
    ) {
      continue;
    }
    addPackageJsonDependency(tree, { ...dependency, version, overwrite: true });
    report.change(
      `Updated "${name}" from "${dependency.version}" to "${version}" (required by @nestjs/cli v12)`,
    );
  }
}

/**
 * typescript-eslint 8.58.0 is the first release whose peers accept TypeScript
 * 6. A lockfile holds on to an older 8.x that the range still allows, and npm
 * then fails to install. Majors before 8 do not limit the TypeScript version.
 */
function updateTypescriptEslint(tree: Tree, report: UpgradeReport): void {
  const version = TYPESCRIPT_ESLINT_FOR_TYPESCRIPT_V6;
  for (const name of TYPESCRIPT_ESLINT_PACKAGES) {
    const dependency = getPackageJsonDependency(tree, name);
    if (
      !dependency ||
      parseMajor(dependency.version) !== 8 ||
      !isOlder(dependency.version, version)
    ) {
      continue;
    }
    addPackageJsonDependency(tree, { ...dependency, version, overwrite: true });
    report.change(
      `Updated "${name}" from "${dependency.version}" to "${version}" (first release supporting TypeScript 6)`,
    );
  }
}

/**
 * Raises `engines.node` to the v12 minimum when the field exists and points
 * at an older release, so CI images and deploy targets fail fast.
 */
function updateNodeEngine(tree: Tree, report: UpgradeReport): void {
  const engines = readPackageJson(tree)?.engines;
  const current = engines?.node;
  if (typeof current !== 'string') {
    return;
  }
  const lowest = current
    .split('||')
    .map((range) => parseMajorMinor(range) ?? [parseMajor(range) ?? NaN, 0])
    .filter(([major]) => !Number.isNaN(major))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])[0];
  if (!lowest) {
    return;
  }
  const [major, minor] = lowest;
  const belowMinimum = major < 20 || (major === 20 && minor < 19);
  if (!belowMinimum) {
    return;
  }
  new JSONFile(tree, '/package.json').modify(
    ['engines', 'node'],
    MIN_NODE_ENGINE,
  );
  report.change(
    `Updated "engines.node" from "${current}" to "${MIN_NODE_ENGINE}" (NestJS 12 minimum)`,
  );
}

function findUnknownNestPackages(tree: Tree): string[] {
  const packageJson = readPackageJson(tree) ?? {};
  const unknown = new Set<string>();
  for (const type of ALL_DEPENDENCY_TYPES) {
    for (const [name, version] of Object.entries<string>(
      packageJson[type] ?? {},
    )) {
      if (name === THROTTLER && (parseMajor(version) ?? 0) >= 6) {
        continue;
      }
      if (
        name.startsWith('@nestjs/') &&
        !(name in NEST_V12_PACKAGES) &&
        !(name in NEST_V12_COMPANION_PACKAGES) &&
        !VERSION_AGNOSTIC_PACKAGES.includes(name)
      ) {
        unknown.add(name);
      }
    }
  }
  return [...unknown].sort();
}

export function installDependencies(
  options: UpgradeOptions,
  report: UpgradeReport,
): Rule {
  return (tree: Tree, context: SchematicContext) => {
    if (options.skipInstall) {
      report.action(
        "Dependencies were not installed (--skip-install). Run your package manager's install command to finish the upgrade.",
      );
      return tree;
    }
    const packageManager = detectPackageManager(tree);
    context.addTask(new NodePackageInstallTask({ packageManager }));
    report.change(`Scheduled "${packageManager ?? 'npm'} install"`);
    return tree;
  };
}
