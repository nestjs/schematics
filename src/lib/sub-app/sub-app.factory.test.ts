import { EmptyTree } from '@angular-devkit/schematics';
import {
  SchematicTestRunner,
  UnitTestTree,
} from '@angular-devkit/schematics/testing';
import * as path from 'path';
import type { SubAppOptions } from './sub-app.schema.js';

const readJson = (tree: UnitTestTree, filePath: string) =>
  tree.readJson(filePath) as Record<string, any>;

describe('SubApp Factory', () => {
  const runner: SchematicTestRunner = new SchematicTestRunner(
    '.',
    path.join(process.cwd(), 'src/collection.json'),
  );
  const runAndCollectWarnings = async (
    options: SubAppOptions,
    tree: UnitTestTree,
    warnings: string[] = [],
  ) => {
    const subscription = runner.logger.subscribe((entry) => {
      if (entry.level === 'warn') {
        warnings.push(entry.message);
      }
    });
    try {
      await runner.runSchematic('sub-app', options, tree);
    } finally {
      subscription.unsubscribe();
    }
    return warnings;
  };
  it('should manage name only', async () => {
    const options: SubAppOptions = {
      name: 'project',
    };
    const tree: UnitTestTree = await runner.runSchematic('sub-app', options);

    const files: string[] = tree.files;
    expect(files.sort()).toEqual(
      [
        '/nest-cli.json',
        '/apps/nestjs-schematics/tsconfig.app.json',
        '/apps/project/tsconfig.app.json',
        '/apps/project/src/main.ts',
        '/apps/project/src/project.controller.spec.ts',
        '/apps/project/src/project.controller.ts',
        '/apps/project/src/project.module.ts',
        '/apps/project/src/project.service.ts',
        '/apps/project/test/app.e2e-spec.ts',
        '/apps/project/test/jest-e2e.json',
      ].sort(),
    );
  });
  it('should manage name to normalize', async () => {
    const options: SubAppOptions = {
      name: 'awesomeProject',
    };
    const tree: UnitTestTree = await runner.runSchematic('sub-app', options);

    const files: string[] = tree.files;
    expect(files.sort()).toEqual(
      [
        '/nest-cli.json',
        '/apps/nestjs-schematics/tsconfig.app.json',
        '/apps/awesome-project/tsconfig.app.json',
        '/apps/awesome-project/src/main.ts',
        '/apps/awesome-project/src/awesome-project.controller.spec.ts',
        '/apps/awesome-project/src/awesome-project.controller.ts',
        '/apps/awesome-project/src/awesome-project.module.ts',
        '/apps/awesome-project/src/awesome-project.service.ts',
        '/apps/awesome-project/test/app.e2e-spec.ts',
        '/apps/awesome-project/test/jest-e2e.json',
      ].sort(),
    );
  });
  it("should keep underscores in sub-app's path and file name", async () => {
    const options: SubAppOptions = {
      name: '_project',
    };
    const tree: UnitTestTree = await runner.runSchematic('sub-app', options);

    const files: string[] = tree.files;
    expect(files.sort()).toEqual(
      [
        '/nest-cli.json',
        '/apps/nestjs-schematics/tsconfig.app.json',
        '/apps/_project/tsconfig.app.json',
        '/apps/_project/src/main.ts',
        '/apps/_project/src/_project.controller.spec.ts',
        '/apps/_project/src/_project.controller.ts',
        '/apps/_project/src/_project.module.ts',
        '/apps/_project/src/_project.service.ts',
        '/apps/_project/test/app.e2e-spec.ts',
        '/apps/_project/test/jest-e2e.json',
      ].sort(),
    );
  });
  it('should manage javascript files', async () => {
    const options: SubAppOptions = {
      name: 'project',
      language: 'js',
    };
    const tree: UnitTestTree = await runner.runSchematic('sub-app', options);

    const files: string[] = tree.files;
    expect(files.sort()).toEqual(
      [
        '/nest-cli.json',
        '/apps/nestjs-schematics/.babelrc',
        '/apps/nestjs-schematics/index.js',
        '/apps/nestjs-schematics/jsconfig.json',
        '/apps/project/.babelrc',
        '/apps/project/index.js',
        '/apps/project/jsconfig.json',
        '/apps/project/src/app.controller.js',
        '/apps/project/src/app.controller.spec.js',
        '/apps/project/src/app.module.js',
        '/apps/project/src/app.service.js',
        '/apps/project/src/main.js',
        '/apps/project/test/app.e2e-spec.js',
        '/apps/project/test/jest-e2e.json',
      ].sort(),
    );
  });
  it('should generate spec files with custom suffix', async () => {
    const options: SubAppOptions = {
      name: 'project',
      specFileSuffix: 'test',
    };
    const tree: UnitTestTree = await runner.runSchematic('sub-app', options);

    const files: string[] = tree.files;
    expect(files.sort()).toEqual(
      [
        '/nest-cli.json',
        '/apps/nestjs-schematics/tsconfig.app.json',
        '/apps/project/tsconfig.app.json',
        '/apps/project/src/main.ts',
        '/apps/project/src/project.controller.test.ts',
        '/apps/project/src/project.controller.ts',
        '/apps/project/src/project.module.ts',
        '/apps/project/src/project.service.ts',
        '/apps/project/test/jest-e2e.json',
        '/apps/project/test/app.e2e-test.ts',
      ].sort(),
    );
  });

  it('should set rspack as default builder in nest-cli.json', async () => {
    const options: SubAppOptions = {
      name: 'project',
    };
    const tree: UnitTestTree = await runner.runSchematic('sub-app', options);

    const config = readJson(tree, '/nest-cli.json');
    expect(config['compilerOptions']['builder']).toEqual('rspack');
  });

  it('should add the rspack builder packages to devDependencies', async () => {
    const options: SubAppOptions = {
      name: 'project',
    };

    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create('/package.json', `{"name": "test", "version": "1.0.0"}`);

    const messages: string[] = [];
    const subscription = runner.logger.subscribe((entry) =>
      messages.push(entry.message),
    );
    try {
      tree = await runner.runSchematic('sub-app', options, tree);
    } finally {
      subscription.unsubscribe();
    }

    expect(readJson(tree, '/package.json')['devDependencies']).toEqual({
      '@rspack/core': '^2.1.10',
      'fork-ts-checker-webpack-plugin': '^9.1.0',
      'tsconfig-paths-webpack-plugin': '^4.2.0',
      'webpack-node-externals': '^3.0.0',
    });
    expect(runner.tasks).toEqual([
      expect.objectContaining({
        name: 'node-package',
        options: expect.objectContaining({ packageManager: undefined }),
      }),
    ]);
    expect(messages).toContain(
      'Added @rspack/core, fork-ts-checker-webpack-plugin, tsconfig-paths-webpack-plugin and webpack-node-externals for the rspack builder; running "npm install"',
    );
  });

  it('should install the rspack builder packages with the project package manager', async () => {
    const options: SubAppOptions = {
      name: 'project',
    };

    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create('/package.json', `{"name": "test", "version": "1.0.0"}`);
    tree.create('/bun.lock', '');

    tree = await runner.runSchematic('sub-app', options, tree);

    expect(runner.tasks).toEqual([
      expect.objectContaining({
        name: 'node-package',
        options: expect.objectContaining({ packageManager: 'bun' }),
      }),
    ]);
  });

  it('should not add the rspack builder packages to a javascript project', async () => {
    const options: SubAppOptions = {
      name: 'project',
    };

    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create('/package.json', `{"name": "test", "version": "1.0.0"}`);
    tree.create('/nest-cli.json', JSON.stringify({ language: 'js' }));

    tree = await runner.runSchematic('sub-app', options, tree);

    expect(
      readJson(tree, '/nest-cli.json')['compilerOptions']['builder'],
    ).toEqual('rspack');
    expect(readJson(tree, '/package.json')['devDependencies']).toBeUndefined();
    expect(runner.tasks).toEqual([]);
  });

  it('should convert tsconfig.json to solution-style with project references', async () => {
    const options: SubAppOptions = {
      name: 'project',
    };

    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/tsconfig.json',
      JSON.stringify({
        compilerOptions: {
          baseUrl: './',
          paths: { '@app/*': ['src/*'] },
          target: 'ES2023',
        },
        include: ['src'],
      }),
    );

    tree = await runner.runSchematic('sub-app', options, tree);

    const tsconfig = readJson(tree, '/tsconfig.json');
    // Should be converted to solution-style
    expect(tsconfig['files']).toEqual([]);
    expect(tsconfig['include']).toBeUndefined();
    expect(tsconfig['exclude']).toBeUndefined();
    // baseUrl should be removed, while paths (e.g. library aliases) survive
    expect(tsconfig['compilerOptions']['baseUrl']).toBeUndefined();
    expect(tsconfig['compilerOptions']['paths']).toEqual({
      '@app/*': ['src/*'],
    });
    // Other compiler options should be preserved
    expect(tsconfig['compilerOptions']['target']).toEqual('ES2023');
    // Should have references to both apps
    expect(tsconfig['references']).toEqual([
      { path: './apps/nestjs-schematics/tsconfig.app.json' },
      { path: './apps/project/tsconfig.app.json' },
      { path: './tsconfig.spec.json' },
    ]);
  });

  it('should root tsconfig.json at the workspace once the source folder moves', async () => {
    const rootDirAfter = async (rootDir: string) => {
      let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create(
        '/tsconfig.json',
        JSON.stringify({ compilerOptions: { rootDir }, include: ['src'] }),
      );
      tree = await runner.runSchematic(
        'sub-app',
        { name: 'project' } as SubAppOptions,
        tree,
      );
      return readJson(tree, '/tsconfig.json')['compilerOptions']['rootDir'];
    };

    // What `nest new --minimal` writes.
    expect(await rootDirAfter('./src')).toEqual('.');
    expect(await rootDirAfter('src')).toEqual('.');
    expect(await rootDirAfter('.')).toEqual('.');
    expect(await rootDirAfter('./source')).toEqual('./source');
  });

  it('should lint the moved apps and the libraries', async () => {
    const lint = async (script: string) => {
      let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create(
        '/package.json',
        JSON.stringify({ scripts: { lint: script } }),
      );
      tree = await runner.runSchematic(
        'sub-app',
        { name: 'project' } as SubAppOptions,
        tree,
      );
      return readJson(tree, '/package.json')['scripts']['lint'];
    };

    expect(await lint('oxlint --type-aware src/ test/')).toEqual(
      'oxlint --type-aware apps/ libs/',
    );
    expect(await lint('oxlint --type-aware src/ test/ libs/')).toEqual(
      'oxlint --type-aware apps/ libs/',
    );
    expect(await lint('eslint "{src,apps,libs,test}/**/*.ts"')).toEqual(
      'eslint "{src,apps,libs,test}/**/*.ts"',
    );
    // A project created with --skip-tests lints `src/` only.
    expect(await lint('oxlint --type-aware src/')).toEqual(
      'oxlint --type-aware apps/ libs/',
    );
    expect(await lint('oxlint --type-aware src/ libs/')).toEqual(
      'oxlint --type-aware apps/ libs/',
    );
    // A path that only ends in `src/` names another folder.
    expect(await lint('oxlint --type-aware apps/api/src/')).toEqual(
      'oxlint --type-aware apps/api/src/',
    );
  });

  it('should give spec files and libraries a tsconfig of their own', async () => {
    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/tsconfig.json',
      JSON.stringify({ compilerOptions: { experimentalDecorators: true } }),
    );

    tree = await runner.runSchematic(
      'sub-app',
      { name: 'project' } as SubAppOptions,
      tree,
    );

    expect(readJson(tree, '/tsconfig.spec.json')).toEqual({
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true },
      include: ['apps/**/*', 'libs/**/*'],
    });
  });

  it('should keep the spec tsconfig reference after every project', async () => {
    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/tsconfig.json',
      JSON.stringify({ compilerOptions: { experimentalDecorators: true } }),
    );

    tree = await runner.runSchematic(
      'sub-app',
      { name: 'one' } as SubAppOptions,
      tree,
    );
    tree = await runner.runSchematic(
      'sub-app',
      { name: 'two' } as SubAppOptions,
      tree,
    );

    const references = readJson(tree, '/tsconfig.json').references.map(
      (ref: { path: string }) => ref.path,
    );
    expect(references.at(-1)).toBe('./tsconfig.spec.json');
    expect(references.filter((ref: string) => ref.includes('spec'))).toEqual([
      './tsconfig.spec.json',
    ]);
    expect(references).toContain('./apps/two/tsconfig.app.json');
  });

  it('should add project reference when adding sub-app to existing monorepo', async () => {
    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/nest-cli.json',
      JSON.stringify({ monorepo: true, projects: {} }),
    );
    tree.create(
      '/tsconfig.json',
      JSON.stringify({
        compilerOptions: {},
        files: [],
        references: [{ path: './apps/existing-app/tsconfig.app.json' }],
      }),
    );

    tree = await runner.runSchematic(
      'sub-app',
      { name: 'new-app' } as SubAppOptions,
      tree,
    );

    const tsconfig = readJson(tree, '/tsconfig.json');
    expect(tsconfig['references']).toEqual([
      { path: './apps/existing-app/tsconfig.app.json' },
      { path: './apps/nestjs-schematics/tsconfig.app.json' },
      { path: './apps/new-app/tsconfig.app.json' },
      { path: './tsconfig.spec.json' },
    ]);
  });

  it('should sort sub-app names in nest-cli.json', async () => {
    const options: SubAppOptions[] = [
      {
        name: 'c',
        language: 'ts',
      },
      {
        name: 'a',
        language: 'ts',
      },
      {
        name: 'b',
        language: 'ts',
      },
    ];

    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create('/nest-cli.json', `{"monorepo": true, "projects": {}}`);

    for (const o of options) {
      tree = await runner.runSchematic('sub-app', o, tree);
    }

    const config = readJson(tree, '/nest-cli.json');
    expect(Object.keys(config['projects'])).toEqual(['a', 'b', 'c']); // Sorted
  });

  it('should update .nest-cli.json when it is the config file in use', async () => {
    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/.nest-cli.json',
      JSON.stringify({ compilerOptions: { deleteOutDir: true } }),
    );

    tree = await runner.runSchematic(
      'sub-app',
      { name: 'project' } as SubAppOptions,
      tree,
    );

    expect(tree.exists('/nest-cli.json')).toBe(false);
    const config = readJson(tree, '/.nest-cli.json');
    expect(config['monorepo']).toBe(true);
    expect(config['compilerOptions']['deleteOutDir']).toBe(true);
    expect(config['projects']['project']['root']).toEqual('apps/project');
  });

  it('should detect a monorepo declared in .nest-cli.json', async () => {
    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/.nest-cli.json',
      JSON.stringify({ monorepo: true, projects: {} }),
    );

    tree = await runner.runSchematic(
      'sub-app',
      { name: 'project' } as SubAppOptions,
      tree,
    );

    // The workspace files are generated only on conversion to a monorepo.
    expect(tree.exists('/apps/nestjs-schematics/tsconfig.app.json')).toBe(
      false,
    );
    expect(tree.exists('/nest-cli.json')).toBe(false);
    expect(Object.keys(readJson(tree, '/.nest-cli.json')['projects'])).toEqual([
      'project',
    ]);
  });

  describe('when the original application has its own source root', () => {
    const convert = async (options: Partial<SubAppOptions> = {}) => {
      const tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create('/nest-cli.json', JSON.stringify({ sourceRoot: 'source' }));

      return runner.runSchematic(
        'sub-app',
        { name: 'project', sourceRoot: 'source', ...options } as SubAppOptions,
        tree,
      );
    };

    it('should keep it in the project of that application', async () => {
      const config = readJson(await convert(), '/nest-cli.json');

      expect(config['sourceRoot']).toEqual('apps/nestjs-schematics/source');
      expect(config['projects']['nestjs-schematics']['sourceRoot']).toEqual(
        'apps/nestjs-schematics/source',
      );
      expect(config['projects']['project']['sourceRoot']).toEqual(
        'apps/project/src',
      );
    });

    it('should include it in the tsconfig of that application', async () => {
      const tree = await convert();

      expect(
        readJson(tree, '/apps/nestjs-schematics/tsconfig.app.json')['include'],
      ).toEqual(['source/**/*']);
      expect(
        readJson(tree, '/apps/project/tsconfig.app.json')['include'],
      ).toEqual(['src/**/*']);
    });

    it('should load its entry file in a JavaScript workspace', async () => {
      const tree = await convert({ language: 'js' });

      expect(tree.readContent('/apps/nestjs-schematics/index.js')).toContain(
        "require('./source/main');",
      );
    });

    it('should not include only the base directory the CLI generates into', async () => {
      const tree = new UnitTestTree(new EmptyTree());
      tree.create('/nest-cli.json', JSON.stringify({ sourceRoot: 'src' }));

      const converted = await runner.runSchematic(
        'sub-app',
        { name: 'project', sourceRoot: 'src/modules' } as SubAppOptions,
        tree,
      );

      expect(
        readJson(converted, '/apps/nestjs-schematics/tsconfig.app.json')[
          'include'
        ],
      ).toEqual(['src/**/*']);
    });
  });

  it.each(['/.nestcli.json', '/nest.json'])(
    'should not register the application in %s, which the CLI ignores',
    async (legacyPath) => {
      const legacyContent = JSON.stringify({ sourceRoot: 'source' });

      let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create(legacyPath, legacyContent);

      tree = await runner.runSchematic(
        'sub-app',
        { name: 'project' } as SubAppOptions,
        tree,
      );

      const config = readJson(tree, '/nest-cli.json');
      expect(config['monorepo']).toBe(true);
      expect(config['projects']['project']['root']).toEqual('apps/project');
      expect(tree.readContent(legacyPath)).toEqual(legacyContent);
    },
  );

  it.each(['.nestcli.json', 'nest.json'])(
    'should warn that %s is ignored when it creates nest-cli.json',
    async (legacyFile) => {
      const tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create(`/${legacyFile}`, JSON.stringify({ sourceRoot: 'source' }));

      const warnings = await runAndCollectWarnings(
        { name: 'project' } as SubAppOptions,
        tree,
      );

      expect(warnings).toEqual([
        `The Nest CLI does not load "${legacyFile}", so this schematic ignores it. Move its configuration to "nest-cli.json".`,
      ]);
    },
  );

  it.each(['.nestcli.json', 'nest.json'])(
    'should not warn about %s when nest-cli.json exists',
    async (legacyFile) => {
      const tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create('/nest-cli.json', JSON.stringify({ sourceRoot: 'src' }));
      tree.create(`/${legacyFile}`, JSON.stringify({ sourceRoot: 'source' }));

      const warnings = await runAndCollectWarnings(
        { name: 'project' } as SubAppOptions,
        tree,
      );

      expect(warnings).toEqual([]);
    },
  );

  it.each(['.nestcli.json', 'nest.json'])(
    'should not warn about %s when .nest-cli.json exists',
    async (legacyFile) => {
      const tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create('/.nest-cli.json', JSON.stringify({ sourceRoot: 'src' }));
      tree.create(`/${legacyFile}`, JSON.stringify({ sourceRoot: 'source' }));

      const warnings = await runAndCollectWarnings(
        { name: 'project' } as SubAppOptions,
        tree,
      );

      expect(warnings).toEqual([]);
    },
  );

  it.each(['.nestcli.json', 'nest.json'])(
    'should warn that %s is ignored even when the workspace files exist already',
    async (legacyFile) => {
      const tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create(
        `/${legacyFile}`,
        JSON.stringify({ monorepo: true, projects: {} }),
      );
      tree.create('/apps/nestjs-schematics/tsconfig.app.json', '{}');
      const warnings: string[] = [];

      await expect(
        runAndCollectWarnings(
          { name: 'project' } as SubAppOptions,
          tree,
          warnings,
        ),
      ).rejects.toThrow('A merge conflicted on path');
      expect(warnings).toEqual([
        `The Nest CLI does not load "${legacyFile}", so this schematic ignores it. Move its configuration to "nest-cli.json".`,
      ]);
    },
  );

  describe('the test files of the app', () => {
    const runInWorkspace = async (
      packageJson: Record<string, unknown>,
      options: Partial<SubAppOptions> = {},
      rootFiles: string[] = [],
    ) => {
      let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
      tree.create('/package.json', JSON.stringify(packageJson));
      tree.create('/tsconfig.json', JSON.stringify({ compilerOptions: {} }));
      for (const file of rootFiles) {
        tree.create(`/${file}`, 'export default {};');
      }
      tree = await runner.runSchematic(
        'sub-app',
        { name: 'project', ...options },
        tree,
      );
      return tree;
    };
    const testFiles = (tree: UnitTestTree) =>
      tree.files
        .filter(
          (file) =>
            file.startsWith('/apps/project/test/') ||
            file.endsWith('.controller.spec.ts'),
        )
        .sort();
    // What `nest new --minimal` writes: no test runner, no `@nestjs/testing`.
    const minimalPackageJson = {
      name: 'test',
      type: 'module',
      scripts: {
        build: 'nest build',
        start: 'nest start',
        'start:dev': 'nest start --watch',
        'start:prod': 'node dist/main',
      },
      devDependencies: {
        '@nestjs/cli': '^12.0.0',
        '@nestjs/schematics': '^12.0.0',
        typescript: '^6.0.2',
      },
    };

    it('should leave out the Jest e2e config in a workspace that tests with Vitest', async () => {
      const tree = await runInWorkspace({
        name: 'test',
        type: 'module',
        scripts: {
          test: 'vitest run',
          'test:e2e': 'vitest run --config ./vitest.config.e2e.ts',
        },
        devDependencies: { vitest: '^4.1.2' },
      });

      expect(testFiles(tree)).toEqual([
        '/apps/project/src/project.controller.spec.ts',
        '/apps/project/test/app.e2e-spec.ts',
      ]);
    });

    it('should recognize Vitest from its config file', async () => {
      const tree = await runInWorkspace({ name: 'test', type: 'module' }, {}, [
        'vitest.config.ts',
      ]);

      expect(testFiles(tree)).toEqual([
        '/apps/project/src/project.controller.spec.ts',
        '/apps/project/test/app.e2e-spec.ts',
      ]);
    });

    it('should include the Jest e2e config in a workspace that tests with Jest', async () => {
      const tree = await runInWorkspace({
        name: 'test',
        scripts: {
          'test:e2e':
            'node --experimental-vm-modules ./node_modules/jest/bin/jest.js --config ./test/jest-e2e.json',
        },
        devDependencies: { jest: '^30.0.0' },
        jest: { rootDir: 'src', roots: ['<rootDir>/src/'] },
      });

      expect(testFiles(tree)).toEqual([
        '/apps/project/src/project.controller.spec.ts',
        '/apps/project/test/app.e2e-spec.ts',
        '/apps/project/test/jest-e2e.json',
      ]);
      expect(readJson(tree, '/package.json')['jest']).toEqual({
        rootDir: '.',
        roots: ['<rootDir>/apps/'],
        coverageDirectory: './coverage',
      });
      expect(readJson(tree, '/package.json')['scripts']['test:e2e']).toEqual(
        'node --experimental-vm-modules ./node_modules/jest/bin/jest.js --projects "./apps/nestjs-schematics/test/jest-e2e.json" "./apps/project/test/jest-e2e.json"',
      );
    });

    it('should recognize Jest from its config file', async () => {
      const tree = await runInWorkspace({ name: 'test' }, {}, [
        'jest.config.ts',
      ]);

      expect(testFiles(tree)).toContain('/apps/project/test/jest-e2e.json');
    });

    it('should include the Jest e2e config in a workspace that uses both runners', async () => {
      const tree = await runInWorkspace({
        name: 'test',
        devDependencies: { jest: '^30.0.0', vitest: '^4.1.2' },
      });

      expect(testFiles(tree)).toContain('/apps/project/test/jest-e2e.json');
    });

    it('should generate none in a workspace without a test runner', async () => {
      const tree = await runInWorkspace(minimalPackageJson);

      expect(testFiles(tree)).toEqual([]);
      expect(tree.files.filter((file) => file.includes('spec'))).toEqual([
        '/tsconfig.spec.json',
      ]);
    });

    it('should not add Jest options to a package.json without a test runner', async () => {
      const tree = await runInWorkspace(minimalPackageJson);

      const packageJson = readJson(tree, '/package.json');
      expect(packageJson['jest']).toBeUndefined();
      expect(packageJson['scripts']).toEqual({
        ...minimalPackageJson.scripts,
        'start:prod': 'node dist/apps/nestjs-schematics/main',
      });
    });

    it('should generate the spec files without the Jest e2e config when asked for them in a workspace without a test runner', async () => {
      const tree = await runInWorkspace(minimalPackageJson, { spec: true });

      expect(testFiles(tree)).toEqual([
        '/apps/project/src/project.controller.spec.ts',
        '/apps/project/test/app.e2e-spec.ts',
      ]);
    });

    it('should generate none when spec files are turned off', async () => {
      const tree = await runInWorkspace(
        { name: 'test', devDependencies: { jest: '^30.0.0' } },
        { spec: false },
      );

      expect(testFiles(tree)).toEqual([]);
    });

    it('should not name a missing e2e config in the Jest e2e script when spec files are turned off', async () => {
      const jestCommand =
        'node --experimental-vm-modules ./node_modules/jest/bin/jest.js';
      const e2eScriptAfter = async (testE2e: string) => {
        const tree = await runInWorkspace(
          {
            name: 'test',
            scripts: { 'test:e2e': testE2e },
            devDependencies: { jest: '^30.0.0' },
          },
          { spec: false },
        );
        return readJson(tree, '/package.json')['scripts']['test:e2e'];
      };

      expect(
        await e2eScriptAfter(`${jestCommand} --config ./test/jest-e2e.json`),
      ).toEqual(
        `${jestCommand} --projects "./apps/nestjs-schematics/test/jest-e2e.json"`,
      );
      expect(
        await e2eScriptAfter(
          `${jestCommand} --projects "./apps/nestjs-schematics/test/jest-e2e.json"`,
        ),
      ).toEqual(
        `${jestCommand} --projects "./apps/nestjs-schematics/test/jest-e2e.json"`,
      );
    });

    it('should generate no JavaScript spec files when they are turned off', async () => {
      const tree = await runInWorkspace(
        { name: 'test', devDependencies: { jest: '^30.0.0' } },
        { spec: false, language: 'js' },
      );

      expect(
        tree.files.filter((file) => file.startsWith('/apps/project/')).sort(),
      ).toEqual([
        '/apps/project/.babelrc',
        '/apps/project/index.js',
        '/apps/project/jsconfig.json',
        '/apps/project/src/app.controller.js',
        '/apps/project/src/app.module.js',
        '/apps/project/src/app.service.js',
        '/apps/project/src/main.js',
      ]);
    });
  });

  it('should read the PORT environment variable in main.ts', async () => {
    const tsTree: UnitTestTree = await runner.runSchematic('sub-app', {
      name: 'project',
    });
    expect(tsTree.readContent('/apps/project/src/main.ts')).toContain(
      'await app.listen(process.env.PORT ?? 3000);',
    );

    const jsTree: UnitTestTree = await runner.runSchematic('sub-app', {
      name: 'project',
      language: 'js',
    });
    expect(jsTree.readContent('/apps/project/src/main.js')).toContain(
      'await app.listen(process.env.PORT || 3000);',
    );
  });

  it('should generate files with .js imports for ESM projects', async () => {
    let tree: UnitTestTree = new UnitTestTree(new EmptyTree());
    tree.create(
      '/package.json',
      JSON.stringify({
        name: 'test',
        type: 'module',
        devDependencies: { vitest: '^4.1.2' },
      }),
    );
    tree.create('/tsconfig.json', JSON.stringify({ compilerOptions: {} }));

    const options: SubAppOptions = { name: 'project' };
    tree = await runner.runSchematic('sub-app', options, tree);

    // Spec file should have .js imports
    const specContent = tree.readContent(
      '/apps/project/src/project.controller.spec.ts',
    );
    expect(specContent).toContain(
      "import { ProjectController } from './project.controller.js'",
    );
    expect(specContent).toContain(
      "import { ProjectService } from './project.service.js'",
    );

    // Non-spec files should have .js imports
    const moduleContent = tree.readContent(
      '/apps/project/src/project.module.ts',
    );
    expect(moduleContent).toContain(
      "import { ProjectController } from './project.controller.js'",
    );
    expect(moduleContent).toContain(
      "import { ProjectService } from './project.service.js'",
    );

    const controllerContent = tree.readContent(
      '/apps/project/src/project.controller.ts',
    );
    expect(controllerContent).toContain(
      "import { ProjectService } from './project.service.js'",
    );

    const mainContent = tree.readContent('/apps/project/src/main.ts');
    expect(mainContent).toContain(
      "import { ProjectModule } from './project.module.js'",
    );
  });
});
