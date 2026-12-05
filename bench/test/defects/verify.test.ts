// Tests of the validator's decisions, with tools that answer as told: each rule of ADR 0011's
// decision 10, and each way the tools can fail, which must stop the verification rather than
// read as a verdict.

import { describe, expect, it } from 'vitest';
import type { SuiteRun } from '../../src/defects/results.ts';
import {
  ToolFailure,
  verifyDefect,
  type CopyTools,
  type StepResult,
} from '../../src/defects/verify.ts';
import { defect, EXAMPLE_METADATA } from './fixtures.ts';

const EXPECTED = EXAMPLE_METADATA.expectedFailures;
const OTHER = 'fixtures/shop-e2e/tests/checkout.test.ts > desktop > check out';
const OK: StepResult = { ok: true, output: '' };
const FAILED: StepResult = { ok: false, output: 'line 1\nwhy it failed' };

/** A run of the hidden suite where `failed` fail and the rest of `EXPECTED` and `OTHER` pass. */
function suite(
  failed: readonly string[],
  names: readonly string[] = [...EXPECTED, OTHER],
): SuiteRun {
  return {
    ok: true,
    tests: new Map(names.map((name) => [name, failed.includes(name) ? 'failed' : 'passed'])),
  };
}

/** Tools that succeed, run a green suite on the clean app and the expected failures after. */
function tools(
  changes: Partial<CopyTools> & { runs?: SuiteRun[]; builds?: StepResult[] } = {},
): CopyTools {
  const runs = changes.runs ?? [suite([]), suite(EXPECTED)];
  const builds = changes.builds ?? [OK, OK];
  return {
    applyPatch: () => Promise.resolve(OK),
    build: () => Promise.resolve(builds.shift() ?? OK),
    lint: () => Promise.resolve(OK),
    unitTests: () => Promise.resolve(OK),
    hiddenSuite: () => Promise.resolve(runs.shift() ?? suite([])),
    readFile: () => '.description { color: red; }',
    ...changes,
  };
}

describe('verifyDefect', () => {
  it('accepts a defect whose hidden failures are exactly the expected ones', async () => {
    await expect(verifyDefect(defect(), tools())).resolves.toEqual({
      id: EXAMPLE_METADATA.id,
      accepted: true,
      problems: [],
      failed: [...EXPECTED].sort(),
    });
  });

  it('rejects a patch that does not apply cleanly', async () => {
    const verdict = await verifyDefect(
      defect(),
      tools({ applyPatch: () => Promise.resolve(FAILED) }),
    );
    expect(verdict.accepted).toBe(false);
    expect(verdict.problems[0]).toContain('does not apply cleanly:\nline 1\nwhy it failed');
  });

  it('rejects a defect with which the app does not build', async () => {
    const verdict = await verifyDefect(defect(), tools({ builds: [OK, FAILED] }));
    expect(verdict.problems).toEqual([
      'the app does not build with the patch:\nline 1\nwhy it failed',
    ]);
  });

  it('rejects a defect that the lint or a unit test gives away, and says which', async () => {
    const verdict = await verifyDefect(
      defect(),
      tools({ lint: () => Promise.resolve(FAILED), unitTests: () => Promise.resolve(FAILED) }),
    );
    expect(verdict.problems.map((problem) => problem.split(',')[0])).toEqual([
      'the lint fails',
      'a unit test fails',
    ]);
  });

  it('rejects a comment of a patched file that names the defect’s criterion', async () => {
    const verdict = await verifyDefect(
      defect(),
      tools({ readFile: () => '/* Contrast passes 1.4.3. */' }),
    );
    expect(verdict.problems).toEqual([
      'a comment of fixtures/shop/src/app/pages/product/product-page.css names 1.4.3, which gives the defect away: /* Contrast passes 1.4.3. */',
    ]);
  });

  it('rejects a defect that no hidden test catches', async () => {
    const verdict = await verifyDefect(defect(), tools({ runs: [suite([]), suite([])] }));
    expect(verdict.problems[0]).toContain(
      'no hidden test fails: the hidden suite does not catch the defect',
    );
  });

  it('rejects hidden failures that the metadata does not list, or listed ones that pass', async () => {
    const verdict = await verifyDefect(
      defect(),
      tools({ runs: [suite([]), suite([...EXPECTED.slice(1), OTHER])] }),
    );
    expect(verdict.problems).toEqual([
      `hidden tests fail that the metadata does not expect: ${OTHER}; list them in \`expectedFailures\` if they fail for the defect's reason, or narrow the patch`,
      `hidden tests pass that the metadata expects to fail: ${EXPECTED[0] ?? ''}`,
    ]);
  });

  it.each([
    ['the clean app does not build', { builds: [FAILED] }, 'the clean app does not build'],
    [
      'the suite does not run on the clean app',
      { runs: [{ ok: false, problem: 'no report' }] },
      'did not run on the clean app: no report',
    ],
    ['the suite fails on the clean app', { runs: [suite([OTHER])] }, 'fails on the clean app'],
    [
      'the suite does not run on the defect',
      { runs: [suite([]), { ok: false, problem: 'no report' }] },
      'did not run on the defect',
    ],
    [
      'the suite runs other tests',
      { runs: [suite([]), suite(EXPECTED, EXPECTED)] },
      'ran a different set of tests',
    ],
  ])('stops as a failure of the tools when %s', async (_, changes, message) => {
    const failure: unknown = await verifyDefect(
      defect(),
      tools(changes as Parameters<typeof tools>[0]),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ToolFailure);
    expect((failure as Error).message).toContain(message);
  });
});
