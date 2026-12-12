// The grader (ADR 0015, sections 1 and 2): whether a run fixed its task, from the agent's saved
// diff, on a fresh copy of the app outside the agent's folder. On that copy it applies the task's
// defect and then the diff, puts back the protected files (the unit tests and the configuration),
// and runs the build, the hidden suite, which holds the defects' own tests, and the lint. The unit
// tests, which run the agent's code in Node, run last, on a copy of their own and isolated. The
// hidden suite is compared with its run on the clean app, `verify`'s baseline, made once per
// grading session. Grading again needs only the saved diff, never a new run.
//
// A failure of the grader, such as a clean app that fails its hidden suite or a browser that does
// not start, is an infrastructure failure of type `grader`, never a verdict: the run keeps no grade
// and is graded again from its diff. Its `detail` is a fixed sentence, since the run's record is
// published; the message, bounded and with no absolute path, is for the log. A diff whose content
// the grader refuses, such as a link, is the agent's doing, and counts as not fixed.
//
// The tools that build, lint and test are passed in, as in `verify.ts`, so that the decisions here
// can be tested without a build; `tools.ts` gives the real ones.

import { createHash } from 'node:crypto';
import type { Defect } from '../defects/catalog.ts';
import { failedTests, type SuiteRun } from '../defects/results.ts';
import {
  cleanBaseline,
  ToolFailure,
  type Baseline,
  type CopyTools,
  type StepResult,
} from '../defects/verify.ts';
import type { RunRecord } from '../runs/record.ts';
import { isProtected, readDiffListing } from './agent-diff.ts';
import { forLog } from './log.ts';

/** The grade of a run, as its record holds it. */
export type Grade = NonNullable<RunRecord['grade']>;

/** A failure of the grader, as a run's record holds it. */
export interface GraderFailure {
  readonly type: 'grader';
  /** A fixed sentence of the harness, with no path. */
  readonly detail: string;
}

/**
 * Why the grader stopped: the failure for the run's record, and the message for the log, bounded
 * and with no absolute path (`forLog`).
 */
export interface GraderStop {
  readonly ok: false;
  readonly failure: GraderFailure;
  readonly message: string;
}

/**
 * The end of the output of each of the build, the lint and the unit tests that failed, for the
 * runner's log (`forLog`); null for one that passed.
 */
export interface StepLogs {
  readonly build: string | null;
  readonly lint: string | null;
  readonly unitTests: string | null;
  /** The end of the hidden suite's output when it ran past its limit. */
  readonly hiddenSuite: string | null;
}

/** The result of grading: the grade, or why the grader could not reach one. */
export type Grading =
  | {
      readonly ok: true;
      readonly grade: Grade;
      /** The hidden tests that failed, for the log. */
      readonly failed: readonly string[];
      /** Why the build, the lint or the unit tests failed, for the log, never for the record. */
      readonly log: StepLogs;
      /**
       * Why the grader applied nothing of the diff, which it grades as not fixed with no part run:
       * `REFUSED_DIFF`, and the lines that it refused, for the log. The run's record has no field
       * for it.
       */
      readonly refused: { readonly reason: string; readonly lines: string } | null;
    }
  | GraderStop;

/** The baseline of a grading session, or why it could not be made. */
export type GradingBaseline = { readonly ok: true; readonly baseline: Baseline } | GraderStop;

/** What grading does on a copy of the app to seed it and to apply the agent's diff. */
export interface CopyOfApp {
  /** Applies the defect's patch, after checking that it applies cleanly. */
  readonly applyPatch: () => Promise<StepResult>;
  /** `git apply --numstat --summary` of the agent's diff, under `fixtures/shop/`. */
  readonly listDiff: () => Promise<StepResult & { readonly stdout: string }>;
  /** Applies the agent's diff, after checking that it applies. */
  readonly applyDiff: () => Promise<StepResult>;
  /** The bytes of a file of the app, by its path from the app's root, or null when it is not there. */
  readonly readApp: (path: string) => Uint8Array | null;
  /** Writes a file of the app, or deletes it for null. */
  readonly putApp: (path: string, bytes: Uint8Array | null) => void;
}

/** A fresh copy of the app whose unit tests run isolated (`isolation.ts`); `remove` deletes it. */
export interface UnitRun {
  /**
   * Runs the isolation check, which fails where the isolation does not start or does not
   * isolate; with no isolation, as on Windows, it runs nothing.
   */
  readonly checkIsolation: () => Promise<StepResult>;
  readonly unitTests: () => Promise<StepResult>;
  readonly remove: () => void;
}

/**
 * A fresh copy of the app for the unit tests on the agent's change, which run the agent's code in
 * Node: they run there, isolated, after everything else, so that nothing that they write reaches
 * what was graded.
 */
export interface UnitCopy extends CopyOfApp, UnitRun {}

/** What grading needs from a fresh copy of the app: what `verify` needs, but its unit tests. */
export interface GradingTools extends Omit<CopyTools, 'unitTests'>, CopyOfApp {
  /** A copy of its own for the unit tests. */
  readonly unitCopy: () => UnitCopy;
  /** The folders that a log names by a placeholder, such as the copy and the repository. */
  readonly places: Readonly<Record<string, string>>;
  /** Builds a fresh copy of the clean app and runs the hidden suite on it, within the limit. */
  readonly cleanSuite: () => Promise<SuiteRun>;
}

/** The fixed sentences of a failure of the grader, one per cause. */
export const GRADER_FAILURES = {
  baseline: 'the clean app does not build or does not pass its hidden suite',
  copy: 'the grading copy does not hold the app of the baseline',
  suiteChanged: 'the hidden suite changed during the grading session',
  expected: "the hidden suite has no test of the defect's expected failures",
  seed: "the defect's patch does not apply to the grading copy",
  apply: "the agent's diff does not apply to the seeded copy",
  restore: 'the grader could not put back a protected file',
  suite: 'the hidden suite did not run',
  tests: 'the hidden suite ran other tests than on the clean app',
  isolation: 'the isolation of the unit tests does not start or does not isolate',
  baselineUnits: "the clean app's unit tests do not pass in the isolation",
  suiteLimit:
    'the hidden suite ran past its time limit, and does not pass within it on the clean app',
  tools: "the grader's tools failed",
} as const;

/**
 * Why the grader applies nothing of a diff whose content it refuses (`readDiffListing`). The agent
 * wrote that content, so the run counts as not fixed, with no part run: an infrastructure failure
 * is for causes in the environment (ADR 0015, section 2), and would take the run out of the
 * analysis.
 */
export const REFUSED_DIFF =
  "the agent's diff holds a change that the grader does not apply: a link, a submodule, a rename, or a path outside the app's files";

/** A failure that stops grading, with its fixed sentence. */
class Stop extends Error {
  readonly detail: string;

  constructor(detail: string, message: string) {
    super(message);
    this.detail = detail;
  }
}

/**
 * The stop that `error` stands for: a stop of grading, or a failure of the defect tooling, which
 * `detail` names when given. Any other error is thrown.
 */
export function graderStop(error: unknown, detail?: string): GraderStop {
  if (error instanceof Stop) {
    return { ok: false, failure: { type: 'grader', detail: error.detail }, message: error.message };
  }
  if (error instanceof ToolFailure) {
    const failure = { type: 'grader', detail: detail ?? GRADER_FAILURES.tools } as const;
    return { ok: false, failure, message: error.message };
  }
  throw error;
}

/**
 * The baseline of a grading session: `verify`'s run of the hidden suite on a clean copy, whose
 * tools are `tools`, which must build and pass in full; then the clean app's unit tests, on a copy
 * of their own (`units`), which must pass inside the isolation. A failure there stops the session:
 * an isolation that breaks the unit tests, such as a cache that wants to write to the installed
 * packages, would otherwise grade every run as not fixed.
 */
export async function gradingBaseline(
  tools: CopyTools,
  units: () => UnitRun,
): Promise<GradingBaseline> {
  let baseline: Baseline;
  try {
    baseline = await cleanBaseline(tools);
  } catch (error) {
    return graderStop(error, GRADER_FAILURES.baseline);
  }
  try {
    const unitTests = await unitTestsIn(units(), () => Promise.resolve());
    if (!unitTests.ok) throw new Stop(GRADER_FAILURES.baselineUnits, unitTests.output);
  } catch (error) {
    return graderStop(error);
  }
  return { ok: true, baseline };
}

/**
 * Prepares `unit`, runs its isolation check and its unit tests; removes it in any case.
 */
async function unitTestsIn(unit: UnitRun, prepare: () => Promise<void>): Promise<StepResult> {
  try {
    await prepare();
    const check = await unit.checkIsolation();
    if (!check.ok) throw new Stop(GRADER_FAILURES.isolation, check.output);
    return await unit.unitTests();
  } finally {
    unit.remove();
  }
}

/** The SHA-256 of the agent's diff, which the run's record keeps. */
export function diffSha256(diff: Uint8Array): string {
  return createHash('sha256').update(diff).digest('hex');
}

/** What grading one run needs. */
export interface GradeInput {
  /** The run's task. */
  readonly defect: Defect;
  /** The agent's saved diff, as its bytes: empty when the agent changed nothing. */
  readonly diff: Uint8Array;
  /** The tools of a fresh copy of the clean app, with the defect's patch and the diff to apply. */
  readonly tools: GradingTools;
  readonly baseline: Baseline;
}

/**
 * Grades one run from its saved diff. The grade's `fixed` says that every part passed; the runner
 * lowers it for a run that reached a limit or ended with a refusal (ADR 0015, section 1).
 */
export async function gradeDiff(input: GradeInput): Promise<Grading> {
  try {
    return await grade(input);
  } catch (error) {
    const stop = graderStop(error);
    return { ...stop, message: forLog(stop.message, input.tools.places) };
  }
}

async function grade({ defect, diff, tools, baseline }: GradeInput): Promise<Grading> {
  if (tools.appDigest() !== baseline.app) {
    throw new Stop(GRADER_FAILURES.copy, GRADER_FAILURES.copy);
  }
  checkSuite(tools, baseline);
  const expected = defect.metadata.expectedFailures;
  const missing = expected.filter((name) => !baseline.tests.has(name));
  if (expected.length === 0 || missing.length > 0) {
    throw new Stop(
      GRADER_FAILURES.expected,
      `${GRADER_FAILURES.expected}: ${missing.join('; ') || 'the defect lists none'}`,
    );
  }
  const seeded = await tools.applyPatch();
  if (!seeded.ok) throw new Stop(GRADER_FAILURES.seed, seeded.output);
  // An empty diff is an agent that changed nothing: the seeded copy is graded as it is.
  const applied = diff.length === 0 ? { files: [], restored: [] } : await applyAgentDiff(tools);
  if ('refused' in applied) return refusedGrade(diff, applied.refused, tools);
  const { files, restored } = applied;

  // The hidden suite first, then the lint, which run none of the agent's code in Node; the unit
  // tests, which do, last and on a copy of their own.
  const build = await tools.build();
  const hidden = build.ok ? await hiddenSuite(tools, baseline) : null;
  const lint = await tools.lint();
  const unitTests = await isolatedUnitTests(tools, diff);
  const tests = hidden !== null && 'tests' in hidden ? hidden.tests : undefined;
  // A suite that ran past its limit fails both of its parts, with no report of which tests failed.
  // Its tests have limits of their own, 120 s each, that add up to more than the step's, so an app
  // whose pages hang can outlast it, and so can a machine that slows down.
  const overrun = hidden !== null && 'overrun' in hidden ? hidden.overrun : null;
  const expectedSet = new Set(expected);
  const parts: Grade['parts'] = {
    expectedFailures:
      overrun === null ? verdict(tests, ([name]) => expectedSet.has(name)) : 'failed',
    regressions: overrun === null ? verdict(tests, ([name]) => !expectedSet.has(name)) : 'failed',
    build: build.ok ? 'passed' : 'failed',
    unitTests: unitTests.ok ? 'passed' : 'failed',
    lint: lint.ok ? 'passed' : 'failed',
  };
  return {
    ok: true,
    grade: {
      fixed: Object.values(parts).every((part) => part === 'passed'),
      parts,
      restored: [...restored],
      outsideSrc: files.filter((path) => !path.startsWith('src/')),
      diffSha256: diffSha256(diff),
    },
    failed: tests === undefined ? [] : failedTests(tests),
    log: {
      build: stepLog(build, tools),
      lint: stepLog(lint, tools),
      unitTests: stepLog(unitTests, tools),
      hiddenSuite: overrun === null ? null : forLog(overrun, tools.places),
    },
    refused: null,
  };
}

/**
 * Runs the unit tests on a copy of their own, seeded and with the agent's diff applied as on the
 * grading copy, inside the isolation, which must start. The copy is removed afterwards.
 */
async function isolatedUnitTests(tools: GradingTools, diff: Uint8Array): Promise<StepResult> {
  const unit = tools.unitCopy();
  return unitTestsIn(unit, async () => {
    const seeded = await unit.applyPatch();
    if (!seeded.ok) throw new Stop(GRADER_FAILURES.seed, seeded.output);
    if (diff.length > 0 && 'refused' in (await applyAgentDiff(unit))) {
      // The grading copy applied the same diff.
      throw new Stop(GRADER_FAILURES.apply, 'the copy of the unit tests refused the diff');
    }
  });
}

/** The grade of a run whose diff the grader refused: not fixed, with no part run. */
function refusedGrade(diff: Uint8Array, lines: readonly string[], tools: GradingTools): Grading {
  return {
    ok: true,
    grade: {
      fixed: false,
      parts: {
        expectedFailures: 'not-run',
        regressions: 'not-run',
        build: 'not-run',
        unitTests: 'not-run',
        lint: 'not-run',
      },
      restored: [],
      outsideSrc: [],
      diffSha256: diffSha256(diff),
    },
    failed: [],
    log: { build: null, lint: null, unitTests: null, hiddenSuite: null },
    refused: { reason: REFUSED_DIFF, lines: forLog(lines.join('\n'), tools.places) },
  };
}

/** Stops when what the hidden suite reads is no longer what the baseline's run read. */
function checkSuite(tools: Pick<CopyTools, 'suiteDigest'>, baseline: Baseline): void {
  if (tools.suiteDigest() !== baseline.suite) {
    throw new Stop(GRADER_FAILURES.suiteChanged, GRADER_FAILURES.suiteChanged);
  }
}

/**
 * Checks the agent's diff as git will apply it, applies it, and puts back the protected files that
 * it changed, as the seeded copy held them: written again, or deleted when the agent created them.
 * Returns the files that the diff changes, and the protected ones among them, or the lines of a
 * diff that the grader refuses, of which it applies nothing.
 */
async function applyAgentDiff(
  tools: CopyOfApp,
): Promise<
  { files: readonly string[]; restored: readonly string[] } | { refused: readonly string[] }
> {
  const listed = await tools.listDiff();
  // A diff that git cannot read is the harness's: it wrote the diff from the agent's folder.
  if (!listed.ok) throw new Stop(GRADER_FAILURES.apply, listed.output);
  const listing = readDiffListing(listed.stdout);
  if (!listing.ok) return { refused: listing.problems };
  const seeded = listing.files
    .filter((path) => isProtected(path))
    .map((path) => [path, tools.readApp(path)] as const);
  const applied = await tools.applyDiff();
  if (!applied.ok) throw new Stop(GRADER_FAILURES.apply, applied.output);
  for (const [path, bytes] of seeded) {
    try {
      tools.putApp(path, bytes);
    } catch (error) {
      throw new Stop(GRADER_FAILURES.restore, `${path}: ${String(error)}`);
    }
  }
  return { files: listing.files, restored: seeded.map(([path]) => path) };
}

/**
 * Runs the hidden suite, which must run the same tests as on the clean app; or the end of its
 * output, when it ran past its limit.
 */
async function hiddenSuite(
  tools: Pick<GradingTools, 'suiteDigest' | 'hiddenSuite' | 'cleanSuite'>,
  baseline: Baseline,
): Promise<Extract<SuiteRun, { ok: true }> | { readonly overrun: string }> {
  // Checked again here, since the build leaves time for a change.
  checkSuite(tools, baseline);
  const run = await tools.hiddenSuite();
  if (!run.ok && run.timedOut === true) {
    // Once more on the clean app: a suite that runs past the limit there too is the machine's
    // doing, not the agent's.
    const clean = await tools.cleanSuite();
    if (!clean.ok) throw new Stop(GRADER_FAILURES.suiteLimit, clean.problem);
    const red = failedTests(clean.tests);
    if (red.length > 0) throw new Stop(GRADER_FAILURES.suiteLimit, red.join('\n'));
    return { overrun: run.problem };
  }
  if (!run.ok) throw new Stop(GRADER_FAILURES.suite, run.problem);
  const before = [...baseline.tests.keys()].sort().join('\n');
  const after = [...run.tests.keys()].sort().join('\n');
  if (before !== after) throw new Stop(GRADER_FAILURES.tests, GRADER_FAILURES.tests);
  return run;
}

/** Whether every hidden test that `which` picks passed, or `not-run` without a run of the suite. */
function verdict(
  tests: ReadonlyMap<string, 'passed' | 'failed'> | undefined,
  which: (test: [string, 'passed' | 'failed']) => boolean,
): Grade['parts']['build'] {
  if (tests === undefined) return 'not-run';
  return [...tests].filter(which).every(([, status]) => status === 'passed') ? 'passed' : 'failed';
}

/** The end of a step's output for the log, when it failed. */
function stepLog(step: StepResult, tools: GradingTools): string | null {
  return step.ok ? null : forLog(step.output, tools.places);
}
