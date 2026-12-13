// Tests of the work folder, on a small repository in a temporary folder that holds everything the
// folder must not carry: build output, a cache, a git folder, the hidden suite, the defect's patch
// and its own test, and the repository's packages. The install is a stand-in, so that no package
// is installed and nothing is built; the real install and build run in `real.test.ts`.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appDigest, appFiles, applyPatch, makeCopy, removeCopy } from '../../src/defects/copy.ts';
import { buildWorkspace, checkWorkspace, FILE_TIME } from '../../src/workspace/builder.ts';
import { linksLeaving } from '../../src/workspace/folders.ts';
import { APP_FILES, defect, EXAMPLE_PATCH, tree } from '../defects/fixtures.ts';

const DEFECT = defect();
const PATCHED = 'src/app/pages/product/product-page.css';

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/**
 * Points the system's temporary folder, for each test, at a new folder of its own, so that the
 * copies that `makeCopy` makes there are this test's alone, and those of the tests of `copy.ts`,
 * which may run at the same time, theirs; the test's other folders go there too.
 */
beforeEach(() => {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'workspace-test-')));
  cleanups.push(() => {
    rmSync(folder, { recursive: true, force: true });
  });
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, folder);
});

/** A repository with the app and everything that a work folder must leave out, with `extra`. */
function repository(extra: Readonly<Record<string, string>> = {}): string {
  const { root, remove } = tree({
    ...APP_FILES,
    'fixtures/shop/package.json': '{ "name": "shop" }\n',
    'fixtures/shop/.gitignore': '/dist\n',
    'fixtures/shop/dist/shop/browser/index.html': 'a build',
    'fixtures/shop/.angular/cache/entry': 'a cache',
    'fixtures/shop/coverage/index.html': 'a coverage report',
    'fixtures/shop/.git/HEAD': 'ref: refs/heads/main\n',
    'fixtures/shop/node_modules/stale/index.js': 'an old install',
    'fixtures/shop-e2e/tests/flow.test.ts': 'the hidden suite',
    [`${DEFECT.folder}/defect.patch`]: EXAMPLE_PATCH,
    [`${DEFECT.folder}/defect.test.ts`]: 'its own hidden test',
    'fixtures/defects/ground-truth.json': '{}',
    'node_modules/sentinel': 'the repository’s packages',
    ...extra,
  });
  cleanups.push(remove);
  return root;
}

/** A stand-in for the study's install: a few packages, and no link. */
function install(): string {
  const { root, remove } = tree({
    'package.json': '{ "name": "shop" }\n',
    'node_modules/@angular/cli/bin/ng.js': 'the Angular CLI',
    'node_modules/@angular/cli/package.json': '{ "version": "22.3.0" }\n',
    'node_modules/.package-lock.json': '{}\n',
  });
  cleanups.push(remove);
  return root;
}

/** A missing work folder, in a new folder under the system's temporary folder. */
function workFolder(name = 'run'): string {
  const parent = realpathSync.native(mkdtempSync(join(tmpdir(), `${name}-`)));
  cleanups.push(() => {
    rmSync(parent, { recursive: true, force: true });
  });
  return join(parent, 'work');
}

/** The files under `folder`, by their paths from it with `/`, but those in `node_modules`. */
function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter((path) => !path.startsWith('node_modules/'))
    .sort();
}

/** The copies that `makeCopy` left in the temporary folder. */
const copies = () =>
  readdirSync(tmpdir()).filter((name) => name.startsWith('a11y-mcp-bench-defect-'));

describe('buildWorkspace', () => {
  it('copies only the app, with the defect, and the installed packages, and nothing else', async () => {
    const root = repository();
    const before = copies();
    const workspace = await buildWorkspace({
      root,
      defect: DEFECT,
      install: install(),
      work: workFolder(),
    });
    const work = workspace.folder;
    expect(files(work)).toEqual(
      [
        '.gitignore',
        'package.json',
        ...Object.keys(APP_FILES).map((path) => path.slice('fixtures/shop/'.length)),
      ].sort(),
    );
    expect(readFileSync(join(work, PATCHED), 'utf8')).toContain('opacity: 0.7;');
    expect(readdirSync(join(work, 'node_modules')).sort()).toEqual([
      '.package-lock.json',
      '@angular',
    ]);
    expect(linksLeaving(work)).toEqual([]);
    expect(work.toLowerCase()).not.toContain('fixtures');
    expect(Number.isInteger(workspace.packagesMs) && workspace.packagesMs >= 0).toBe(true);
    expect(copies()).toEqual(before);
  });

  it('copies the clean app when there is no defect, as the probe asks', async () => {
    const root = repository();
    const workspace = await buildWorkspace({
      root,
      defect: null,
      install: install(),
      work: workFolder(),
    });
    expect(readFileSync(join(workspace.folder, PATCHED), 'utf8')).not.toContain('opacity: 0.7;');
    expect(workspace.digest).toBe(workspace.cleanDigest);
  });

  it('gives every file and folder of the app one time, and the same digest as a verification', async () => {
    const root = repository();
    const workspace = await buildWorkspace({
      root,
      defect: DEFECT,
      install: install(),
      work: workFolder(),
    });
    const work = workspace.folder;
    const paths = [
      '',
      'node_modules',
      ...readdirSync(work, { recursive: true, encoding: 'utf8' }).filter(
        (path) => !path.startsWith(`node_modules${sep}`),
      ),
    ];
    for (const path of paths) {
      expect(statSync(join(work, path)).mtime.getTime(), path).toBe(FILE_TIME.getTime());
    }

    const copy = makeCopy(root);
    try {
      expect(workspace.cleanDigest).toBe(appDigest(join(copy, 'fixtures/shop')));
      await expect(
        applyPatch(copy, join(root, DEFECT.folder, 'defect.patch')),
      ).resolves.toMatchObject({ ok: true });
      expect(workspace.digest).toBe(appDigest(join(copy, 'fixtures/shop')));
      expect(workspace.digest).not.toBe(workspace.cleanDigest);
    } finally {
      removeCopy(copy);
    }
  });

  it('refuses a work folder inside the repository, not empty, or whose path names the task', async () => {
    const root = repository();
    const build = (work: string) =>
      buildWorkspace({ root, defect: DEFECT, install: install(), work });
    await expect(build(join(root, 'work'))).rejects.toThrow('is inside the repository');
    const full = workFolder();
    mkdirSync(full);
    writeFileSync(join(full, 'left'), '');
    await expect(build(full)).rejects.toThrow('is not empty');
    await expect(build(workFolder('fixtures'))).rejects.toThrow('names fixtures');
    await expect(build(workFolder(DEFECT.metadata.id))).rejects.toThrow(
      `names ${DEFECT.metadata.id}`,
    );
  });

  it('refuses an install with no packages, and a patch that does not apply, leaving no copy', async () => {
    const before = copies();
    const empty = tree({ 'package.json': '{}' });
    cleanups.push(empty.remove);
    await expect(
      buildWorkspace({
        root: repository(),
        defect: DEFECT,
        install: empty.root,
        work: workFolder(),
      }),
    ).rejects.toThrow('holds no installed packages');

    const changed = repository({ [`fixtures/shop/${PATCHED}`]: '.description {}\n' });
    const work = workFolder();
    await expect(
      buildWorkspace({ root: changed, defect: DEFECT, install: install(), work }),
    ).rejects.toThrow(`the patch of ${DEFECT.metadata.id} does not apply`);
    expect(existsSync(work)).toBe(false);
    expect(copies()).toEqual(before);
  });

  it.skipIf(process.platform === 'win32')(
    'keeps a link between packages that stays inside the work folder',
    async () => {
      const packages = install();
      mkdirSync(join(packages, 'node_modules', '.bin'));
      symlinkSync('../@angular/cli/bin/ng.js', join(packages, 'node_modules', '.bin', 'ng'));
      const workspace = await buildWorkspace({
        root: repository(),
        defect: DEFECT,
        install: packages,
        work: workFolder(),
      });
      expect(readFileSync(join(workspace.folder, 'node_modules/.bin/ng'), 'utf8')).toBe(
        'the Angular CLI',
      );
    },
  );
});

describe('checkWorkspace', () => {
  it('refuses a work folder whose app changed since it was made', async () => {
    const workspace = await buildWorkspace({
      root: repository(),
      defect: DEFECT,
      install: install(),
      work: workFolder(),
    });
    expect(() => {
      checkWorkspace(workspace.folder, workspace.digest);
    }).not.toThrow();
    writeFileSync(join(workspace.folder, 'src/app/new.ts'), 'export {};\n');
    expect(() => {
      checkWorkspace(workspace.folder, workspace.digest);
    }).toThrow('does not match its digest');
  });

  it('refuses a work folder with a link out of it', async () => {
    const root = repository();
    const workspace = await buildWorkspace({
      root,
      defect: DEFECT,
      install: install(),
      work: workFolder(),
    });
    symlinkSync(root, join(workspace.folder, 'src', 'escape'), 'junction');
    expect(() => {
      checkWorkspace(workspace.folder, workspace.digest);
    }).toThrow(/links in .* lead out of it: src\/escape$/);
  });

  it('does not walk the installed packages, whose links installApp checked once', async () => {
    const root = repository();
    const workspace = await buildWorkspace({
      root,
      defect: DEFECT,
      install: install(),
      work: workFolder(),
    });
    const work = workspace.folder;
    symlinkSync(root, join(work, 'node_modules', 'escape'), 'junction');
    expect(() => {
      checkWorkspace(work, workspace.digest);
    }).not.toThrow();
    const asked: string[] = [];
    const read = (folder: string) => {
      asked.push(relative(work, folder).split(sep).join('/'));
      return readdirSync(folder, { withFileTypes: true });
    };
    expect(appFiles(work, read)).toEqual(files(work));
    expect(linksLeaving(work, { skip: new Set(['node_modules']), read })).toEqual([]);
    expect(asked).toContain('src/app');
    expect(asked.filter((path) => path.split('/').includes('node_modules'))).toEqual([]);
  });
});
