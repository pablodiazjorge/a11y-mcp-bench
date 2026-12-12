// The real tools of a grading copy and of the unit tests' copy, and the two steps that the runner
// and `npm run grade` call: the baseline of a grading session, and the grading of one saved diff,
// each on a copy of its own that is removed afterwards. The copies are those of the defect tooling
// (`copy.ts`): outside the repository, with a link to its installed packages, which is allowed
// here since the agent has stopped (ADR 0015, section 1).

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFECT_FILES, type Defect } from '../defects/catalog.ts';
import {
  AS_WRITTEN,
  copyTools,
  discardCopy,
  makeCopy,
  removeCopy,
  run,
  type Limit,
} from '../defects/copy.ts';
import { withoutLocalGit } from '../defects/git-env.ts';
import type { SuiteRun } from '../defects/results.ts';
import type { Baseline, CopyTools } from '../defects/verify.ts';
import { APP_DIR } from './agent-diff.ts';
import {
  gradeDiff,
  gradingBaseline,
  graderStop,
  type CopyOfApp,
  type GraderStop,
  type Grading,
  type GradingBaseline,
  type GradingTools,
  type UnitCopy,
  type UnitRun,
} from './grade.ts';
import {
  platformIsolation,
  isolationCheckScript,
  isolationCheckSpec,
  thisMachine,
  type Isolation,
} from './isolation.ts';
import { forLog } from './log.ts';

/**
 * The arguments of the grader's lint, in the app's folder: with no comment of the code, such as
 * `// eslint-disable` or `<!-- eslint-disable -->`, that turns a rule off, since the agent could add
 * one. The clean app and the defects' patches have none, so the baseline does not change.
 */
export const LINT_ARGS = ['--no-inline-config', '.'] as const;

/**
 * The time limit of each step of grading, its build, lint, unit tests and hidden suite, and of the
 * baseline's: 10 minutes by default, which the preregistration fixes. Past it, the step's process
 * tree ends (`killTree`).
 */
export const STEP_LIMIT_MS = 10 * 60_000;

const DEFAULT_LIMIT: Limit = { ms: STEP_LIMIT_MS };

/**
 * `env` as the whole environment of a command that `run` starts: `run` adds to this process's
 * environment, and leaves out a variable set to undefined.
 */
export function only(env: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    ...env,
  };
}

/** The app's folder in a copy. */
function appOf(copy: string): string {
  return join(copy, ...APP_DIR.split('/'));
}

/**
 * What a copy at `copy` of the repository at `root` does to be seeded with `defect` and to take
 * the agent's diff at `diffFile`, which `git apply` reads with the same settings as a defect's
 * patch, under `fixtures/shop/`.
 */
function copyOfApp(root: string, copy: string, defect: Defect, diffFile: string): CopyOfApp {
  const app = appOf(copy);
  // As for a defect's patch: no repository above the copy, no system attributes, and no variable
  // that points git at a repository.
  const git = (args: readonly string[]) =>
    run('git', [...AS_WRITTEN, 'apply', `--directory=${APP_DIR}`, ...args, diffFile], copy, {
      ...withoutLocalGit(),
      GIT_CEILING_DIRECTORIES: dirname(copy),
      GIT_ATTR_NOSYSTEM: '1',
    });
  return {
    applyPatch: copyTools(root, copy, join(root, defect.folder, DEFECT_FILES.patch)).applyPatch,
    listDiff: () => git(['--numstat', '--summary']),
    applyDiff: async () => {
      const check = await git(['--check']);
      return check.ok ? git([]) : check;
    },
    readApp: (path) => {
      const file = join(app, path);
      return existsSync(file) ? readFileSync(file) : null;
    },
    putApp: (path, bytes) => {
      const file = join(app, path);
      if (bytes === null) {
        rmSync(file, { force: true });
        return;
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    },
  };
}

/**
 * A fresh copy of the clean app at `root`, with a temporary folder of its own, whose isolation check and unit
 * tests run in `isolation`, each within `limit`. `remove` deletes both. Returns the copy's folder too, for what else is
 * done to it.
 */
export function isolatedCopy(
  root: string,
  isolation: Isolation,
  limit: Limit = DEFAULT_LIMIT,
): UnitRun & { copy: string } {
  const copy = makeCopy(root);
  let tmp: string;
  try {
    tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'a11y-mcp-bench-unit-')));
  } catch (error) {
    discardCopy(copy, error);
  }
  const app = appOf(copy);
  const where = { root, copy, tmp, cwd: app };
  const isolated = (command: readonly string[]) => {
    const { file, args, env } = isolation.wrap(command, where);
    return run(file, args, app, env === undefined ? {} : only(env), limit);
  };
  const ng = join(root, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
  return {
    copy,
    // With no isolation there is nothing to check, and the limit is stated.
    checkIsolation: () =>
      isolation.isolates
        ? isolated([
            process.execPath,
            '-e',
            isolationCheckScript(isolationCheckSpec(where, thisMachine())),
          ])
        : Promise.resolve({ ok: true, output: '' }),
    unitTests: () => isolated([process.execPath, ng, 'test', '--watch=false']),
    remove: () => {
      removeCopy(copy);
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

/**
 * A fresh copy for the unit tests on the agent's change, to seed with `defect` and to take the
 * diff at `diffFile`, whose isolation check and unit tests run in `isolation`.
 */
export function unitCopy(
  root: string,
  defect: Defect,
  diffFile: string,
  isolation: Isolation,
  limit: Limit = DEFAULT_LIMIT,
): UnitCopy {
  const { copy, ...run } = isolatedCopy(root, isolation, limit);
  return { ...copyOfApp(root, copy, defect, diffFile), ...run };
}

/**
 * The real tools for a copy at `copy` of the repository at `root`: those of a verification, with
 * the task's patch and the lint of `LINT_ARGS`, and the agent's diff at `diffFile`. The unit tests
 * run on a copy of their own, in `isolation`: bubblewrap on Linux, none elsewhere. Each step runs
 * within `limit`.
 */
export function gradingTools(
  root: string,
  copy: string,
  defect: Defect,
  diffFile: string,
  isolation: Isolation = platformIsolation(),
  limit: Limit = DEFAULT_LIMIT,
): GradingTools {
  return {
    ...copyTools(root, copy, join(root, defect.folder, DEFECT_FILES.patch), limit),
    ...copyOfApp(root, copy, defect, diffFile),
    lint: () =>
      run(
        process.execPath,
        [join(root, 'node_modules', 'eslint', 'bin', 'eslint.js'), ...LINT_ARGS],
        appOf(copy),
        {},
        limit,
      ),
    unitCopy: () => unitCopy(root, defect, diffFile, isolation, limit),
    cleanSuite: () => cleanSuite(root, limit),
    places: places(root, copy),
  };
}

/**
 * Builds a fresh copy of the clean app at `root` and runs the hidden suite on it, each within
 * `limit`; removes the copy.
 */
async function cleanSuite(root: string, limit: Limit): Promise<SuiteRun> {
  const copy = makeCopy(root);
  try {
    const tools = copyTools(root, copy, '', limit);
    const build = await tools.build();
    if (!build.ok) return { ok: false, problem: `the clean app does not build:\n${build.output}` };
    return await tools.hiddenSuite();
  } finally {
    removeCopy(copy);
  }
}

/** The copies and tools of grading, so that tests can give their own. */
export interface GradingCopies {
  readonly makeCopy: (root: string) => string;
  readonly removeCopy: (copy: string) => void;
  readonly cleanTools: (root: string, copy: string) => CopyTools;
  readonly tools: (root: string, copy: string, defect: Defect, diffFile: string) => GradingTools;
  /** A fresh copy of the clean app whose unit tests run isolated, for the session's baseline. */
  readonly cleanUnits: (root: string) => UnitRun;
}

/**
 * The real copies and tools, with the time limit of each step, `STEP_LIMIT_MS` unless `limit`
 * says otherwise, and this platform's isolation unless a test gives its own.
 */
export function gradingCopies(
  limit: Limit = DEFAULT_LIMIT,
  isolation: Isolation = platformIsolation(),
): GradingCopies {
  return {
    makeCopy,
    removeCopy,
    // The clean copy gets no patch, so its tools are given none.
    cleanTools: (root, copy) => copyTools(root, copy, '', limit),
    tools: (root, copy, defect, diffFile) =>
      gradingTools(root, copy, defect, diffFile, isolation, limit),
    cleanUnits: (root) => isolatedCopy(root, isolation, limit),
  };
}

export const REAL_COPIES: GradingCopies = gradingCopies();

/** The folders that a log names by a placeholder: the copy, the repository and the home folder. */
export function places(root: string, copy?: string): Record<string, string> {
  return { ...(copy === undefined ? {} : { copy }), repo: root, home: homedir() };
}

/** `stop` with its message ready for the log. */
function logged<T extends GraderStop>(stop: T, root: string, copy?: string): T {
  return { ...stop, message: forLog(stop.message, places(root, copy)) };
}

/** Makes a copy, or gives the stop of the grader when the defect tooling refuses one. */
function copyOf(root: string, copies: GradingCopies): string | GraderStop {
  try {
    return copies.makeCopy(root);
  } catch (error) {
    return logged(graderStop(error), root);
  }
}

/**
 * The baseline of a grading session at the repository's `root`, on a clean copy of its own: the
 * hidden suite on the clean app, which must pass in full.
 */
export async function sessionBaseline(
  root: string,
  copies: GradingCopies = REAL_COPIES,
): Promise<GradingBaseline> {
  const copy = copyOf(root, copies);
  if (typeof copy !== 'string') return copy;
  let baseline: GradingBaseline;
  try {
    baseline = await gradingBaseline(copies.cleanTools(root, copy), () => copies.cleanUnits(root));
  } catch (error) {
    discardCopy(copy, error, copies.removeCopy);
  }
  copies.removeCopy(copy);
  return baseline.ok ? baseline : logged(baseline, root, copy);
}

/** What grading one saved diff needs. */
export interface SavedDiff {
  /** The root of the repository, at the preregistration's tag. */
  readonly root: string;
  readonly defect: Defect;
  /** The agent's diff, as the harness saved it. */
  readonly diffFile: string;
  readonly baseline: Baseline;
}

/**
 * Grades one run from its saved diff, on a fresh copy of its own: the first grading of a run, and
 * any grading again, which needs no new run.
 */
export async function gradeSavedDiff(
  { root, defect, diffFile, baseline }: SavedDiff,
  copies: GradingCopies = REAL_COPIES,
): Promise<Grading> {
  const diff = readFileSync(diffFile);
  const copy = copyOf(root, copies);
  if (typeof copy !== 'string') return copy;
  let grading: Grading;
  try {
    grading = await gradeDiff({
      defect,
      diff,
      tools: copies.tools(root, copy, defect, diffFile),
      baseline,
    });
  } catch (error) {
    discardCopy(copy, error, copies.removeCopy);
  }
  copies.removeCopy(copy);
  return grading;
}
