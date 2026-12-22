import { globSync, readFileSync } from 'fs';
import {
  forEachDescendant,
  getFullStart,
  getPropertyName,
  parseSource,
  type Node,
  type ObjectExpression,
} from '../../src/utils/source-file.js';

describe('Source File', () => {
  const find = <T extends Node['type']>(content: string, type: T) => {
    const source = parseSource('/src/a.ts', content);
    const nodes: Extract<Node, { type: T }>[] = [];
    forEachDescendant(source.program, (node) => {
      if (node.type === type) {
        nodes.push(node as Extract<Node, { type: T }>);
      }
    });
    return { source, nodes };
  };

  it('should not need the "typescript" package', () => {
    // TypeScript 7 has no parser to import, so one import is enough to break
    // every schematic. The files of generated projects are free to use it.
    const files = globSync('src/{lib,utils}/**/*.ts').filter(
      (file) => !/\/(files|workspace)\/|\.test\.ts$/.test(file),
    );
    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter((file) =>
        /from ['"]typescript['"]/.test(readFileSync(file, 'utf-8')),
      ),
    ).toEqual([]);
  });

  it.each([
    ['a decorator before "export"', '@A() export class B {}'],
    ['a decorator after "export"', 'export @A() class B {}'],
    ['a decorator on a parameter', 'class B { constructor(@A() a: C) {} }'],
    ['a decorator on an accessor', 'class B { @A() accessor a = 1; }'],
    ['a duplicate declaration', '@A() class B {} const c = 1; const c = 2;'],
    ['a byte order mark', '﻿@A() class B {}'],
    ['a type assertion', 'const a = <C>b; @A() class B {}'],
  ])('should parse %s', (_, content) => {
    expect(find(content, 'Decorator').nodes).toHaveLength(1);
  });

  it('should name the file and the position of a syntax error', () => {
    expect(() => parseSource('/src/a.ts', 'const a = ;')).toThrow(
      'Could not parse "/src/a.ts": Unexpected token (1:10)',
    );
  });

  it('should visit nodes in source order', () => {
    const { nodes } = find('@A({ b: @C() class {} }) class D {}', 'Decorator');
    expect(nodes.map(({ start }) => start)).toEqual([0, 8]);
  });

  it.each([
    ['whitespace', '\n  '],
    ['a comment', ' // one\n  '],
    ['several comments', '\n  /* one */ /* two, */\n  // three\n  '],
  ])('should start a node before %s', (_, trivia) => {
    const content = `const a = { b,${trivia}c };`;
    const { source, nodes } = find(content, 'ObjectProperty');
    expect(getFullStart(nodes[1], source, content)).toBe(
      content.indexOf(',') + 1,
    );
  });

  it('should only name properties that are known statically', () => {
    const { nodes } = find(
      `const a = { b, 'c': 1, d() {}, ['e']: 1, ...f };`,
      'ObjectExpression',
    );
    expect(
      (nodes[0] as ObjectExpression).properties.map(getPropertyName),
    ).toEqual(['b', 'c', 'd', undefined, undefined]);
  });
});
