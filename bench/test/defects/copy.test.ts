// Tests of the clean copy and of the real tools, on a small repository in a temporary folder whose
// installed packages are stand-ins: scripts that succeed or fail as the test says, so that the
// wiring runs in a second instead of a build. The real build and hidden suite run with
// `npm run defects -- verify`.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  copyTools,
  discardCopy,
  makeCopy,
  MARKER,
  removeCopy,
  run,
} from '../../src/defects/copy.ts';
import { withoutLocalGit } from '../../src/defects/git-env.ts';
import { ToolFailure } from '../../src/defects/verify.ts';
import { APP_FILES, EXAMPLE_PATCH, tree } from './fixtures.ts';

/** A stand-in for a tool: it fails when its working folder holds a file named `FAIL`. */
const STAND_IN =
  "const fs = require('node:fs');\nconsole.log('ran', process.argv.slice(2).join(' '));\nprocess.exit(fs.existsSync('FAIL') ? 1 : 0);\n";

/**
 * A stand-in for Vitest: it writes a report with one passing test, named after the app it was
 * given, unless `FAIL` is there; with `EXIT` there, it then exits with an error.
 */
const VITEST = [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  "if (fs.existsSync('FAIL')) process.exit(1);",
  "const out = process.argv.find((arg) => arg.startsWith('--outputFile=')).slice('--outputFile='.length);",
  "const name = path.join(process.cwd(), 'tests', 'a.test.ts');",
  "const title = `${process.env.SHOP_BUILD} ${process.env.SHOP_URL ?? 'and no SHOP_URL'}`;",
  "fs.writeFileSync(out, JSON.stringify({ testResults: [{ name, status: 'passed', message: '', assertionResults: [{ ancestorTitles: [], title, status: 'passed' }] }] }));",
  "if (fs.existsSync('EXIT')) process.exit(1);",
  '',
].join('\n');

const cleanups: (() => void)[] = [];
let temp: string | undefined;

/**
 * Points the system's temporary folder, for each test, at a new folder of its own, as the tests of
 * `builder.ts` do: other test files make and remove copies in the shared one at the same time, so a
 * test that counts the copies left there could count theirs.
 */
beforeEach(() => {
  temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'copy-test-')));
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, temp);
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllEnvs();
  if (temp === undefined) return;
  // Last, once each test removed its own copies; a copy that a failed test left goes as copies go.
  for (const name of readdirSync(temp)) {
    if (name.startsWith('a11y-mcp-bench-defect-')) removeCopy(join(temp, name));
  }
  rmSync(temp, { recursive: true, force: true });
  temp = undefined;
});

/**
 * Git with no setting of the machine's, and only those of `config`, a git configuration file's
 * text, as a test needs them, given through a file of its own as the user's settings.
 */
function gitSettings(config: string): void {
  const { root, remove } = tree({ gitconfig: config, 'xdg/.keep': '' });
  cleanups.push(remove);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'gitconfig'));
  vi.stubEnv('XDG_CONFIG_HOME', join(root, 'xdg'));
}

/** A repository with the app's files, build output to leave out, and stand-in packages. */
function repository(extra: Readonly<Record<string, string>> = {}): string {
  const { root, remove } = tree({
    ...APP_FILES,
    ...extra,
    // A binary file may hold a CR byte: the check for CR leaves it out.
    'fixtures/shop/src/favicon.ico': '\u0000\r\n',
    'fixtures/shop/dist/shop/browser/index.html': '',
    'fixtures/shop/.angular/cache/entry': '',
    'fixtures/shop-e2e/tests/a.test.ts': '',
    'node_modules/sentinel': 'the repository’s packages',
    'node_modules/@angular/cli/bin/ng.js': STAND_IN,
    'node_modules/eslint/bin/eslint.js': STAND_IN,
    'node_modules/vitest/vitest.mjs': VITEST,
  });
  cleanups.push(remove);
  return root;
}

describe('makeCopy and removeCopy', () => {
  it("copy the app's source with no build output, and borrow the packages through a link", () => {
    const root = repository();
    const copy = makeCopy(root);
    expect(existsSync(join(copy, MARKER))).toBe(true);
    expect(existsSync(join(copy, 'fixtures/shop/src/app/app.routes.ts'))).toBe(true);
    expect(existsSync(join(copy, 'fixtures/shop/dist'))).toBe(false);
    expect(existsSync(join(copy, 'fixtures/shop/.angular'))).toBe(false);
    expect(readFileSync(join(copy, 'node_modules/sentinel'), 'utf8')).toBe(
      'the repository’s packages',
    );
    removeCopy(copy);
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(root, 'node_modules/sentinel'))).toBe(true);
  });

  it('leave out the link to the packages when asked, and a git folder of the app always', () => {
    const root = repository({ 'fixtures/shop/.git/HEAD': 'ref: refs/heads/main\n' });
    const copy = makeCopy(root, { packages: false });
    expect(existsSync(join(copy, 'fixtures/shop/src/app/app.routes.ts'))).toBe(true);
    expect(existsSync(join(copy, 'node_modules'))).toBe(false);
    expect(existsSync(join(copy, 'fixtures/shop/.git'))).toBe(false);
    removeCopy(copy);
    expect(existsSync(copy)).toBe(false);
  });

  it('stop as a failure of the tools when a file of the app has a CR, and leave no copy', () => {
    const copies = () =>
      readdirSync(tmpdir()).filter((name) => name.startsWith('a11y-mcp-bench-defect-'));
    const before = copies();
    // As an editor may save a file of the working tree, which `git status` does not show.
    const root = repository({ 'fixtures/shop/src/app/saved.ts': 'export {};\r\n' });
    const failure: unknown = (() => {
      try {
        const copy = makeCopy(root);
        cleanups.push(() => {
          removeCopy(copy);
        });
        return copy;
      } catch (error) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(ToolFailure);
    expect((failure as Error).message).toBe(
      "the app's files must have LF line endings, but these have CR: fixtures/shop/src/app/saved.ts",
    );
    expect(copies()).toEqual(before);
  });

  it('leave nothing behind when the copy fails halfway', () => {
    const copies = () =>
      readdirSync(tmpdir()).filter((name) => name.startsWith('a11y-mcp-bench-defect-'));
    const before = copies();
    // A repository with no app to copy.
    const { root, remove } = tree({ 'node_modules/sentinel': '' });
    cleanups.push(remove);
    expect(() => makeCopy(root)).toThrow();
    expect(copies()).toEqual(before);
  });

  it('report the first failure of a copy that failed halfway, and say when it could not be removed either', () => {
    const first = new ToolFailure('a CR in a file of the app');
    expect(() =>
      discardCopy('the-copy', first, () => {
        // Removed.
      }),
    ).toThrow(first);
    let failure: unknown;
    try {
      discardCopy('the-copy', first, () => {
        throw new Error('the copy is in use');
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ToolFailure);
    expect((failure as Error).message).toBe(
      'a CR in a file of the app; the copy in the-copy could not be removed either: Error: the copy is in use',
    );
    expect((failure as Error).cause).toBe(first);
  });

  it('refuse a folder that this tool did not make, and a copy whose packages are not a link', () => {
    const plain = mkdtempSync(join(tmpdir(), 'not-a-copy-'));
    cleanups.push(() => {
      rmSync(plain, { recursive: true, force: true });
    });
    expect(() => {
      removeCopy(plain);
    }).toThrow('is not a copy that this tool made');
    writeFileSync(join(plain, MARKER), '');
    mkdirSync(join(plain, 'node_modules'));
    writeFileSync(join(plain, 'node_modules', 'sentinel'), '');
    expect(() => {
      removeCopy(plain);
    }).toThrow('is not a link');
    expect(existsSync(join(plain, 'node_modules', 'sentinel'))).toBe(true);
  });
});

describe('run', () => {
  it('tells success from failure, and keeps the output', async () => {
    await expect(
      run(process.execPath, ['-e', "console.log('hello'); console.error('warned')"], tmpdir()),
    ).resolves.toEqual({
      ok: true,
      output: expect.stringMatching(/hello[\s\S]*warned|warned[\s\S]*hello/) as string,
      stdout: expect.not.stringContaining('warned') as string,
    });
    await expect(run(process.execPath, ['-e', 'process.exit(3)'], tmpdir())).resolves.toMatchObject(
      { ok: false },
    );
    await expect(run('no-such-command-for-a-defect', [], tmpdir())).resolves.toMatchObject({
      ok: false,
    });
  });
});

describe('copyTools', () => {
  it('apply a patch with git, and refuse one that does not apply', async () => {
    const root = repository();
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    const patch = join(root, 'defect.patch');
    writeFileSync(patch, EXAMPLE_PATCH);
    const tools = copyTools(root, copy, patch);
    await expect(tools.applyPatch()).resolves.toMatchObject({ ok: true });
    expect(tools.readFile('fixtures/shop/src/app/pages/product/product-page.css')).toContain(
      'opacity: 0.7;',
    );
    await expect(tools.applyPatch()).resolves.toMatchObject({ ok: false });
    writeFileSync(patch, 'not a patch\n');
    await expect(tools.applyPatch()).resolves.toMatchObject({ ok: false });
  });

  it('write the patched files with LF, where git is set to write CRLF', async () => {
    // The setting that many Windows machines have, as the user's own, with none other of the
    // machine's: git, on Windows and on Linux alike, then writes CRLF.
    gitSettings('[core]\n\tautocrlf = true\n');
    const root = repository();
    const patch = join(root, 'defect.patch');
    writeFileSync(patch, EXAMPLE_PATCH);
    const file = 'fixtures/shop/src/app/pages/product/product-page.css';
    // A plain `git apply`, with the same setting, shows the problem.
    const plain = makeCopy(root);
    cleanups.push(() => {
      removeCopy(plain);
    });
    await expect(
      run('git', ['apply', patch], plain, {
        ...withoutLocalGit(),
        GIT_CEILING_DIRECTORIES: dirname(plain),
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(readFileSync(join(plain, file), 'utf8')).toContain('\r\n');
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    await expect(copyTools(root, copy, patch).applyPatch()).resolves.toMatchObject({ ok: true });
    const text = readFileSync(join(copy, file), 'utf8');
    expect(text).toContain('opacity: 0.7;');
    expect(text).not.toContain('\r');
  });

  it('apply the patch as it is written, where git is set to fix its white space', async () => {
    gitSettings('[apply]\n\twhitespace = fix\n');
    // And a trace of each command on git's other stream, which must not read as a listed file.
    vi.stubEnv('GIT_TRACE', '1');
    const root = repository();
    const patch = join(root, 'defect.patch');
    // An added line that ends in a space, which `apply.whitespace=fix` would take away, with a
    // warning in the listing that `--numstat` writes.
    writeFileSync(patch, EXAMPLE_PATCH.replace('opacity: 0.7;', 'opacity: 0.7; '));
    const file = 'fixtures/shop/src/app/pages/product/product-page.css';
    const plain = makeCopy(root);
    cleanups.push(() => {
      removeCopy(plain);
    });
    await expect(
      run('git', ['apply', patch], plain, {
        ...withoutLocalGit(),
        GIT_CEILING_DIRECTORIES: dirname(plain),
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(readFileSync(join(plain, file), 'utf8')).toContain('opacity: 0.7;\n');
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    await expect(copyTools(root, copy, patch).applyPatch()).resolves.toMatchObject({ ok: true });
    expect(readFileSync(join(copy, file), 'utf8')).toContain('opacity: 0.7; \n');
  });

  it("ignore git's variables that point at a repository, such as a hook's GIT_DIR", async () => {
    gitSettings('');
    // A repository whose attributes ask for CRLF, which a GIT_DIR left by a hook would bring in.
    const other = tree({ 'keep.txt': '' });
    cleanups.push(other.remove);
    await expect(
      run('git', ['init', '--quiet', other.root], other.root, withoutLocalGit()),
    ).resolves.toMatchObject({ ok: true });
    writeFileSync(join(other.root, '.git', 'info', 'attributes'), '* text eol=crlf\n');
    vi.stubEnv('GIT_DIR', join(other.root, '.git'));
    const root = repository();
    const patch = join(root, 'defect.patch');
    writeFileSync(patch, EXAMPLE_PATCH);
    const file = 'fixtures/shop/src/app/pages/product/product-page.css';
    const plain = makeCopy(root);
    cleanups.push(() => {
      removeCopy(plain);
    });
    // Only the GIT_DIR that this test sets, and none that the test itself may have inherited.
    await expect(
      run('git', ['apply', patch], plain, {
        ...withoutLocalGit(),
        GIT_DIR: join(other.root, '.git'),
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(readFileSync(join(plain, file), 'utf8')).toContain('\r\n');
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    await expect(copyTools(root, copy, patch).applyPatch()).resolves.toMatchObject({ ok: true });
    expect(readFileSync(join(copy, file), 'utf8')).not.toContain('\r');
  });

  it('ignore a GIT_ATTR_SOURCE left by a hook or a CI step, with which git refuses to run outside a repository', async () => {
    gitSettings('');
    vi.stubEnv('GIT_ATTR_SOURCE', 'HEAD');
    const root = repository();
    const patch = join(root, 'defect.patch');
    writeFileSync(patch, EXAMPLE_PATCH);
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    await expect(
      run('git', ['apply', '--check', patch], copy, {
        ...withoutLocalGit(),
        GIT_ATTR_SOURCE: 'HEAD',
        GIT_CEILING_DIRECTORIES: dirname(copy),
      }),
    ).resolves.toMatchObject({ ok: false });
    await expect(copyTools(root, copy, patch).applyPatch()).resolves.toMatchObject({ ok: true });
  });

  it('give the same digest to two copies of one app, and another once a patch changes it', async () => {
    const root = repository();
    const patch = join(root, 'defect.patch');
    writeFileSync(patch, EXAMPLE_PATCH);
    const [one, two] = [makeCopy(root), makeCopy(root)];
    cleanups.push(() => {
      removeCopy(one);
      removeCopy(two);
    });
    const tools = copyTools(root, two, patch);
    // Build output is left out, as a copy leaves it out of the app it copies.
    mkdirSync(join(two, 'fixtures', 'shop', 'dist'));
    writeFileSync(join(two, 'fixtures', 'shop', 'dist', 'main.js'), 'built');
    expect(tools.appDigest()).toBe(copyTools(root, one, patch).appDigest());
    await expect(tools.applyPatch()).resolves.toMatchObject({ ok: true });
    expect(tools.appDigest()).not.toBe(copyTools(root, one, patch).appDigest());
  });

  it('stop as a failure of the tools when a patched file has a CR', async () => {
    const root = repository();
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    // No patch of the catalog carries a CR (`readPatch` refuses one); this one does, as a git that
    // converted line endings would leave it.
    const patch = join(root, 'defect.patch');
    writeFileSync(patch, EXAMPLE_PATCH.replace('opacity: 0.7;', 'opacity: 0.7;\r'));
    const failure: unknown = await copyTools(root, copy, patch)
      .applyPatch()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ToolFailure);
    expect((failure as Error).message).toContain(
      'must keep LF line endings, as the rest of the copy, but have CR: fixtures/shop/src/app/pages/product/product-page.css',
    );
  });

  it("refuse a patch that git reads as changing a file outside the app's source", async () => {
    const root = repository();
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    // A plain diff after the git one: `readPatch` refuses it, and `git apply` would change the
    // repository's packages through the copy's link.
    const patch = join(root, 'defect.patch');
    const sentinel = 'node_modules/sentinel';
    writeFileSync(
      patch,
      `${EXAMPLE_PATCH}--- a/${sentinel}\n+++ b/${sentinel}\n@@ -1 +1 @@\n-the repository’s packages\n\\ No newline at end of file\n+changed\n`,
    );
    await expect(copyTools(root, copy, patch).applyPatch()).resolves.toEqual({
      ok: false,
      output: expect.stringContaining(`1\t1\t${sentinel}`) as string,
    });
    expect(readFileSync(join(root, sentinel), 'utf8')).toBe('the repository’s packages');
    expect(
      readFileSync(join(copy, 'fixtures/shop/src/app/pages/product/product-page.css'), 'utf8'),
    ).not.toContain('opacity: 0.7;');
  });

  it('run the build, the lint and the unit tests in the copy, and read their exit codes', async () => {
    const root = repository();
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    const tools = copyTools(root, copy, join(root, 'defect.patch'));
    await expect(tools.build()).resolves.toMatchObject({
      ok: true,
      output: expect.stringContaining('ran build') as string,
    });
    await expect(tools.unitTests()).resolves.toMatchObject({
      ok: true,
      output: expect.stringContaining('ran test --watch=false') as string,
    });
    writeFileSync(join(copy, 'fixtures/shop/FAIL'), '');
    await expect(tools.lint()).resolves.toMatchObject({ ok: false });
  });

  it('run the hidden suite on the copy’s build, whatever `SHOP_URL` says, and fail when it writes no report', async () => {
    vi.stubEnv('SHOP_URL', 'http://127.0.0.1:9/');
    const root = repository();
    const copy = makeCopy(root);
    cleanups.push(() => {
      removeCopy(copy);
    });
    const tools = copyTools(root, copy, join(root, 'defect.patch'));
    const build = join(copy, 'fixtures', 'shop', 'dist', 'shop', 'browser') + sep;
    const run = await tools.hiddenSuite();
    expect(run.ok && [...run.tests.keys()]).toEqual([
      `fixtures/shop-e2e/tests/a.test.ts > ${build} and no SHOP_URL`,
    ]);
    writeFileSync(join(root, 'fixtures/shop-e2e/EXIT'), '');
    await expect(tools.hiddenSuite()).resolves.toEqual({
      ok: false,
      problem: expect.stringContaining(
        'the suite exited with an error, and no test failed',
      ) as string,
    });
    writeFileSync(join(root, 'fixtures/shop-e2e/FAIL'), '');
    await expect(tools.hiddenSuite()).resolves.toMatchObject({ ok: false });
  });
});
