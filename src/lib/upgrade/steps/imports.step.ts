import { Rule, Tree } from '@angular-devkit/schematics';
import { forEachDescendant, type Node } from '../../../utils/source-file.js';
import {
  applyEdits,
  collectSourceFiles,
  getSourceRoots,
  parseOrReport,
  readJsonFile,
  TextEdit,
  UpgradeReport,
} from '../upgrade.utils.js';

const NAMESPACE_IMPORT = /\bimport\s*\*\s*as\b/;

/**
 * Packages that export an instance of a class. A namespace import does not have
 * its methods, which TypeScript does not notice (`passport.initialize()`).
 */
const INSTANCE_PACKAGES = ['@sendgrid/mail', 'config', 'hbs', 'passport'];

/**
 * TypeScript 6 enables `esModuleInterop` by default. A namespace import is then
 * a plain object, so `import * as request from 'supertest'`, which `nest new`
 * used to generate, can no longer be called. Such a package exports the function
 * or class itself, which is what the default import gives.
 */
export function migrateNamespaceImports(report: UpgradeReport): Rule {
  return (tree: Tree) => {
    const tsconfig = readJsonFile(tree, 'tsconfig.json');
    if (tsconfig?.compilerOptions?.esModuleInterop === false) {
      return tree;
    }

    for (const path of collectSourceFiles(tree, getSourceRoots(tree))) {
      const content = tree.read(path)!.toString('utf-8');
      if (!NAMESPACE_IMPORT.test(content)) {
        continue;
      }
      const source = parseOrReport(path, content, report);
      if (!source) {
        continue;
      }
      const called = new Set<string>();
      forEachDescendant(source.program, (node) => {
        const callee = getCallee(node);
        if (callee?.type === 'Identifier') {
          called.add(callee.name);
        }
      });

      const edits: TextEdit[] = [];
      const packages: string[] = [];
      for (const statement of source.program.body) {
        if (
          statement.type !== 'ImportDeclaration' ||
          statement.specifiers.length !== 1
        ) {
          continue;
        }
        const [specifier] = statement.specifiers;
        if (
          specifier.type === 'ImportNamespaceSpecifier' &&
          (called.has(specifier.local.name) ||
            INSTANCE_PACKAGES.includes(statement.source.value))
        ) {
          edits.push({
            start: specifier.start!,
            end: specifier.end!,
            text: specifier.local.name,
          });
          packages.push(`"${statement.source.value}"`);
        }
      }
      if (edits.length > 0) {
        tree.overwrite(path, applyEdits(content, edits));
        report.change(
          `${path}: replaced the namespace import of ${packages.join(', ')} with a default import (TypeScript 6 enables "esModuleInterop")`,
        );
      }
    }
    return tree;
  };
}

/** Returns what a node calls, constructs or extends. */
function getCallee(node: Node): Node | null | undefined {
  switch (node.type) {
    case 'CallExpression':
    case 'NewExpression':
      return node.callee;
    case 'TaggedTemplateExpression':
      return node.tag;
    case 'ClassDeclaration':
    case 'ClassExpression':
      return node.superClass;
    default:
      return undefined;
  }
}
