// A clean copy of the app outside the repository, where a defect's patch is applied, and the real
// tools that build, lint and test it. The copy keeps the repository's layout, with the app in
// `fixtures/shop/`, so that a patch applies with the paths that `git diff` wrote. It borrows the
// repository's installed packages through a link (on Windows a junction, a link to a folder that
// needs no administrator rights) instead of installing its own, which saves about a minute per copy
// here; removing a copy unlinks that link before anything else, so that it can never delete the
// repository's packages. A patch may change only the app's source, as git reads it too, so that
// no patch reaches those packages through the link.

import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { outsideTheSource } from './patch.ts';
import { failedTests, readSuiteReport, type SuiteRun } from './results.ts';
import type { CopyTools, StepResult } from './verify.ts';

/** The file that marks a folder as a copy that this tool made, and may remove. */
export const MARKER = '.defect-copy';

/** Folders of the app that a copy leaves out: build output, caches and installed packages. */
const LEFT_OUT = new Set(['dist', '.angular', 'node_modules', 'coverage', 'out-tsc']);

/**
 * Makes a clean copy of the repository's app at `root` in a new folder under the system's
 * temporary folder, and returns that folder.
 */
export function makeCopy(root: string): string {
  // The real path: on Windows the temporary folder can come in its short form, and git would then
  // not match the copy's parent with the ceiling (`GIT_CEILING_DIRECTORIES`, where git stops
  // looking for a repository) that keeps it out of any repository above.
  const copy = realpathSync.native(mkdtempSync(join(tmpdir(), 'a11y-mcp-bench-defect-')));
  writeFileSync(
    join(copy, MARKER),
    'A clean copy of the reference app, made to verify a defect.\n',
  );
  const app = join(root, 'fixtures', 'shop');
  try {
    cpSync(app, join(copy, 'fixtures', 'shop'), {
      recursive: true,
      filter: (source) =>
        !relative(app, source)
          .split(sep)
          .some((part) => LEFT_OUT.has(part)),
    });
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'junction');
  } catch (error) {
    // A copy that failed halfway would stay in the temporary folder.
    removeCopy(copy);
    throw error;
  }
  return copy;
}

/**
 * Removes a copy that `makeCopy` made: it refuses a folder without the marker, and unlinks the
 * link to the installed packages before it removes the rest.
 */
export function removeCopy(copy: string): void {
  if (!existsSync(join(copy, MARKER))) throw new Error(`${copy} is not a copy that this tool made`);
  const link = join(copy, 'node_modules');
  if (isLink(link)) unlinkSync(link);
  else if (existsSync(link)) throw new Error(`${link} is not a link; the copy is left as it is`);
  rmSync(copy, { recursive: true, force: true });
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Runs a command and resolves with whether it exited with 0, and its output. */
export function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
): Promise<StepResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', (error) => {
      resolve({ ok: false, output: `${output}${error.message}` });
    });
    child.on('close', (code) => {
      resolve({ ok: code === 0, output });
    });
  });
}

/**
 * The real tools for a copy at `copy` of the repository at `root`, and a defect's patch at
 * `patch`. Each runs a script of the repository's packages with the same Node as this process.
 */
export function copyTools(root: string, copy: string, patch: string): CopyTools {
  const app = join(copy, 'fixtures', 'shop');
  const bin = (path: string): string => join(root, 'node_modules', path);
  const node = (script: string, args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv) =>
    run(process.execPath, [bin(script), ...args], cwd, env);
  // `git apply` outside any repository applies to plain files; the ceiling
  // (`GIT_CEILING_DIRECTORIES`, where git stops looking for a repository) keeps git from finding a
  // repository above the copy, whose index it would then use.
  const git = (args: readonly string[]) =>
    run('git', ['apply', ...args, patch], copy, { GIT_CEILING_DIRECTORIES: dirname(copy) });
  const report = join(copy, 'hidden-suite.json');
  return {
    applyPatch: async () => {
      // The patch as git will apply it, which a crafted patch can make differ from what
      // `readPatch` reads: a file outside the source would reach the repository's packages.
      const listed = await git(['--numstat', '--summary']);
      if (!listed.ok) return listed;
      const outside = outsideTheSource(listed.output);
      if (outside.length > 0) {
        return {
          ok: false,
          output: `git reads the patch as changing more than files of the app's source:\n${outside.join('\n')}`,
        };
      }
      const check = await git(['--check']);
      return check.ok ? git([]) : check;
    },
    build: () => node('@angular/cli/bin/ng.js', ['build'], app),
    lint: () => node('eslint/bin/eslint.js', ['.'], app),
    unitTests: () => node('@angular/cli/bin/ng.js', ['test', '--watch=false'], app),
    hiddenSuite: async (): Promise<SuiteRun> => {
      rmSync(report, { force: true });
      const result = await node(
        'vitest/vitest.mjs',
        ['run', '--reporter=json', `--outputFile=${report}`],
        join(root, 'fixtures', 'shop-e2e'),
        // The suite's support prefers `SHOP_URL` to `SHOP_BUILD`: one left in the environment
        // would test another app.
        { SHOP_BUILD: join(app, 'dist', 'shop', 'browser') + sep, SHOP_URL: undefined },
      );
      if (!existsSync(report))
        return { ok: false, problem: `the suite wrote no report:\n${result.output.slice(-2_000)}` };
      const suite = readSuiteReport(JSON.parse(readFileSync(report, 'utf8')), root);
      if (suite.ok && !result.ok && failedTests(suite.tests).length === 0) {
        return {
          ok: false,
          problem: `the suite exited with an error, and no test failed:\n${result.output.slice(-2_000)}`,
        };
      }
      return suite;
    },
    readFile: (path) => readFileSync(join(copy, path), 'utf8'),
  };
}
