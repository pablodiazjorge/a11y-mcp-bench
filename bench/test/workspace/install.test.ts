// Tests of the study's install, with a stand-in for npm that installs each package of the lockfile
// it finds, so that nothing is downloaded; the real install runs in `real.test.ts`.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installApp, NPM_CI, npmCommand, type Npm } from '../../src/workspace/install.ts';
import { tree } from '../defects/fixtures.ts';

const MANIFEST = '{ "name": "shop", "version": "0.0.0", "devDependencies": { "cli": "1.0.0" } }\n';

const LOCKFILE = {
  name: 'repo',
  lockfileVersion: 3,
  requires: true,
  packages: {
    '': { name: 'repo', workspaces: ['fixtures/shop'] },
    'fixtures/shop': { version: '0.0.0', devDependencies: { cli: '1.0.0' } },
    'node_modules/shop': { resolved: 'fixtures/shop', link: true },
    'node_modules/cli': { version: '1.0.0', resolved: 'https://registry.npmjs.org/cli' },
    'node_modules/server-only': { version: '3.0.0' },
  },
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A repository with the app's `package.json` and the root lockfile. */
function repository(): string {
  const { root, remove } = tree({
    'package-lock.json': JSON.stringify(LOCKFILE),
    'fixtures/shop/package.json': MANIFEST,
  });
  cleanups.push(remove);
  return root;
}

/** A missing folder under the system's temporary folder. */
function folder(): string {
  const parent = realpathSync.native(mkdtempSync(join(tmpdir(), 'install-')));
  cleanups.push(() => {
    rmSync(parent, { recursive: true, force: true });
  });
  return join(parent, 'install');
}

/**
 * A stand-in for npm that installs each package of the lockfile in its folder, at `versions[name]`
 * when given, then runs `after` on the folder, and records its calls.
 */
function fakeNpm(
  versions: Record<string, string> = {},
  ok = true,
  after: (cwd: string) => void = () => undefined,
) {
  const calls: { args: readonly string[]; cwd: string }[] = [];
  const npm: Npm = (args, cwd) => {
    calls.push({ args, cwd });
    after(cwd);
    const lock = JSON.parse(readFileSync(join(cwd, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, { version?: string }>;
    };
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (path === '') continue;
      const name = path.slice('node_modules/'.length);
      if (versions[name] === 'none') continue;
      const file = join(cwd, path, 'package.json');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ version: versions[name] ?? entry.version }));
    }
    return Promise.resolve({ ok, output: ok ? 'added 1 package' : 'npm error code E404' });
  };
  return { npm, calls };
}

describe('installApp', () => {
  it("writes the app's package.json and lockfile, runs npm ci, and checks what it installed", async () => {
    const { npm, calls } = fakeNpm();
    const target = await installApp(repository(), folder(), npm);
    expect(calls).toEqual([{ args: NPM_CI, cwd: target }]);
    expect(readFileSync(join(target, 'package.json'), 'utf8')).toBe(MANIFEST);
    const lock = JSON.parse(readFileSync(join(target, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, unknown>;
    };
    expect(Object.keys(lock.packages)).toEqual(['', 'node_modules/cli']);
    expect(NPM_CI).toContain('--ignore-scripts');
  });

  it('refuses a folder inside the repository or not empty, before it runs npm', async () => {
    const { npm, calls } = fakeNpm();
    const root = repository();
    await expect(installApp(root, join(root, 'install'), npm)).rejects.toThrow(
      'is inside the repository',
    );
    const full = folder();
    mkdirSync(full);
    writeFileSync(join(full, 'left'), '');
    await expect(installApp(root, full, npm)).rejects.toThrow('is not empty');
    expect(calls).toEqual([]);
  });

  it('fails when npm fails, or installs another version or nothing for a package the app pins', async () => {
    await expect(installApp(repository(), folder(), fakeNpm({}, false).npm)).rejects.toThrow(
      /npm ci failed in .*:\nnpm error code E404/,
    );
    await expect(installApp(repository(), folder(), fakeNpm({ cli: '1.0.1' }).npm)).rejects.toThrow(
      'the install holds 1.0.1 for cli, not 1.0.0',
    );
    await expect(installApp(repository(), folder(), fakeNpm({ cli: 'none' }).npm)).rejects.toThrow(
      'the install holds nothing for cli, not 1.0.0',
    );
  });

  it('refuses links among the packages that lead out of them, or that a copy would not keep', async () => {
    const root = repository();
    // A link back to the repository, and one with an absolute target that stays among the
    // packages, which in a copy would still lead to the install.
    const out = (cwd: string) => {
      mkdirSync(join(cwd, 'node_modules'), { recursive: true });
      symlinkSync(root, join(cwd, 'node_modules', 'back'), 'junction');
    };
    await expect(installApp(root, folder(), fakeNpm({}, true, out).npm)).rejects.toThrow(
      /links in .*node_modules are absolute or lead out of it: back$/,
    );
    const absolute = (cwd: string) => {
      mkdirSync(join(cwd, 'node_modules', 'inner'), { recursive: true });
      symlinkSync(
        join(cwd, 'node_modules', 'inner'),
        join(cwd, 'node_modules', 'same'),
        'junction',
      );
    };
    await expect(installApp(root, folder(), fakeNpm({}, true, absolute).npm)).rejects.toThrow(
      /are absolute or lead out of it: same$/,
    );
  });

  it.skipIf(process.platform === 'win32')(
    'accepts a relative link that stays among the packages, as npm writes them outside Windows',
    async () => {
      const relativeLink = (cwd: string) => {
        mkdirSync(join(cwd, 'node_modules', '.bin'), { recursive: true });
        symlinkSync('../cli/package.json', join(cwd, 'node_modules', '.bin', 'cli'));
      };
      await expect(
        installApp(repository(), folder(), fakeNpm({}, true, relativeLink).npm),
      ).resolves.toBeTruthy();
    },
  );
});

describe('npmCommand', () => {
  it('runs the npm that started this process, with the same Node, or npm itself outside Windows', () => {
    const script = join('npm', 'bin', 'npm-cli.js');
    expect(npmCommand({ npm_execpath: script }, 'win32')).toEqual([process.execPath, [script]]);
    expect(npmCommand({ npm_execpath: script }, 'linux')).toEqual([process.execPath, [script]]);
    expect(npmCommand({}, 'linux')).toEqual(['npm', []]);
    expect(() => npmCommand({}, 'win32')).toThrow('start the harness with `npm run`');
  });

  it('refuses a script that is not npm, such as npx, and falls back to npm outside Windows', () => {
    for (const other of [join('npm', 'bin', 'npx-cli.js'), 'npm-cli.cjs', '/usr/bin/pnpm']) {
      expect(npmCommand({ npm_execpath: other }, 'linux'), other).toEqual(['npm', []]);
      expect(() => npmCommand({ npm_execpath: other }, 'win32'), other).toThrow(
        'start the harness with `npm run`',
      );
    }
  });
});
