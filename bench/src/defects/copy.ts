// A clean copy of the app outside the repository, where a defect's patch is applied, and the real
// tools that build, lint and test it. The copy keeps the repository's layout, with the app in
// `fixtures/shop/`, so that a patch applies with the paths that `git diff` wrote. It borrows the
// repository's installed packages through a link (on Windows a junction, a link to a folder that
// needs no administrator rights) instead of installing its own, which saves about a minute per copy
// here; removing a copy unlinks that link before anything else, so that it can never delete the
// repository's packages. A patch may change only the app's source, as git reads it too, so that
// no patch reaches those packages through the link, and the files it changes keep LF line endings,
// as every other file of the copy does.

import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { filesOfNumstat, outsideTheSource } from './patch.ts';
import { failedTests, readSuiteReport, type SuiteRun } from './results.ts';
import { withoutLocalGit } from './git-env.ts';
import { digestOf, suiteDigest } from './suite.ts';
import { ToolFailure, type CopyTools, type StepResult } from './verify.ts';

/** The file that marks a folder as a copy that this tool made, and may remove. */
export const MARKER = '.defect-copy';

/**
 * Settings for `git apply` that make it apply the patch as it is written, whatever the machine's
 * configuration says, since `-c` overrides it:
 * - no conversion of line endings. With `core.autocrlf=true`, as on many Windows machines, git
 *   writes the files that it patches with CRLF: in a copy whose other files keep LF, that leads
 *   straight to the defect, a trace that ADR 0011 forbids (decision 10);
 * - no change of white space, and no warning about it, which `apply.whitespace` could ask for:
 *   `fix` would change the patch's lines, and `error` would refuse a patch that applies.
 */
const AS_WRITTEN = [
  '-c',
  'core.autocrlf=false',
  '-c',
  'core.eol=lf',
  '-c',
  'core.safecrlf=false',
  '-c',
  'core.attributesFile=',
  '-c',
  'apply.whitespace=nowarn',
  '-c',
  'apply.ignoreWhitespace=no',
] as const;

/**
 * Folders of the app that a copy leaves out: build output, caches, installed packages and a git
 * folder, which the agent's copy must not carry (ADR 0011, decision 10).
 */
export const LEFT_OUT: ReadonlySet<string> = new Set([
  'dist',
  '.angular',
  'node_modules',
  'coverage',
  'out-tsc',
  '.git',
]);

/**
 * Makes a clean copy of the repository's app at `root` in a new folder under the system's
 * temporary folder, and returns that folder. With `packages` false, the copy has no link to the
 * repository's installed packages: enough to apply a patch, not to build.
 */
export function makeCopy(root: string, { packages = true }: { packages?: boolean } = {}): string {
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
    // A file that an editor saved with CRLF in the working tree does not show in `git status`,
    // and would reach the copy: a CR in a file that a patch changes makes it fail to apply, and
    // one elsewhere would be a trace. The copy is checked before the link to the packages exists.
    const withCr = filesWithCr(join(copy, 'fixtures', 'shop'));
    if (withCr.length > 0) {
      throw new ToolFailure(
        `the app's files must have LF line endings, but these have CR: ${withCr.map((file) => relative(copy, file).replaceAll(sep, '/')).join(', ')}`,
      );
    }
    if (packages) symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'junction');
  } catch (error) {
    // A copy that failed halfway would stay in the temporary folder.
    discardCopy(copy, error);
  }
  return copy;
}

/**
 * Removes a copy that failed halfway and throws `error`, which stays the one to report: when the
 * copy cannot be removed either, the failure says so after it, with the copy's folder, and keeps
 * `error` as its cause.
 */
export function discardCopy(
  copy: string,
  error: unknown,
  remove: (copy: string) => void = removeCopy,
): never {
  try {
    remove(copy);
  } catch (removal) {
    throw new ToolFailure(
      `${error instanceof Error ? error.message : String(error)}; the copy in ${copy} could not be removed either: ${String(removal)}`,
      { cause: error },
    );
  }
  throw error;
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

/**
 * The text files under `folder` that hold a CR. A file with a NUL byte in its first 8,000 bytes,
 * such as an icon, is binary, as git reads it, and is left out. So is a symbolic link, which this
 * does not follow: `check:repo` refuses one in the repository, and `git apply` does not patch
 * through one.
 */
export function filesWithCr(folder: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const bytes = readFileSync(path);
    if (bytes.subarray(0, 8_000).includes(0)) continue;
    if (bytes.includes(13)) found.push(path);
  }
  return found.sort();
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** A command's outcome, with what it wrote to its standard output apart. */
export interface RunResult extends StepResult {
  readonly stdout: string;
}

/**
 * Runs a command and resolves with whether it exited with 0, its output (both streams, as they
 * came), and its standard output alone. `env` adds to this process's environment; a variable set
 * to `undefined` there is left out.
 */
export function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let output = '';
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', (error) => {
      resolve({ ok: false, output: `${output}${error.message}`, stdout });
    });
    child.on('close', (code) => {
      resolve({ ok: code === 0, output, stdout });
    });
  });
}

/**
 * Applies the patch at `patch` to the copy at `copy`, after checking that it applies cleanly and
 * changes only files of the app's source.
 */
export async function applyPatch(copy: string, patch: string): Promise<StepResult> {
  // `git apply` outside any repository applies to plain files; the ceiling
  // (`GIT_CEILING_DIRECTORIES`, where git stops looking for a repository) keeps git from finding a
  // repository above the copy, whose index it would then use. Every call reads the patch with the
  // same settings, so that the files listed are those written, and as they are written; the
  // system's attributes, which could ask for CRLF, and any variable that points at a repository
  // are left out too.
  const git = (args: readonly string[]) =>
    run('git', [...AS_WRITTEN, 'apply', ...args, patch], copy, {
      ...withoutLocalGit(),
      GIT_CEILING_DIRECTORIES: dirname(copy),
      GIT_ATTR_NOSYSTEM: '1',
    });
  // The patch as git will apply it, which a crafted patch can make differ from what `readPatch`
  // reads: a file outside the source would reach the repository's packages. Only the standard
  // output lists files; a warning goes to the other stream.
  const listed = await git(['--numstat', '--summary']);
  if (!listed.ok) return listed;
  const outside = outsideTheSource(listed.stdout);
  if (outside.length > 0) {
    return {
      ok: false,
      output: `git reads the patch as changing more than files of the app's source:\n${outside.join('\n')}`,
    };
  }
  const check = await git(['--check']);
  if (!check.ok) return check;
  const applied = await git([]);
  if (!applied.ok) return applied;
  // A CR in a patched file is a failure of the tools, not of the defect: no patch may carry one
  // (`readPatch`), so git or its settings wrote it.
  const withCr = filesOfNumstat(listed.stdout).filter((file) =>
    readFileSync(join(copy, file), 'utf8').includes('\r'),
  );
  if (withCr.length > 0) {
    throw new ToolFailure(
      `the patched files must keep LF line endings, as the rest of the copy, but have CR: ${withCr.join(', ')}`,
    );
  }
  return applied;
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
  const report = join(copy, 'hidden-suite.json');
  return {
    applyPatch: () => applyPatch(copy, patch),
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
    appDigest: () => appDigest(app),
    suiteDigest: () => suiteDigest(root),
  };
}

/** Lists the entries of a folder; a test passes one that records the folders it is asked for. */
export type ReadFolder = (folder: string) => Dirent[];

const readFolder: ReadFolder = (folder) => readdirSync(folder, { withFileTypes: true });

/**
 * The app's files under `app`, by their paths from it with `/`, sorted, but those that a copy
 * leaves out (`LEFT_OUT`). The walk does not go into those folders: a work folder's installed
 * packages hold tens of thousands of files, and the walk runs beside a run that must not wait.
 */
export function appFiles(app: string, read: ReadFolder = readFolder): string[] {
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const entry of read(folder)) {
      if (LEFT_OUT.has(entry.name)) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(relative(app, path).split(sep).join('/'));
    }
  };
  walk(app);
  return files.sort();
}

/**
 * A digest of the app's files under `app`, by their paths and contents, with the folders that a
 * copy leaves out (build output, caches and installed packages) left out here too.
 */
export function appDigest(app: string): string {
  return digestOf(app, appFiles(app));
}
