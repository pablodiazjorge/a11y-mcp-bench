// Tests of the grader's stops, each an infrastructure failure of type `grader`, never a grade; of
// the baseline of a grading session; and of its results in a run's record.

import { describe, expect, it } from 'vitest';
import { ToolFailure } from '../../src/defects/verify.ts';
import { GRADER_FAILURES, gradingBaseline, type UnitRun } from '../../src/grader/grade.ts';
import { problems, record } from '../runs/fixtures.ts';
import { BASELINE, DIFF, graded, grade, listing, OK, REGRESSION, suite, tools } from './doubles.ts';

describe('gradeDiff stops as a failure of the grader', () => {
  const failing = (output: string) => () => Promise.resolve({ ok: false, output, stdout: '' });
  const pastTheLimit = () =>
    Promise.resolve({ ok: false as const, problem: 'past the limit', timedOut: true as const });

  it.each([
    ['a copy of another app', { appDigest: () => 'another app' }, 'copy'],
    ['a hidden suite that changed before', { suiteDigest: () => 'another suite' }, 'suiteChanged'],
    ["a defect's patch that does not apply", { applyPatch: failing('no') }, 'seed'],
    ['a diff that git cannot read', { listDiff: failing('corrupt patch') }, 'apply'],
    ['a diff that does not apply', { applyDiff: failing('does not apply') }, 'apply'],
    [
      'a protected file that cannot be put back',
      {
        listDiff: () => Promise.resolve({ ok: true, output: '', stdout: listing('package.json') }),
        putApp: () => {
          throw new Error('the disk is full');
        },
      },
      'restore',
    ],
    [
      'a hidden suite that does not run',
      { hiddenSuite: () => Promise.resolve({ ok: false as const, problem: 'no browser' }) },
      'suite',
    ],
    [
      'a hidden suite that runs other tests',
      {
        hiddenSuite: () =>
          Promise.resolve({ ok: true as const, tests: new Map([['another', 'passed' as const]]) }),
      },
      'tests',
    ],
    [
      'a failure of the defect tooling',
      {
        build: () => Promise.reject(new ToolFailure('the patched files have CR')),
      },
      'tools',
    ],
    [
      'a hidden suite past its time limit, on the clean app too',
      { hiddenSuite: pastTheLimit, cleanSuite: pastTheLimit },
      'suiteLimit',
    ],
    [
      'a hidden suite past its time limit, whose rerun on the clean app fails a test',
      { hiddenSuite: pastTheLimit, cleanSuite: suite(...[...BASELINE.tests.keys()].slice(0, 1)) },
      'suiteLimit',
    ],
  ] as const)('on %s', async (_, changes, cause) => {
    const grading = await grade(tools(changes).value);

    expect(grading).toMatchObject({
      ok: false,
      failure: { type: 'grader', detail: GRADER_FAILURES[cause] },
    });
  });

  it('when the hidden suite changes during grading', async () => {
    let reads = 0;
    const { value } = tools({
      suiteDigest: () => (reads++ === 0 ? 'the suite' : 'another suite'),
    });

    expect(await grade(value)).toMatchObject({
      failure: { detail: GRADER_FAILURES.suiteChanged },
    });
  });

  it('when the defect lists no expected failure, or one that the hidden suite lacks', async () => {
    expect(await grade(tools().value, DIFF, { expectedFailures: [] })).toMatchObject({
      failure: { detail: GRADER_FAILURES.expected },
      message: `${GRADER_FAILURES.expected}: the defect lists none`,
    });
    expect(
      await grade(tools().value, DIFF, { expectedFailures: ['a test that does not exist'] }),
    ).toMatchObject({
      failure: { detail: GRADER_FAILURES.expected },
      message: `${GRADER_FAILURES.expected}: a test that does not exist`,
    });
  });

  it('stops when the isolation of the unit tests does not start, and runs none of them', async () => {
    const { value, calls } = tools({
      checkIsolation: () =>
        Promise.resolve({ ok: false, output: 'bwrap: No such file or directory' }),
    });

    expect(await grade(value)).toMatchObject({
      ok: false,
      failure: { type: 'grader', detail: GRADER_FAILURES.isolation },
      message: 'bwrap: No such file or directory',
    });
    expect(calls).not.toContain('unit tests');
    expect(calls.at(-1)).toBe('unit removed');
  });

  it("when the unit tests' copy takes the defect or the diff otherwise than the grading copy", async () => {
    let patches = 0;
    let lists = 0;
    const patch = tools({
      applyPatch: () => Promise.resolve({ ok: patches++ === 0, output: 'no' }),
    });
    const list = tools({
      listDiff: () =>
        Promise.resolve({
          ok: true,
          output: '',
          stdout: lists++ === 0 ? listing('src/app/app.ts') : '1\t0\tfixtures/shop/../a.ts\n',
        }),
    });

    expect(await grade(patch.value)).toMatchObject({ failure: { detail: GRADER_FAILURES.seed } });
    expect(await grade(list.value)).toMatchObject({ failure: { detail: GRADER_FAILURES.apply } });
    for (const { calls } of [patch, list]) expect(calls.at(-1)).toBe('unit removed');
  });

  it('and lets any other error through', async () => {
    const { value } = tools({ lint: () => Promise.reject(new Error('a bug of the grader')) });

    await expect(grade(value)).rejects.toThrow('a bug of the grader');
  });
});

describe('gradingBaseline', () => {
  const clean = { ...tools().value, unitTests: () => Promise.resolve(OK) };
  /** The clean app's unit tests in their isolation, which answer as `changes` say. */
  function units(changes: Partial<UnitRun> = {}) {
    const calls: string[] = [];
    const make = (): UnitRun => ({
      checkIsolation: () => {
        calls.push('isolation check');
        return Promise.resolve(OK);
      },
      unitTests: () => {
        calls.push('unit tests');
        return Promise.resolve(OK);
      },
      remove: () => calls.push('removed'),
      ...changes,
    });
    return { make, calls };
  }

  it("is verify's run of the hidden suite on the clean app, and its unit tests passing in the isolation", async () => {
    const { make, calls } = units();

    expect(await gradingBaseline(clean, make)).toStrictEqual({
      ok: true,
      baseline: { app: 'the app', suite: 'the suite', tests: BASELINE.tests },
    });
    expect(calls).toStrictEqual(['isolation check', 'unit tests', 'removed']);
  });

  it('stops the session when a step of the clean app runs past its limit', async () => {
    const overrun = { ok: false, output: 'the step ran past its limit of 600 s', timedOut: true };
    const build = await gradingBaseline(
      { ...clean, build: () => Promise.resolve(overrun) },
      units().make,
    );
    const suite = await gradingBaseline(
      {
        ...clean,
        hiddenSuite: () =>
          Promise.resolve({ ok: false as const, problem: overrun.output, timedOut: true as const }),
      },
      units().make,
    );
    const unitTests = await gradingBaseline(
      clean,
      units({ unitTests: () => Promise.resolve(overrun) }).make,
    );

    expect(build).toMatchObject({ failure: { detail: GRADER_FAILURES.baseline } });
    expect(suite).toMatchObject({ failure: { detail: GRADER_FAILURES.baseline } });
    expect(unitTests).toMatchObject({ failure: { detail: GRADER_FAILURES.baselineUnits } });
  });

  it('stops the session when the clean app fails its hidden suite', async () => {
    const result = await gradingBaseline(
      { ...clean, hiddenSuite: suite(REGRESSION) },
      units().make,
    );

    expect(result).toStrictEqual({
      ok: false,
      failure: { type: 'grader', detail: GRADER_FAILURES.baseline },
      message: `the hidden suite fails on the clean app: ${REGRESSION}`,
    });
  });

  it("stops the session when the clean app's unit tests fail in the isolation, or the isolation does not isolate", async () => {
    const failing = units({
      unitTests: () => Promise.resolve({ ok: false, output: 'EROFS: node_modules/.vite' }),
    });
    const leaky = units({
      checkIsolation: () =>
        Promise.resolve({ ok: false, output: '/proc shows other processes: 3' }),
    });

    expect(await gradingBaseline(clean, failing.make)).toStrictEqual({
      ok: false,
      failure: { type: 'grader', detail: GRADER_FAILURES.baselineUnits },
      message: 'EROFS: node_modules/.vite',
    });
    expect(await gradingBaseline(clean, leaky.make)).toStrictEqual({
      ok: false,
      failure: { type: 'grader', detail: GRADER_FAILURES.isolation },
      message: '/proc shows other processes: 3',
    });
    expect(failing.calls.at(-1)).toBe('removed');
    expect(leaky.calls).toStrictEqual(['removed']);
  });

  it('lets any other error through', async () => {
    await expect(
      gradingBaseline({ ...clean, build: () => Promise.reject(new Error('a bug')) }, units().make),
    ).rejects.toThrow('a bug');
  });
});

describe("the grader's results in a run's record", () => {
  it('are a grade, or a failure of type `grader` with no grade, that the schema accepts', async () => {
    const good = graded(await grade(tools().value));
    const refused = graded(
      await grade(
        tools({
          listDiff: () =>
            Promise.resolve({ ok: true, output: '', stdout: '1\t0\tfixtures/shop/../a.ts\n' }),
        }).value,
      ),
    );
    // A hidden suite past its limit: both of its parts failed, with no test named.
    const overrun = graded(
      await grade(
        tools({
          hiddenSuite: () =>
            Promise.resolve({ ok: false as const, problem: 'past', timedOut: true as const }),
        }).value,
      ),
    );
    const stopped = await grade(tools({ appDigest: () => 'another app' }).value);
    if (stopped.ok) throw new Error('the grader did not stop');

    expect(problems(record({ grade: good }))).toStrictEqual([]);
    expect(problems(record({ grade: refused }))).toStrictEqual([]);
    expect(problems(record({ grade: overrun }))).toStrictEqual([]);
    expect(problems(record({ grade: null, infrastructureFailure: stopped.failure }))).toStrictEqual(
      [],
    );
    for (const detail of Object.values(GRADER_FAILURES)) {
      expect(
        problems(record({ grade: null, infrastructureFailure: { type: 'grader', detail } })),
        detail,
      ).toStrictEqual([]);
    }
  });
});
