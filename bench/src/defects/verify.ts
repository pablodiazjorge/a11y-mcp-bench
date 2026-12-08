// The verification of one defect (ADR 0011, decision 10), on a clean copy of the app. The
// validator rejects a defect when its patch does not apply cleanly or the app does not build;
// when the lint or a unit test fails; when no hidden test fails; and when the hidden tests that
// fail are not exactly those that its metadata expects. It also rejects a comment of a patched
// file that names one of the defect's criteria or a length that the patch takes away.
//
// What it does not check, and leaves to others:
// - any other comment or name that points at the defect, to the reviewer of the change;
// - the stratum, since no check runs axe-core or the server: it stays the author's claim until
//   the pilot or the harness shows it;
// - why a hidden test fails, only which ones do, to the author who lists them;
// - that the agent's copy carries no trace of the patch (no `.git`, cache, `dist/` or patch, and
//   the same time on every file), to the harness that makes that copy.
//
// The tools that build, lint and test are passed in, so that the decisions here can be tested
// without a build; `copy.ts` gives the real ones.

import { lengthsIn, tellingComments } from './comments.ts';
import type { Defect } from './catalog.ts';
import { failedTests, type SuiteRun } from './results.ts';

/** The outcome of a command: whether it succeeded, and the end of its output for the report. */
export interface StepResult {
  readonly ok: boolean;
  readonly output: string;
}

/** What the verification needs from a clean copy of the app. */
export interface CopyTools {
  /** Applies the defect's patch to the copy, after checking that it applies cleanly. */
  readonly applyPatch: () => Promise<StepResult>;
  readonly build: () => Promise<StepResult>;
  readonly lint: () => Promise<StepResult>;
  readonly unitTests: () => Promise<StepResult>;
  /** Runs the hidden suite on the copy's build. */
  readonly hiddenSuite: () => Promise<SuiteRun>;
  /** Reads a file of the copy, by its path from the root of the repository. */
  readonly readFile: (path: string) => string;
  /**
   * A digest of the copy's app as it is now, its build output and installed packages left out:
   * two copies of the same app give the same digest, and a patch changes it.
   */
  readonly appDigest: () => string;
  /**
   * A digest of what the hidden suite reads, as it is now: the flows with their support and
   * settings, the static server and the defects' own tests (`suite.ts`).
   */
  readonly suiteDigest: () => string;
}

/** Why a verification could not reach a verdict: a failure of the tools, not of the defect. */
export class ToolFailure extends Error {
  override readonly name = 'ToolFailure';
}

/** The verdict on one defect. */
export interface Verdict {
  readonly id: string;
  readonly accepted: boolean;
  /** Why it is rejected; empty when it is accepted. */
  readonly problems: readonly string[];
  /** The hidden tests that went from passing to failing. */
  readonly failed: readonly string[];
}

/** Why a verification stops when what the hidden suite reads changed during it. */
const SUITE_CHANGED =
  "the hidden suite or a defect's own test changed since the clean app's run, which a verdict compares with";

/** The last lines of a command's output, which say why it failed. */
function tail(output: string): string {
  return output.trimEnd().split('\n').slice(-15).join('\n');
}

/** The hidden suite on a clean copy of the app, which a verification compares the defect with. */
export interface Baseline {
  /**
   * The digest of the clean copy's app (`CopyTools.appDigest`): the baseline is valid only for a
   * copy with the same digest.
   */
  readonly app: string;
  /** The digest of what the hidden suite read (`CopyTools.suiteDigest`), which must not change. */
  readonly suite: string;
  /** The hidden tests, every one of them passing on the clean app. */
  readonly tests: ReadonlyMap<string, 'passed' | 'failed'>;
}

/**
 * Builds the clean copy whose tools are `tools` and runs the hidden suite on it, which must pass
 * in full, so that a failure with a patch is a test that went from green to red. Anything else is
 * a failure of the tools, never a verdict on a defect.
 */
export async function cleanBaseline(tools: CopyTools): Promise<Baseline> {
  const app = tools.appDigest();
  const suite = tools.suiteDigest();
  const cleanBuild = await tools.build();
  if (!cleanBuild.ok)
    throw new ToolFailure(`the clean app does not build:\n${tail(cleanBuild.output)}`);
  const run = await tools.hiddenSuite();
  if (!run.ok)
    throw new ToolFailure(`the hidden suite did not run on the clean app: ${run.problem}`);
  const red = failedTests(run.tests);
  if (red.length > 0)
    throw new ToolFailure(`the hidden suite fails on the clean app: ${red.join('; ')}`);
  return { app, suite, tests: run.tests };
}

/**
 * Verifies `defect` on a clean copy whose tools are `tools`: the patch, the build, the lint, the
 * unit tests and the hidden suite, compared with the clean app's run. That run is `baseline` when
 * given, made once for many defects on another copy of the same app, which saves building and
 * testing the clean app again for each; a copy whose app differs from the baseline's, or a hidden
 * suite that changed since, stops the verification. Without it, the clean app is built and tested
 * on this copy first.
 */
export async function verifyDefect(
  defect: Defect,
  tools: CopyTools,
  baseline?: Baseline,
): Promise<Verdict> {
  const { metadata } = defect;
  const problems: string[] = [];
  const verdict = (failed: readonly string[] = []): Verdict => ({
    id: metadata.id,
    accepted: problems.length === 0,
    problems,
    failed,
  });

  if (baseline !== undefined && tools.appDigest() !== baseline.app) {
    throw new ToolFailure(
      "the copy holds another version of the app than the clean copy of the hidden suite's baseline",
    );
  }
  if (baseline !== undefined && tools.suiteDigest() !== baseline.suite) {
    throw new ToolFailure(SUITE_CHANGED);
  }
  const clean = baseline ?? (await cleanBaseline(tools));

  const applied = await tools.applyPatch();
  if (!applied.ok) {
    problems.push(`the patch does not apply cleanly:\n${tail(applied.output)}`);
    return verdict();
  }
  const built = await tools.build();
  if (!built.ok) {
    problems.push(`the app does not build with the patch:\n${tail(built.output)}`);
    return verdict();
  }
  const lint = await tools.lint();
  if (!lint.ok) problems.push(`the lint fails, which gives the defect away:\n${tail(lint.output)}`);
  const unit = await tools.unitTests();
  if (!unit.ok)
    problems.push(`a unit test fails, which gives the defect away:\n${tail(unit.output)}`);

  const lengths = lengthsIn(defect.patch.removed);
  for (const file of defect.patch.files) {
    for (const found of tellingComments(file, tools.readFile(file), metadata.criteria, lengths)) {
      problems.push(
        `a comment of ${found.file} names ${found.names}, which gives the defect away: ${found.comment}`,
      );
    }
  }

  // Checked again here, since the build, the lint and the unit tests leave time for a change.
  if (tools.suiteDigest() !== clean.suite) {
    throw new ToolFailure(SUITE_CHANGED);
  }
  const run = await tools.hiddenSuite();
  if (!run.ok) throw new ToolFailure(`the hidden suite did not run on the defect: ${run.problem}`);
  const before = [...clean.tests.keys()].sort().join('\n');
  const after = [...run.tests.keys()].sort().join('\n');
  if (before !== after)
    throw new ToolFailure(
      'the hidden suite ran a different set of tests with the defect than without it',
    );
  const failed = failedTests(run.tests);
  if (failed.length === 0) {
    problems.push(
      'no hidden test fails: the hidden suite does not catch the defect, so it needs its own `defect.test.ts`',
    );
  }
  const expected = new Set(metadata.expectedFailures);
  const unexpected = failed.filter((name) => !expected.has(name));
  if (unexpected.length > 0) {
    problems.push(
      `hidden tests fail that the metadata does not expect: ${unexpected.join('; ')}; list them in \`expectedFailures\` if they fail for the defect's reason, or narrow the patch`,
    );
  }
  const passing = metadata.expectedFailures.filter((name) => !failed.includes(name));
  if (passing.length > 0)
    problems.push(`hidden tests pass that the metadata expects to fail: ${passing.join('; ')}`);
  return verdict(failed);
}
