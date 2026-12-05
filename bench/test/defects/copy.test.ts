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
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTools, makeCopy, MARKER, removeCopy, run } from '../../src/defects/copy.ts';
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
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllEnvs();
});

/** A repository with the app's files, build output to leave out, and stand-in packages. */
function repository(): string {
  const { root, remove } = tree({
    ...APP_FILES,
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
    await expect(run(process.execPath, ['-e', "console.log('hello')"], tmpdir())).resolves.toEqual({
      ok: true,
      output: expect.stringContaining('hello') as string,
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
    await expect(tools.build()).resolves.toEqual({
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
