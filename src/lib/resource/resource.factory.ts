import { join, Path, strings } from '@angular-devkit/core';
import { classify } from '@angular-devkit/core/src/utils/strings';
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
import { NodePackageInstallTask } from '@angular-devkit/schematics/tasks';
import { relative } from 'path';
import pluralize from 'pluralize';
import {
  DeclarationOptions,
  ModuleDeclarator,
  ModuleFinder,
  moduleNotFoundWarning,
} from '../../index.js';
import {
  addPackageJsonDependency,
  detectPackageManager,
  getPackageJsonDependency,
  NodeDependencyType,
} from '../../utils/dependencies.utils.js';
import { formatFiles } from '../../utils/format-files.rule.js';
import { normalizeToKebabOrSnakeCase } from '../../utils/formatting.js';
import { Location, NameParser } from '../../utils/name.parser.js';
import {
  findProjectAboveCwd,
  isEsmProject,
  mergeSourceRoot,
} from '../../utils/source-root.helpers.js';
import type { ResourceOptions } from './resource.schema.js';

export function main(options: ResourceOptions): Rule {
  options = transform(options);

  return (tree: Tree, context: SchematicContext) => {
    (options as any).isEsm = isEsmProject(tree);
    return branchAndMerge(
      chain([
        addMappedTypesDependencyIfApplies(options),
        mergeSourceRoot(options),
        addDeclarationToModule(options),
        mergeWith(generate(options)),
        options.format === true ? formatFiles() : noop(),
      ]),
    )(tree, context);
  };
}

function transform(options: ResourceOptions): ResourceOptions {
  const target: ResourceOptions = Object.assign({}, options);
  if (!target.name) {
    throw new SchematicsException('Option (name) is required.');
  }
  target.metadata = 'imports';

  const location: Location = new NameParser().parse(target);
  target.name = normalizeToKebabOrSnakeCase(location.name);
  target.path = normalizeToKebabOrSnakeCase(location.path);
  target.language = target.language !== undefined ? target.language : 'ts';
  if (target.language === 'js') {
    throw new Error(
      'The "resource" schematic does not support JavaScript language (only TypeScript is supported).',
    );
  }
  target.specFileSuffix = normalizeToKebabOrSnakeCase(
    options.specFileSuffix || 'spec',
  );

  target.path = target.flat
    ? target.path
    : join(target.path as Path, target.name);
  target.isSwaggerInstalled = options.isSwaggerInstalled ?? false;

  return target;
}

function generate(options: ResourceOptions): Source {
  return (context: SchematicContext) =>
    apply(url(join('./files' as Path, options.language!)), [
      filter((path) => {
        if (path.endsWith('.dto.ts')) {
          return (
            options.type !== 'graphql-code-first' &&
            options.type !== 'graphql-schema-first' &&
            !!options.crud
          );
        }
        if (path.endsWith('.input.ts')) {
          return (
            (options.type === 'graphql-code-first' ||
              options.type === 'graphql-schema-first') &&
            !!options.crud
          );
        }
        if (
          path.endsWith('.resolver.ts') ||
          path.endsWith('.resolver.__specFileSuffix__.ts')
        ) {
          return (
            options.type === 'graphql-code-first' ||
            options.type === 'graphql-schema-first'
          );
        }
        if (path.endsWith('.graphql')) {
          return options.type === 'graphql-schema-first' && !!options.crud;
        }
        if (
          path.endsWith('controller.ts') ||
          path.endsWith('.controller.__specFileSuffix__.ts')
        ) {
          return options.type === 'microservice' || options.type === 'rest';
        }
        if (
          path.endsWith('.gateway.ts') ||
          path.endsWith('.gateway.__specFileSuffix__.ts')
        ) {
          return options.type === 'ws';
        }
        if (path.includes('@ent')) {
          // Entity class file workaround
          // When an invalid glob path for entities has been specified (on the application part)
          // TypeORM was trying to load a template class
          return !!options.crud;
        }
        return true;
      }),
      options.spec
        ? noop()
        : filter((path) => {
            const suffix = `.__specFileSuffix__.ts`;
            return !path.endsWith(suffix);
          }),
      template({
        ...strings,
        ...options,
        lowercased: (name: string) => {
          const classifiedName = classify(name);
          return (
            classifiedName.charAt(0).toLowerCase() + classifiedName.slice(1)
          );
        },
        singular: (name: string) => pluralize.singular(name) as string,
        findAllQuery: getFindAllQueryName,
        ent: (name: string) => name + '.entity',
      }),
      move(options.path!),
    ])(context);
}

/**
 * Returns the name of the query that finds all entities. A resource with a
 * singular name ("user") needs the plural here, since the query that finds one
 * entity has that name already. Some nouns ("news") have no other plural form.
 */
function getFindAllQueryName(name: string): string {
  const resource = classify(name);
  if (resource !== pluralize.singular(resource)) {
    return resource;
  }
  const plural = pluralize.plural(resource);
  return plural === resource ? `FindAll${resource}` : plural;
}

function addDeclarationToModule(options: ResourceOptions): Rule {
  return (tree: Tree, context: SchematicContext) => {
    if (options.skipImport !== undefined && options.skipImport) {
      return tree;
    }
    options.module =
      new ModuleFinder(tree).find({
        name: options.name,
        path: options.path as Path,
      }) ?? undefined;
    if (!options.module) {
      context.logger.warn(moduleNotFoundWarning(options.name));
      return tree;
    }
    const content = tree.read(options.module)!.toString();
    const declarator: ModuleDeclarator = new ModuleDeclarator();
    tree.overwrite(
      options.module,
      declarator.declare(content, {
        ...options,
        type: 'module',
        isEsm: isEsmProject(tree),
      } as DeclarationOptions),
    );
    return tree;
  };
}

function addMappedTypesDependencyIfApplies(options: ResourceOptions): Rule {
  return (host: Tree, context: SchematicContext) => {
    try {
      if (options.type === 'graphql-code-first') {
        return;
      }
      const parent = host.exists('package.json')
        ? undefined
        : findProjectAboveCwd();
      const project = parent?.tree ?? host;
      if (options.type === 'rest') {
        const nodeDependencyRef = getPackageJsonDependency(
          project,
          '@nestjs/swagger',
        );
        if (nodeDependencyRef) {
          options.isSwaggerInstalled = true;
          return;
        }
      }
      const nodeDependencyRef = getPackageJsonDependency(
        project,
        '@nestjs/mapped-types',
      );
      if (!nodeDependencyRef && parent) {
        // The tree can't change a file above its root, so the package manager
        // adds the dependency to that package.json.
        context.addTask(
          new NodePackageInstallTask({
            packageName: '@nestjs/mapped-types',
            workingDirectory: relative(process.cwd(), parent.directory),
            packageManager: detectPackageManager(project),
          }),
        );
      } else if (!nodeDependencyRef) {
        addPackageJsonDependency(host, {
          type: NodeDependencyType.Default,
          name: '@nestjs/mapped-types',
          version: '*',
        });
        context.addTask(
          new NodePackageInstallTask({
            packageManager: detectPackageManager(host),
          }),
        );
      }
    } catch {
      // ignore if "package.json" not found
    }
  };
}
