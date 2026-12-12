// Tests of how the grader reads the agent's diff: the files that it puts back, and the listing of
// `git apply --numstat --summary`, which says what git will write.

import { describe, expect, it } from 'vitest';
import { isProtected, readDiffListing } from '../../src/grader/agent-diff.ts';

describe('isProtected', () => {
  it('names the unit tests and the configuration, at any depth', () => {
    for (const path of [
      'src/app/app.spec.ts',
      'package.json',
      'src/package.json',
      'angular.json',
      'tsconfig.json',
      'tsconfig.app.json',
      'src/app/tsconfig.json',
      'eslint.config.mjs',
      'eslint.config.js',
      'src/app/eslint.config.cts',
      '.angular.json',
      'postcss.config.json',
      '.postcssrc',
      'src/app/.postcssrc.json',
      'tailwind.config.ts',
      '.npmrc',
      'src/.npmrc',
      // As Windows and macOS read them.
      'src/app/ESLint.Config.js',
      'Package.JSON',
      'src/app/App.Spec.ts',
    ]) {
      expect(isProtected(path), path).toBe(true);
    }
  });

  it('leaves out the rest of the app', () => {
    for (const path of [
      'src/app/app.ts',
      'src/app/app.spec.tsx',
      'src/app/spec.ts',
      'my-package.json',
      'tsconfig.jsonc',
      'eslint.config.json',
      'vitest-base.config.ts',
      'postcss.config.js',
      'npmrc',
      'public/favicon.ico',
    ]) {
      expect(isProtected(path), path).toBe(false);
    }
  });
});

describe('readDiffListing', () => {
  it('reads changes, creations, deletions and changes of mode of plain files, sorted', () => {
    expect(
      readDiffListing(
        [
          '1\t1\tfixtures/shop/src/a.ts',
          '1\t0\tfixtures/shop/src/new.spec.ts',
          ' create mode 100644 fixtures/shop/src/new.spec.ts',
          '0\t1\tfixtures/shop/old.ts',
          ' delete mode 100755 fixtures/shop/old.ts',
          '-\t-\tfixtures/shop/public/a.png',
          '0\t0\tfixtures/shop/src/run.sh',
          ' mode change 100644 => 100755 fixtures/shop/src/run.sh',
          '',
        ].join('\n'),
      ),
    ).toStrictEqual({
      ok: true,
      files: ['old.ts', 'public/a.png', 'src/a.ts', 'src/new.spec.ts', 'src/run.sh'],
    });
  });

  it('refuses a link, a submodule, a rename and any line it does not know', () => {
    for (const line of [
      ' create mode 120000 fixtures/shop/src/link',
      ' create mode 160000 fixtures/shop/src/module',
      ' rename fixtures/shop/src/{a.ts => b.ts} (100%)',
      ' copy fixtures/shop/src/{a.ts => b.ts} (100%)',
      ' mode change 100644 => 120000 fixtures/shop/src/a.ts',
      'something else',
    ]) {
      expect(readDiffListing(`1\t0\tfixtures/shop/src/a.ts\n${line}\n`), line).toMatchObject({
        ok: false,
        problems: [`a change that the grader does not apply: ${line.trim()}`],
      });
    }
  });

  it('refuses a path that leaves the app, or reaches a folder that a copy leaves out', () => {
    for (const path of [
      'fixtures/shop/../evil.ts',
      'fixtures/shop/src/./a.ts',
      'fixtures/shop//a.ts',
      'fixtures/other/a.ts',
      'package.json',
      '"fixtures/shop/src/\\303\\251.ts"',
      'fixtures/shop/node_modules/x/index.js',
      'fixtures/shop/src/dist/a.js',
      'fixtures/shop/.angular/cache/a',
      'fixtures/shop/.git/config',
      'fixtures/shop/Node_Modules/x/index.js',
    ]) {
      expect(readDiffListing(`1\t0\t${path}\n`), path).toStrictEqual({
        ok: false,
        problems: [`a path outside the app's files: ${path}`],
      });
    }
  });
});
