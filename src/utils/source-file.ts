import { parse, type ParseResult, type ParserPlugin } from '@babel/parser';
import type { File, Node, ObjectExpression, StringLiteral } from '@babel/types';

export type SourceFile = ParseResult<File>;
export type { Node, ObjectExpression, StringLiteral };
export type ObjectElement = ObjectExpression['properties'][number];

const PLUGINS: ParserPlugin[] = [
  'typescript',
  'decoratorAutoAccessors',
  'deferredImportEvaluation',
];

/**
 * Parses a TypeScript file without the `typescript` package: TypeScript 7 no
 * longer ships the parser that earlier versions export.
 *
 * Offsets in the result are indexes into `content`.
 *
 * @throws when the file has a syntax error that the parser cannot recover from.
 */
export function parseSource(path: string, content: string): SourceFile {
  try {
    return parseWith('decorators-legacy', content);
  } catch (error) {
    try {
      // `export @Module({}) class` is only known to the other plugin, which
      // in turn reports decorators on parameters as (recoverable) errors.
      return parseWith('decorators', content);
    } catch {
      throw new Error(`Could not parse "${path}": ${(error as Error).message}`);
    }
  }
}

function parseWith(decorators: ParserPlugin, content: string): SourceFile {
  return parse(content, {
    sourceType: 'module',
    // Semantic errors, such as a duplicate declaration, are not a concern here.
    errorRecovery: true,
    createParenthesizedExpressions: true,
    plugins: [...PLUGINS, decorators],
  });
}

/** Calls `visitor` for a node and everything inside it, in source order. */
export function forEachDescendant(
  node: Node,
  visitor: (node: Node) => void,
): void {
  visitor(node);
  getChildren(node).forEach((child) => forEachDescendant(child, visitor));
}

function getChildren(node: Node): Node[] {
  return Object.entries(node)
    .filter(([key]) => !key.endsWith('Comments'))
    .flatMap(([, value]) => value)
    .filter((value): value is Node => typeof value?.type === 'string')
    .sort((a, b) => a.start! - b.start!);
}

export function getText(node: Node, content: string): string {
  return content.slice(node.start!, node.end!);
}

/**
 * Returns the position right after the token that precedes a node, i.e. where
 * the whitespace and comments in front of the node start.
 */
export function getFullStart(
  node: Node,
  source: SourceFile,
  content: string,
): number {
  let start = node.start!;
  for (;;) {
    start = content.slice(0, start).trimEnd().length;
    const comment = source.comments?.find(({ end }) => end === start);
    if (!comment) {
      return start;
    }
    start = comment.start!;
  }
}

/**
 * Returns the name of a property, or `undefined` when it has none (a spread)
 * or it is not known statically (a computed name).
 */
export function getPropertyName(property: ObjectElement): string | undefined {
  if (property.type === 'SpreadElement' || property.computed) {
    return undefined;
  }
  const { key } = property;
  if (key.type === 'Identifier') {
    return key.name;
  }
  return key.type === 'StringLiteral' ? key.value : undefined;
}
