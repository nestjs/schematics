import { Tree } from '@angular-devkit/schematics';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  isEsmProject,
  isInRootDirectory,
  mergeSourceRoot,
} from '../../src/utils/source-root.helpers.js';

describe('isEsmProject', () => {
  it('should detect an ESM project from the package.json type field', () => {
    const tree = Tree.empty();
    tree.create('package.json', JSON.stringify({ type: 'module' }));

    expect(isEsmProject(tree)).toBe(true);
  });

  it('should treat an explicit commonjs type as CJS', () => {
    const tree = Tree.empty();
    tree.create('package.json', JSON.stringify({ type: 'commonjs' }));

    expect(isEsmProject(tree)).toBe(false);
  });

  it('should treat a missing type field as CJS', () => {
    const tree = Tree.empty();
    tree.create('package.json', JSON.stringify({ name: 'project' }));

    expect(isEsmProject(tree)).toBe(false);
  });

  it('should return false when there is no package.json', () => {
    expect(isEsmProject(Tree.empty())).toBe(false);
  });

  it('should return false instead of throwing on a malformed package.json', () => {
    const tree = Tree.empty();
    tree.create('package.json', '{ not valid json');

    expect(() => isEsmProject(tree)).not.toThrow();
    expect(isEsmProject(tree)).toBe(false);
  });

  // The CLI roots the tree at the cwd, so the tree of a subdirectory does not
  // hold the package.json of the project.
  describe('when run from a subdirectory of the project', () => {
    let project: string;

    beforeEach(() => {
      project = mkdtempSync(join(tmpdir(), 'nest-schematics-'));
      mkdirSync(join(project, 'src/cats'), { recursive: true });
      vi.spyOn(process, 'cwd').mockReturnValue(join(project, 'src/cats'));
    });

    afterEach(() => {
      vi.restoreAllMocks();
      rmSync(project, { recursive: true, force: true });
    });

    const writePackageJson = (directory: string, content: object) =>
      writeFileSync(
        join(project, directory, 'package.json'),
        JSON.stringify(content),
      );

    it('should detect an ESM project', () => {
      writePackageJson('.', { type: 'module' });

      expect(isEsmProject(Tree.empty())).toBe(true);
    });

    it('should detect a CJS project', () => {
      writePackageJson('.', { name: 'project' });

      expect(isEsmProject(Tree.empty())).toBe(false);
    });

    it('should stop at the closest package.json', () => {
      writePackageJson('.', { type: 'module' });
      writePackageJson('src', { name: 'nested' });

      expect(isEsmProject(Tree.empty())).toBe(false);
    });

    it('should prefer the package.json of the tree', () => {
      writePackageJson('.', { type: 'module' });
      const tree = Tree.empty();
      tree.create('package.json', JSON.stringify({ type: 'commonjs' }));

      expect(isEsmProject(tree)).toBe(false);
    });
  });
});

describe('isInRootDirectory', () => {
  it('should detect the root directory through nest-cli.json', () => {
    const tree = Tree.empty();
    tree.create('nest-cli.json', '{}');

    expect(isInRootDirectory(tree)).toBe(true);
  });

  it('should detect the root directory through .nest-cli.json', () => {
    const tree = Tree.empty();
    tree.create('.nest-cli.json', '{}');

    expect(isInRootDirectory(tree)).toBe(true);
  });

  it.each(['nest.json', '.nestcli.json'])(
    'should not detect the root directory through %s, which the CLI ignores',
    (filename) => {
      const tree = Tree.empty();
      tree.create(filename, '{}');

      expect(isInRootDirectory(tree)).toBe(false);
    },
  );

  it('should consider the extra files passed by the caller', () => {
    const tree = Tree.empty();
    tree.create('package.json', '{}');

    expect(isInRootDirectory(tree)).toBe(false);
    expect(isInRootDirectory(tree, ['package.json'])).toBe(true);
  });

  it('should return false for an empty tree', () => {
    expect(isInRootDirectory(Tree.empty())).toBe(false);
  });
});

describe('mergeSourceRoot', () => {
  it('should prefix the path with the default source root when in the root directory', async () => {
    const tree = Tree.empty();
    tree.create('nest-cli.json', '{}');
    const options = { path: 'foo' };

    await mergeSourceRoot(options)(tree, {} as any);

    expect(options.path).toEqual('src/foo');
  });

  it('should honour a custom source root', async () => {
    const tree = Tree.empty();
    tree.create('nest-cli.json', '{}');
    const options = { sourceRoot: 'custom', path: 'foo' };

    await mergeSourceRoot(options)(tree, {} as any);

    expect(options.path).toEqual('custom/foo');
  });

  it('should fall back to the source root when no path is provided', async () => {
    const tree = Tree.empty();
    tree.create('nest-cli.json', '{}');
    const options: { path?: string } = {};

    await mergeSourceRoot(options)(tree, {} as any);

    expect(options.path).toEqual('src');
  });

  it('should leave the path untouched outside of the root directory', async () => {
    const tree = Tree.empty();
    const options = { path: 'foo' };

    await mergeSourceRoot(options)(tree, {} as any);

    expect(options.path).toEqual('foo');
  });
});
