import { dirname, join, normalize, Path } from '@angular-devkit/core';
import { Rule, Tree } from '@angular-devkit/schematics';
import type {
  CallExpression,
  ImportDeclaration,
  VariableDeclarator,
} from '@babel/types';
import {
  addPackageJsonDependency,
  getPackageJsonDependency,
  NodeDependencyType,
} from '../../../utils/dependencies.utils.js';
import { MetadataManager } from '../../../utils/metadata.manager.js';
import {
  forEachDescendant,
  getFullStart,
  getPropertyName,
  getText,
  type Node,
  type ObjectExpression,
  parseSource,
  type SourceFile,
} from '../../../utils/source-file.js';
import {
  applyEdits,
  findProperty,
  quoteOf,
  readNestCliConfig,
  readPackageJson,
  TextEdit,
  UpgradeReport,
} from '../upgrade.utils.js';

const OBSERVE_PACKAGE = '@nestjs/observe';
const OBSERVE_VERSION = '^0.3.0';
const OBSERVE_DOCS = 'https://github.com/nestjs/observe';

interface ApplicationTarget {
  /** Path to the `main.ts` entry file. */
  mainPath: Path;
  /** Value used for `serviceId` in `ObserveModule.forRoot()`. */
  serviceId: string;
}

/**
 * Installs `@nestjs/observe` and wires it up following the package README:
 *  - `export const { ObserveModule, ObserveInstrument } = createObserveModule();`
 *    plus `ObserveModule.forRoot({...})` in the root module,
 *  - `{ instrument: ObserveInstrument }` passed to `NestFactory.create()`.
 *
 * In a monorepo every `application` project declared in `nest-cli.json` is
 * wired up, using the project name as `serviceId`.
 */
export function setupObserve(report: UpgradeReport): Rule {
  return (tree: Tree) => {
    if (getPackageJsonDependency(tree, OBSERVE_PACKAGE)) {
      report.note(
        `"${OBSERVE_PACKAGE}" is already installed; skipping the automatic setup.`,
      );
      return tree;
    }
    addPackageJsonDependency(tree, {
      type: NodeDependencyType.Default,
      name: OBSERVE_PACKAGE,
      version: OBSERVE_VERSION,
    });
    report.change(
      `Added "${OBSERVE_PACKAGE}@${OBSERVE_VERSION}" to dependencies`,
    );

    const targets = collectApplications(tree);
    if (targets.length === 0) {
      report.action(
        `Could not find an application entry file — wire up @nestjs/observe manually following ${OBSERVE_DOCS}#readme.`,
      );
    }
    for (const target of targets) {
      try {
        wireApplication(tree, target, report);
      } catch (error) {
        // Such as a syntax error, which must not stop the whole upgrade.
        report.action(
          `${(error as Error).message} — wire up @nestjs/observe manually following ${OBSERVE_DOCS}#readme.`,
        );
      }
    }

    report.action(
      'Connect the app to NestJS Observe: run `npx @nestjs/observe link` in the project and approve the code it prints (signing up for free if needed — up to 300,000 events a month). It writes OBSERVE_APP_KEY and OBSERVE_APP_SECRET into .env. Or create a key at https://observe.nestjs.com and set those two environment variables yourself.',
    );
    return tree;
  };
}

/**
 * Lists the applications to instrument: the root application (from the
 * top-level `sourceRoot`/`entryFile`) plus every non-library project in a
 * monorepo. Duplicates (the root project usually also appears under
 * `projects`) are collapsed by entry file.
 */
function collectApplications(tree: Tree): ApplicationTarget[] {
  const config = readNestCliConfig(tree);
  const targets = new Map<Path, ApplicationTarget>();
  const add = (
    sourceRoot: string | undefined,
    entryFile: string | undefined,
    serviceId: string,
  ) => {
    if (!sourceRoot) {
      return;
    }
    const mainPath = normalize(`${sourceRoot}/${entryFile ?? 'main'}.ts`);
    if (tree.exists(mainPath) && !targets.has(mainPath)) {
      targets.set(mainPath, { mainPath, serviceId });
    }
  };

  for (const [name, project] of Object.entries(config.projects)) {
    if (project?.type === 'library') {
      continue;
    }
    const sourceRoot =
      project?.sourceRoot ??
      (project?.root ? `${project.root}/src` : undefined);
    add(sourceRoot, project?.entryFile, name);
  }
  add(config.sourceRoot, config.entryFile, getServiceId(tree));
  return [...targets.values()];
}

function wireApplication(
  tree: Tree,
  { mainPath, serviceId }: ApplicationTarget,
  report: UpgradeReport,
): void {
  const manual = (reason: string) =>
    report.action(
      `${reason} — wire up @nestjs/observe manually following ${OBSERVE_DOCS}#readme.`,
    );

  const mainContent = tree.read(mainPath)!.toString('utf-8');
  const mainSource = parseSource(mainPath, mainContent);
  const createCalls = findNestFactoryCreateCalls(mainSource);
  if (createCalls.length > 1) {
    // Such as a setup app created when the database is not configured: the
    // first call is not necessarily the app that serves requests.
    manual(
      `Found more than one "NestFactory.create(...)" call in "${mainPath}"`,
    );
    return;
  }
  const [createCall] = createCalls;
  if (!createCall || createCall.arguments.length === 0) {
    manual(`Could not find a "NestFactory.create(...)" call in "${mainPath}"`);
    return;
  }
  const rootModuleArgument = createCall.arguments[0];
  if (rootModuleArgument.type !== 'Identifier') {
    manual(`Could not determine the root module in "${mainPath}"`);
    return;
  }
  const rootModuleName = rootModuleArgument.name;
  const root = findImportOf(mainSource, rootModuleName);
  const specifier = root?.declaration.source.value;
  if (!root || !specifier?.startsWith('.')) {
    manual(`Could not locate the file declaring "${rootModuleName}"`);
    return;
  }
  const modulePath = resolveModulePath(tree, mainPath, specifier);
  if (!modulePath) {
    manual(`Could not resolve "${specifier}" imported in "${mainPath}"`);
    return;
  }

  const moduleContent = tree.read(modulePath)!.toString('utf-8');
  if (moduleContent.includes('createObserveModule')) {
    report.note(
      `${modulePath}: "createObserveModule()" is already present; leaving the module untouched.`,
    );
  } else {
    const updated = wireRootModule(
      modulePath,
      moduleContent,
      serviceId,
      root.name,
    );
    if (!updated) {
      manual(
        `Could not add "ObserveModule" to the imports of "@Module()" in "${modulePath}"`,
      );
      return;
    }
    tree.overwrite(modulePath, updated);
    report.change(
      `${modulePath}: exported "ObserveModule"/"ObserveInstrument" via createObserveModule() and registered "ObserveModule.forRoot({ serviceId: '${serviceId}' })"`,
    );
  }

  const updatedMain = wireMain(
    mainSource,
    mainContent,
    createCall,
    root.declaration,
    report,
    mainPath,
  );
  if (updatedMain !== mainContent) {
    tree.overwrite(mainPath, updatedMain);
    report.change(
      `${mainPath}: passed "{ instrument: ObserveInstrument }" to NestFactory.create()`,
    );
  }
}

function findNestFactoryCreateCalls(source: SourceFile): CallExpression[] {
  const found: CallExpression[] = [];
  forEachDescendant(source.program, (node) => {
    if (node.type !== 'CallExpression') {
      return;
    }
    const { callee } = node;
    if (
      callee.type === 'MemberExpression' &&
      callee.object.type === 'Identifier' &&
      callee.object.name === 'NestFactory' &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'create'
    ) {
      found.push(node);
    }
  });
  return found;
}

function findImportOf(source: SourceFile, local: string) {
  for (const declaration of source.program.body) {
    if (
      declaration.type !== 'ImportDeclaration' ||
      declaration.importKind === 'type'
    ) {
      continue;
    }
    const spec = declaration.specifiers.find((s) => s.local.name === local);
    if (spec?.type === 'ImportDefaultSpecifier') {
      return { declaration, name: 'default' };
    }
    if (spec?.type === 'ImportSpecifier' && spec.importKind !== 'type') {
      const { imported } = spec;
      return {
        declaration,
        name: imported.type === 'Identifier' ? imported.name : imported.value,
      };
    }
  }
}

function resolveModulePath(
  tree: Tree,
  fromPath: Path,
  specifier: string,
): Path | undefined {
  const base = join(
    dirname(fromPath),
    specifier.replace(/\.(js|mjs|cjs|ts)$/, ''),
  );
  const candidates = [`${base}.ts`, join(base, 'index.ts')];
  return candidates.find((candidate) => tree.exists(candidate)) as
    | Path
    | undefined;
}

function getServiceId(tree: Tree): string {
  const name = readPackageJson(tree)?.name;
  return typeof name === 'string' && name.length > 0
    ? name.replace(/^@[^/]+\//, '')
    : 'app';
}

/** Only wire a directly exported root class with unambiguous Nest metadata. */
function rootMetadata(source: SourceFile, name: string) {
  for (const statement of source.program.body) {
    if (
      (statement.type !== 'ExportNamedDeclaration' &&
        statement.type !== 'ExportDefaultDeclaration') ||
      statement.declaration?.type !== 'ClassDeclaration'
    ) {
      continue;
    }
    const cls = statement.declaration;
    const exported =
      statement.type === 'ExportDefaultDeclaration' ? 'default' : cls.id?.name;
    if (exported !== name) {
      continue;
    }
    // Another decorator could replace the module's imports.
    let metadata: ObjectExpression | undefined;
    for (const { expression: call } of cls.decorators ?? []) {
      if (call.type !== 'CallExpression' || call.callee.type !== 'Identifier') {
        return;
      }
      const binding = findImportOf(source, call.callee.name);
      if (binding?.declaration.source.value !== '@nestjs/common') {
        return;
      }
      if (binding.name === 'Global') {
        continue;
      }
      if (
        metadata ||
        binding.name !== 'Module' ||
        call.callee.name !== 'Module' ||
        call.arguments[0]?.type !== 'ObjectExpression'
      ) {
        return;
      }
      metadata = call.arguments[0];
    }
    return metadata;
  }
}

function wireRootModule(
  path: string,
  content: string,
  serviceId: string,
  name: string,
): string | undefined {
  const source = parseSource(path, content);
  const metadata = rootMetadata(source, name);
  if (!metadata) {
    return;
  }
  const [property, duplicate] = metadata.properties.filter(
    (p) => getPropertyName(p) === 'imports',
  );
  // A spread or computed key could supply or override imports.
  if (
    duplicate ||
    property?.type === 'ObjectMethod' ||
    metadata.properties.some(
      (p) => !getPropertyName(p) && (!property || p.start! > property.start!),
    )
  ) {
    return;
  }
  const lastImport = source.program.body.findLast(
    (statement) => statement.type === 'ImportDeclaration',
  );
  if (!lastImport || lastImport.end! > metadata.start!) {
    return;
  }
  const quote = quoteOf(lastImport.source, content);
  const declaration =
    `import { createObserveModule } from ${quote}${OBSERVE_PACKAGE}${quote};\n\n` +
    'export const { ObserveModule, ObserveInstrument } = createObserveModule();';

  const symbol =
    'ObserveModule.forRoot({\n' +
    // `??` keeps both a `string`: SDKs before 0.3.16 type the pair as
    // required, which `process.env.*` alone fails in a strict project.
    `      appKey: process.env.OBSERVE_APP_KEY ?? ${quote}YOUR_APP_KEY${quote},\n` +
    `      appSecret: process.env.OBSERVE_APP_SECRET ?? ${quote}YOUR_APP_SECRET${quote},\n` +
    `      serviceId: ${quote}${serviceId}${quote},\n` +
    '    })';
  // MetadataManager edits the first @Module. Reject edits outside the root.
  const updated = new MetadataManager(content, path).insert('imports', symbol);
  if (
    !updated ||
    updated === content ||
    !updated.startsWith(content.slice(0, metadata.start!)) ||
    !updated.endsWith(content.slice(metadata.end!))
  ) {
    return;
  }
  const position = lastImport.end!;
  const edit = { start: position, end: position, text: `\n${declaration}` };
  // Lay out a plain empty array on its own lines, preserving any comments.
  if (
    property?.type === 'ObjectProperty' &&
    /^\[\s*\]$/.test(getText(property.value, content))
  ) {
    const { start, end } = property.value;
    return applyEdits(content, [
      edit,
      { start: start!, end: end!, text: `[\n    ${symbol},\n  ]` },
    ]);
  }
  return applyEdits(updated, [edit]);
}

function wireMain(
  source: SourceFile,
  content: string,
  createCall: CallExpression,
  moduleImport: ImportDeclaration,
  report: UpgradeReport,
  path: string,
): string {
  const edits: TextEdit[] = [];

  const namedImports = moduleImport.specifiers.filter(
    (specifier) => specifier.type === 'ImportSpecifier',
  );
  const alreadyImported = namedImports.some(
    (specifier) => specifier.local.name === 'ObserveInstrument',
  );
  if (!alreadyImported) {
    if (namedImports.length > 0) {
      const { end } = namedImports[namedImports.length - 1];
      edits.push({ start: end!, end: end!, text: ', ObserveInstrument' });
    } else {
      const { end, source: specifier } = moduleImport;
      const quote = quoteOf(specifier, content);
      edits.push({
        start: end!,
        end: end!,
        text: `\nimport { ObserveInstrument } from ${quote}${specifier.value}${quote};`,
      });
    }
  }

  const args = createCall.arguments;
  const lastArgument = args[args.length - 1];
  const optionsArgument = findOptions(createCall, source, content);
  if (optionsArgument) {
    const value = resolveValue(optionsArgument, createCall, source);
    if (
      value.type === 'ObjectExpression' &&
      findProperty(value, 'instrument')
    ) {
      report.note(
        `${path}: NestFactory.create() already receives an "instrument" option.`,
      );
      return alreadyImported ? content : applyEdits(content, edits);
    }
    const options = withoutType(optionsArgument);
    if (options.type !== 'ObjectExpression') {
      const { start, end } = optionsArgument;
      edits.push({
        start: start!,
        end: end!,
        text: `{ ...${getText(optionsArgument, content)}, instrument: ObserveInstrument }`,
      });
    } else if (options.properties.length === 0) {
      edits.push({
        start: options.start!,
        end: options.end!,
        text: '{ instrument: ObserveInstrument }',
      });
    } else {
      const lastProperty = options.properties[options.properties.length - 1];
      const separator = (content
        .slice(getFullStart(lastProperty, source, content), lastProperty.end!)
        .match(/^\r?\n\s*/) || [' '])[0];
      edits.push({
        start: lastProperty.end!,
        end: lastProperty.end!,
        text: `,${separator}instrument: ObserveInstrument`,
      });
    }
  } else {
    edits.push({
      start: lastArgument.end!,
      end: lastArgument.end!,
      text: ', {\n    instrument: ObserveInstrument,\n  }',
    });
  }
  return applyEdits(content, edits);
}

/**
 * Returns the options `NestFactory.create()` receives, if any. The second
 * argument may be an HTTP adapter instead, and the options then come third.
 */
function findOptions(
  createCall: CallExpression,
  source: SourceFile,
  content: string,
): Node | undefined {
  const [, second, third] = createCall.arguments;
  if (third || !second) {
    return third;
  }
  const value = resolveValue(second, createCall, source);
  if (value.type === 'ObjectExpression') {
    return second;
  }
  if (value.type === 'NewExpression') {
    return undefined;
  }
  // Not known here, such as when imported: told by the type, or else the name.
  const type = isTyped(second)
    ? second.typeAnnotation
    : findVariable(second, createCall, source)?.id.typeAnnotation;
  return /(options|config)$/i.test(getText(type ?? calleeOf(second), content))
    ? second
    : undefined;
}

/** Returns what an expression stands for: through a variable, without a type. */
function resolveValue(
  expression: Node,
  createCall: CallExpression,
  source: SourceFile,
): Node {
  const variable = findVariable(expression, createCall, source);
  return withoutType(variable?.init ?? expression);
}

/** Finds the variable an identifier names, from the innermost block outwards. */
function findVariable(
  expression: Node,
  createCall: CallExpression,
  source: SourceFile,
): (VariableDeclarator & { id: { typeAnnotation?: Node | null } }) | undefined {
  const identifier = withoutType(expression);
  if (identifier.type !== 'Identifier') {
    return undefined;
  }
  let found: VariableDeclarator | undefined;
  forEachDescendant(source.program, (node) => {
    if (
      (node.type === 'Program' || node.type === 'BlockStatement') &&
      node.start! <= createCall.start! &&
      node.end! >= createCall.end!
    ) {
      found =
        node.body
          .flatMap((statement) =>
            statement.type === 'VariableDeclaration'
              ? statement.declarations
              : [],
          )
          .find(
            ({ id }) => id.type === 'Identifier' && id.name === identifier.name,
          ) ?? found;
    }
  });
  return found;
}

function isTyped(
  node: Node,
): node is Extract<Node, { type: 'TSAsExpression' | 'TSSatisfiesExpression' }> {
  return (
    node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression'
  );
}

function withoutType(node: Node): Node {
  return isTyped(node) ? node.expression : node;
}

/** `getOptions` for `await getOptions()`. */
function calleeOf(node: Node): Node {
  if (node.type === 'AwaitExpression') {
    return calleeOf(node.argument);
  }
  return node.type === 'CallExpression' ? node.callee : node;
}
