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

/** The last lines of a command's output, which say why it failed. */
function tail(output: string): string {
  return output.trimEnd().split('\n').slice(-15).join('\n');
}

/**
 * Verifies `defect` on a clean copy whose tools are `tools`. The hidden suite first runs on the
 * clean copy and must pass in full, so that a failure with the patch is a test that went from
 * green to red; then the patch, the build, the lint, the unit tests and the hidden suite again.
 */
export async function verifyDefect(defect: Defect, tools: CopyTools): Promise<Verdict> {
  const { metadata } = defect;
  const problems: string[] = [];
  const verdict = (failed: readonly string[] = []): Verdict => ({
    id: metadata.id,
    accepted: problems.length === 0,
    problems,
    failed,
  });

  const cleanBuild = await tools.build();
  if (!cleanBuild.ok)
    throw new ToolFailure(`the clean app does not build:\n${tail(cleanBuild.output)}`);
  const baseline = await tools.hiddenSuite();
  if (!baseline.ok)
    throw new ToolFailure(`the hidden suite did not run on the clean app: ${baseline.problem}`);
  const red = failedTests(baseline.tests);
  if (red.length > 0)
    throw new ToolFailure(`the hidden suite fails on the clean app: ${red.join('; ')}`);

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

  const run = await tools.hiddenSuite();
  if (!run.ok) throw new ToolFailure(`the hidden suite did not run on the defect: ${run.problem}`);
  const before = [...baseline.tests.keys()].sort().join('\n');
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
