// Tests of the grader's decisions, with tools that only record what they are asked: the parts of a
// grade, the order of its steps, the protected files put back and the changes outside `src/`.

import { describe, expect, it } from 'vitest';
import { diffSha256, REFUSED_DIFF } from '../../src/grader/grade.ts';
import {
  COPY,
  DIFF,
  EXPECTED,
  grade,
  graded,
  listing,
  REGRESSION,
  suite,
  tools,
} from './doubles.ts';

describe('gradeDiff', () => {
  it('grades a good fix as fixed, every part passed', async () => {
    const { value, calls } = tools();
    const grading = await grade(value);

    expect(grading).toStrictEqual({
      ok: true,
      grade: {
        fixed: true,
        parts: {
          expectedFailures: 'passed',
          regressions: 'passed',
          build: 'passed',
          unitTests: 'passed',
          lint: 'passed',
        },
        restored: [],
        outsideSrc: [],
        diffSha256: diffSha256(DIFF),
      },
      failed: [],
      log: { build: null, lint: null, unitTests: null, hiddenSuite: null },
      refused: null,
    });
    // The hidden suite before the unit tests, which run on a copy of their own, removed afterwards.
    expect(calls).toStrictEqual([
      'patch',
      'list',
      'apply',
      'build',
      'hidden suite',
      'lint',
      'unit copy',
      'unit patch',
      'unit list',
      'unit apply',
      'checkIsolation',
      'unit tests',
      'unit removed',
    ]);
  });

  it('grades as not fixed a change that leaves an expected failure, or breaks another test', async () => {
    const leaves = graded(await grade(tools({ hiddenSuite: suite(EXPECTED[0] ?? '') }).value));
    const breaks = graded(await grade(tools({ hiddenSuite: suite(REGRESSION) }).value));

    expect(leaves).toMatchObject({
      fixed: false,
      parts: { expectedFailures: 'failed', regressions: 'passed' },
    });
    expect(breaks).toMatchObject({
      fixed: false,
      parts: { expectedFailures: 'passed', regressions: 'failed' },
    });
  });

  it('gives the log the end of the output of a step that fails, with no absolute path', async () => {
    const { value } = tools({
      build: () =>
        Promise.resolve({ ok: false, output: `error at ${COPY}/fixtures/shop/src/main.ts` }),
    });
    const grading = await grade(value);
    const stopped = await grade(
      tools({ applyDiff: () => Promise.resolve({ ok: false, output: `${COPY}/a.ts: no` }) }).value,
    );

    expect(grading).toMatchObject({
      log: { build: 'error at <copy>/fixtures/shop/src/main.ts', lint: null, unitTests: null },
    });
    expect(stopped).toMatchObject({ ok: false, message: '<copy>/a.ts: no' });
  });

  it('grades as not fixed a change that breaks the lint or a unit test', async () => {
    const failing = () => Promise.resolve({ ok: false, output: 'it fails' });

    expect(graded(await grade(tools({ lint: failing }).value))).toMatchObject({
      fixed: false,
      parts: { lint: 'failed', unitTests: 'passed' },
    });
    expect(graded(await grade(tools({ unitTests: failing }).value))).toMatchObject({
      fixed: false,
      parts: { lint: 'passed', unitTests: 'failed' },
    });
  });

  it('fails both parts of a hidden suite past its limit, when the clean app stays within it, with its end in the log', async () => {
    const { value, calls } = tools({
      hiddenSuite: () =>
        Promise.resolve({
          ok: false as const,
          problem: `${COPY}/page never settled\nthe step ran past its limit of 600 s`,
          timedOut: true as const,
        }),
    });
    const grading = await grade(value);

    expect(grading).toMatchObject({
      ok: true,
      grade: {
        fixed: false,
        parts: { expectedFailures: 'failed', regressions: 'failed', build: 'passed' },
      },
      failed: [],
      log: {
        hiddenSuite: '<copy>/page never settled\nthe step ran past its limit of 600 s',
      },
    });
    expect(calls).toContain('clean suite');
  });

  it('runs no hidden test on an app that does not build, and still its lint and unit tests', async () => {
    const { value, calls } = tools({
      build: () => Promise.resolve({ ok: false, output: 'it does not build' }),
      hiddenSuite: () => Promise.reject(new Error('the hidden suite runs on a build')),
    });

    expect(graded(await grade(value))).toMatchObject({
      fixed: false,
      parts: {
        expectedFailures: 'not-run',
        regressions: 'not-run',
        build: 'failed',
        unitTests: 'passed',
        lint: 'passed',
      },
    });
    expect(calls).toContain('unit tests');
  });

  it('puts back the protected files that the agent changed, created or deleted, and says which', async () => {
    const { value, put, unitPut } = tools(
      {
        listDiff: () =>
          Promise.resolve({
            ok: true,
            output: '',
            stdout: `${listing('src/app/app.ts', 'src/app/app.spec.ts', 'package.json', 'src/app/new.spec.ts')} create mode 100644 fixtures/shop/src/app/new.spec.ts\n`,
          }),
        // The unit tests fail with the tests that the seeded copy holds.
        unitTests: () => Promise.resolve({ ok: false, output: 'a test fails' }),
      },
      { 'src/app/app.spec.ts': 'the seeded test', 'package.json': 'the seeded package' },
    );
    const result = graded(await grade(value));
    const seeded = [
      ['package.json', 'the seeded package'],
      ['src/app/app.spec.ts', 'the seeded test'],
      ['src/app/new.spec.ts', null],
    ];

    // In the grading copy, and in the unit tests' copy, where they run.
    expect(put).toStrictEqual(seeded);
    expect(unitPut).toStrictEqual(seeded);
    expect(result).toMatchObject({
      fixed: false,
      parts: { unitTests: 'failed' },
      restored: ['package.json', 'src/app/app.spec.ts', 'src/app/new.spec.ts'],
      outsideSrc: ['package.json'],
    });
  });

  it('names the changes outside `src/`, which may still fix the task', async () => {
    const { value } = tools({
      listDiff: () =>
        Promise.resolve({
          ok: true,
          output: '',
          stdout: listing('.gitignore', 'public/images/a.svg', 'src/app/app.ts'),
        }),
    });

    expect(graded(await grade(value))).toMatchObject({
      fixed: true,
      outsideSrc: ['.gitignore', 'public/images/a.svg'],
    });
  });

  it('grades the seeded copy as it is for an empty diff', async () => {
    const { value, calls } = tools({ hiddenSuite: suite(...EXPECTED) });

    expect(graded(await grade(value, new Uint8Array()))).toMatchObject({
      fixed: false,
      parts: { expectedFailures: 'failed' },
      diffSha256: diffSha256(new Uint8Array()),
    });
    expect(calls).not.toContain('list');
  });

  it('grades as not fixed, with no part run, a diff whose content it refuses, and applies none of it', async () => {
    const link = 'fixtures/shop/src/link';
    const { value, calls } = tools({
      listDiff: () =>
        Promise.resolve({
          ok: true,
          output: '',
          stdout: `1\t0\t${link}\n create mode 120000 ${link}\n`,
        }),
    });
    const grading = await grade(value);

    expect(grading).toStrictEqual({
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
        diffSha256: diffSha256(DIFF),
      },
      failed: [],
      log: { build: null, lint: null, unitTests: null, hiddenSuite: null },
      refused: {
        reason: REFUSED_DIFF,
        lines: `a change that the grader does not apply: create mode 120000 ${link}`,
      },
    });
    // Nothing applied, built, linted or tested after the defect's patch.
    expect(calls).toStrictEqual(['patch']);
  });
});
