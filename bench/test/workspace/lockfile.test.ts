// Tests of the app's own lockfile: which entries of the root lockfile it keeps, how it finds each
// package as Node would, and when it refuses. The last test derives it from the repository's
// lockfile.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appLockfile } from '../../src/workspace/lockfile.ts';
import { ROOT } from '../defects/fixtures.ts';

const APP = 'fixtures/shop';

/** An entry of a package from the registry, with `fields`. */
function registry(version: string, fields: Record<string, unknown> = {}) {
  return {
    version,
    resolved: `https://registry.npmjs.org/x/-/x-${version}.tgz`,
    integrity: `sha512-${version}`,
    ...fields,
  };
}

const manifest = {
  name: 'shop',
  version: '0.0.0',
  dependencies: { core: '2.0.0' },
  devDependencies: { cli: '1.0.0' },
};

/** `lockfile()` without the entry at `path`. */
function without(path: string) {
  const lock = lockfile();
  const packages: Record<string, unknown> = { ...lock.packages };
  delete packages[path];
  return { ...lock, packages };
}

/** A root lockfile whose app is `manifest`, with `packages` besides the root and the app. */
function lockfile(packages: Record<string, unknown> = {}) {
  return {
    name: 'repo',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'repo', workspaces: [APP, 'server'], devDependencies: { tool: '1.0.0' } },
      [APP]: {
        version: '0.0.0',
        license: 'MIT',
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies,
      },
      server: { version: '1.0.0', dependencies: { core: '1.0.0' } },
      'node_modules/shop': { resolved: APP, link: true },
      'node_modules/server': { resolved: 'server', link: true },
      'node_modules/tool': registry('1.0.0', { dev: true }),
      'node_modules/cli': registry('1.0.0', {
        dev: true,
        dependencies: { helper: '^1.0.0', core: '^2.0.0' },
        optionalDependencies: { 'native-other-os': '1.0.0', 'native-missing': '1.0.0' },
        peerDependencies: { typescript: '*', 'peer-missing': '*' },
        peerDependenciesMeta: { 'peer-missing': { optional: true } },
        devDependencies: { 'only-for-cli-tests': '1.0.0' },
      }),
      'node_modules/cli/node_modules/helper': registry('1.5.0', { dev: true }),
      'node_modules/helper': registry('0.9.0'),
      'node_modules/core': registry('2.0.0'),
      'node_modules/server/node_modules/core': registry('1.0.0'),
      'node_modules/native-other-os': registry('1.0.0', { optional: true, os: ['sunos'] }),
      'node_modules/typescript': registry('6.0.3', { dev: true, peer: true }),
      'node_modules/only-for-cli-tests': registry('1.0.0', { dev: true }),
      ...packages,
    },
  };
}

describe('appLockfile', () => {
  it('keeps the entries that the app needs, as the root lockfile has them, with the app as its root', () => {
    const root = lockfile();
    const derived = appLockfile(root, manifest, APP);
    expect(derived).toMatchObject({
      name: 'shop',
      version: '0.0.0',
      lockfileVersion: 3,
      requires: true,
    });
    expect(Object.keys(derived.packages)).toEqual([
      '',
      'node_modules/cli',
      'node_modules/cli/node_modules/helper',
      'node_modules/core',
      'node_modules/native-other-os',
      'node_modules/typescript',
    ]);
    expect(derived.packages['']).toEqual({ name: 'shop', ...root.packages[APP] });
    for (const path of Object.keys(derived.packages).filter((key) => key !== '')) {
      expect(derived.packages[path], path).toStrictEqual(
        (root.packages as Record<string, unknown>)[path],
      );
    }
  });

  it('finds a package where Node would: nested under the package that needs it first, then above', () => {
    const derived = appLockfile(
      lockfile({
        'node_modules/cli/node_modules/helper': registry('1.5.0', {
          dependencies: { deep: '1.0.0', core: '2.0.0' },
        }),
        'node_modules/cli/node_modules/deep': registry('1.0.0'),
        'node_modules/deep': registry('0.1.0'),
      }),
      manifest,
      APP,
    );
    expect(Object.keys(derived.packages)).toContain('node_modules/cli/node_modules/deep');
    expect(Object.keys(derived.packages)).not.toContain('node_modules/deep');
    expect(Object.keys(derived.packages)).not.toContain('node_modules/helper');
  });

  it('refuses a root lockfile that does not match the app, or that it cannot read', () => {
    expect(() =>
      appLockfile(lockfile(), { ...manifest, dependencies: { core: '2.0.1' } }, APP),
    ).toThrow('the dependencies of fixtures/shop/package.json differ from the root lockfile');
    expect(() => appLockfile(lockfile(), { ...manifest, devDependencies: {} }, APP)).toThrow(
      'the devDependencies of fixtures/shop/package.json differ',
    );
    expect(() => appLockfile(lockfile(), manifest, 'fixtures/other')).toThrow(
      'the root lockfile has no entry for fixtures/other',
    );
    expect(() => appLockfile({ ...lockfile(), lockfileVersion: 2 }, manifest, APP)).toThrow();
    expect(() => appLockfile(lockfile(), { name: '' }, APP)).toThrow();
  });

  it('refuses a package that the app needs and that is missing, or a link to the repository', () => {
    expect(() => appLockfile(without('node_modules/core'), manifest, APP)).toThrow(
      'fixtures/shop needs core, which the root lockfile lacks',
    );
    expect(() => appLockfile(without('node_modules/typescript'), manifest, APP)).toThrow(
      'node_modules/cli needs typescript, which the root lockfile lacks',
    );
    expect(() =>
      appLockfile(
        lockfile({ 'node_modules/core': { resolved: 'server', link: true } }),
        manifest,
        APP,
      ),
    ).toThrow(
      'node_modules/core, which fixtures/shop needs, is a link to a folder of the repository',
    );
  });

  it('refuses a root lockfile that nests a package inside the app, which it does not move', () => {
    expect(() =>
      appLockfile(lockfile({ [`${APP}/node_modules/core`]: registry('2.0.0') }), manifest, APP),
    ).toThrow('the root lockfile nests packages inside the app: fixtures/shop/node_modules/core');
  });

  it("derives the app's lockfile from the repository's, with every package that the app pins", () => {
    const root = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, { version?: string; link?: boolean }>;
    };
    const app = JSON.parse(readFileSync(join(ROOT, APP, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const derived = appLockfile(root, app, APP);
    for (const [name, version] of Object.entries({ ...app.dependencies, ...app.devDependencies })) {
      expect(derived.packages[`node_modules/${name}`]?.version, name).toBe(version);
    }
    const paths = Object.keys(derived.packages);
    expect(paths.filter((path) => derived.packages[path]?.link === true)).toEqual([]);
    for (const tool of ['dependency-cruiser', 'lighthouse', 'markdown-it']) {
      expect(paths, tool).not.toContain(`node_modules/${tool}`);
    }
    expect(paths.length).toBeLessThan(Object.keys(root.packages).length);
  });
});
