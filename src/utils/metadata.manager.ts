import {
  forEachDescendant,
  getFullStart,
  getPropertyName,
  getText,
  parseSource,
  type Node,
  type ObjectElement,
  type ObjectExpression,
  type SourceFile,
} from './source-file.js';
import { DeclarationOptions } from './module.declarator.js';

/**
 * The `MetadataManager` class provides utilities for managing metadata entries
 * within a `@Module` decorator in a TypeScript source file. It allows for the
 * insertion of new metadata entries, merging symbols with static options, and
 * handling various scenarios such as empty module decorators or existing metadata
 * properties.
 */
export class MetadataManager {
  /**
   * @param content - The content of the module file.
   * @param path - The path of the module file, for error messages.
   */
  constructor(
    private content: string,
    private path = 'module',
  ) {}

  /**
   * Inserts a new metadata entry into the `@Module` decorator.
   *
   * @param metadata - The metadata key to insert.
   * @param symbol - The symbol to insert.
   * @param staticOptions - The static options to insert.
   * @returns The new content string.
   */
  public insert(
    metadata: string,
    symbol: string,
    staticOptions?: DeclarationOptions['staticOptions'],
  ): string | undefined {
    const source = parseSource(this.path, this.content);
    const moduleDecoratorNode = this.findFirstDecoratorMetadata(
      source,
      'Module',
    );
    // If there is no occurrence of `@Module` decorator, nothing will be inserted
    if (!moduleDecoratorNode) {
      return;
    }
    const matchingProperties = moduleDecoratorNode.properties.filter(
      (prop) =>
        prop.type === 'ObjectProperty' && getPropertyName(prop) === metadata,
    );

    symbol = this.mergeSymbolAndExpr(symbol, staticOptions);
    const addBlankLinesIfDynamic = () => {
      symbol = staticOptions ? this.addBlankLines(symbol) : symbol;
    };
    if (matchingProperties.length === 0) {
      const expr = moduleDecoratorNode;
      if (expr.properties.length === 0) {
        addBlankLinesIfDynamic();
        return this.insertMetadataToEmptyModuleDecorator(
          expr,
          metadata,
          symbol,
        );
      } else {
        addBlankLinesIfDynamic();
        return this.insertNewMetadataToDecorator(
          expr,
          source,
          metadata,
          symbol,
        );
      }
    } else {
      return this.insertSymbolToMetadata(
        source,
        matchingProperties,
        symbol,
        staticOptions,
      );
    }
  }

  /**
   * Finds the first `@Module` decorator metadata in the source file.
   *
   * @param source - The source file to search.
   * @param identifier - The identifier to match.
   * @returns The first matching `ObjectExpression` or undefined.
   */
  private findFirstDecoratorMetadata(
    source: SourceFile,
    identifier: string,
  ): ObjectExpression | undefined {
    let found: ObjectExpression | undefined;
    forEachDescendant(source.program, (node) => {
      if (found || node.type !== 'Decorator') {
        return;
      }
      const { expression } = node;
      if (
        expression.type === 'CallExpression' &&
        expression.callee.type === 'Identifier' &&
        expression.callee.name.toLowerCase() === identifier.toLowerCase() &&
        expression.arguments[0]?.type === 'ObjectExpression'
      ) {
        found = expression.arguments[0];
      }
    });
    return found;
  }

  /**
   * Inserts a new metadata entry into an empty `@Module` decorator.
   * This method is called when the `@Module` decorator has no properties.
   * It inserts the metadata and symbol into the decorator.
   * @param expr - The `@Module` decorator node.
   * @param metadata - The metadata key to insert.
   * @param symbol - The symbol to insert.
   * @returns The new content string.
   */
  private insertMetadataToEmptyModuleDecorator(
    expr: ObjectExpression,
    metadata: string,
    symbol: string,
  ): string {
    const position = expr.end! - 1;
    const toInsert = `  ${metadata}: [${symbol}]`;
    return this.content.split('').reduce((content, char, index) => {
      if (index === position) {
        return `${content}\n${toInsert}\n${char}`;
      } else {
        return `${content}${char}`;
      }
    }, '');
  }

  /**
   * Inserts a new symbol into an existing metadata property in the `@Module` decorator.
   * This method is called when the metadata property already exists in the decorator.
   * It inserts the symbol into the existing metadata property.
   * @param source - The source file.
   * @param matchingProperties - The matching metadata properties.
   * @param symbol - The symbol to insert.
   * @param staticOptions - The static options to insert.
   * @returns The new content string.
   */
  private insertNewMetadataToDecorator(
    expr: ObjectExpression,
    source: SourceFile,
    metadata: string,
    symbol: string,
  ): string {
    const node = expr.properties[expr.properties.length - 1];
    const position = node.end!;
    const text = this.content.slice(
      getFullStart(node, source, this.content),
      position,
    );
    const matches = text.match(/^\r?\n\s*/);
    let toInsert: string;
    if (matches) {
      toInsert = `,${matches[0]}${metadata}: [${symbol}]`;
    } else {
      toInsert = `, ${metadata}: [${symbol}]`;
    }
    return this.content.split('').reduce((content, char, index) => {
      if (index === position) {
        return `${content}${toInsert}${char}`;
      } else {
        return `${content}${char}`;
      }
    }, '');
  }

  /**
   * Inserts a new symbol into an existing metadata property in the `@Module` decorator.
   * This method is called when the metadata property already exists in the decorator.
   * It inserts the symbol into the existing metadata property.
   * @param source - The source file.
   * @param matchingProperties - The matching metadata properties.
   * @param symbol - The symbol to insert.
   * @param staticOptions - The static options to insert.
   * @returns The new content string.
   */
  private insertSymbolToMetadata(
    source: SourceFile,
    matchingProperties: ObjectElement[],
    symbol: string,
    staticOptions?: DeclarationOptions['staticOptions'],
  ): string {
    const [property] = matchingProperties;
    if (
      property.type !== 'ObjectProperty' ||
      property.value.type !== 'ArrayExpression'
    ) {
      // a shorthand property, or a function/constant rather than an array:
      // there is nothing to insert into
      return this.content;
    }
    const elements = property.value.elements.filter(
      (element): element is NonNullable<typeof element> => element !== null,
    );
    if (elements.some((node) => getText(node, this.content) === symbol)) {
      return this.content;
    }
    let toInsert: string;
    let position: number;

    if (elements.length === 0) {
      position = property.value.end! - 1;
      toInsert = staticOptions ? this.addBlankLines(symbol) : `${symbol}`;
    } else {
      const node: Node = elements[elements.length - 1];
      position = node.end!;
      const text = this.content.slice(
        getFullStart(node, source, this.content),
        position,
      );
      const itemSeparator = (text.match(/^\r?\n(\r?)\s+/) ||
        text.match(/^\r?\n/) ||
        ' ')[0];
      toInsert = `,${itemSeparator}${symbol}`;
    }
    return this.content.split('').reduce((content, char, index) => {
      if (index === position) {
        return `${content}${toInsert}${char}`;
      } else {
        return `${content}${char}`;
      }
    }, '');
  }

  /**
   * Merges a symbol with static options into a single string.
   * @param symbol - The symbol to merge.
   * @param staticOptions - The static options to merge.
   * @returns The merged string.
   */
  private mergeSymbolAndExpr(
    symbol: string,
    staticOptions?: DeclarationOptions['staticOptions'],
  ): string {
    if (!staticOptions) {
      return symbol;
    }
    const spacing = 6;
    let options = JSON.stringify(staticOptions.value, null, spacing);
    options = options.replace(/"([^(")"]+)":/g, '$1:');
    options = options.replace(/"/g, `'`);
    options = options.slice(0, options.length - 1) + '    }';
    symbol += `.${staticOptions.name}(${options})`;
    return symbol;
  }

  /**
   * Adds blank lines around an expression.
   */
  private addBlankLines(expr: string): string {
    return `\n    ${expr}\n  `;
  }
}
