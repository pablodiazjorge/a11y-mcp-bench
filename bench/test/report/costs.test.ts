// Tests of the analysis of cost and time, on the study made by hand and on ratios worked out on
// paper in the comment above each expected number.

import { describe, expect, it } from 'vitest';
import { costAndTime, ratioAnalysis } from '../../src/report/costs.ts';
import { parseGroundTruth, readStudy, type ReportOptions } from '../../src/report/outcomes.ts';
import { session, sessionResult } from '../runs/fixtures.ts';
import { GROUND_TRUTH_TEXT, run, STUDY_OPTIONS, studyRecords } from './fixtures.ts';

const TASKS = parseGroundTruth(GROUND_TRUTH_TEXT);

describe('ratioAnalysis', () => {
  it('gives the Hodges-Lehmann ratio and the Wilcoxon test on the logarithms', () => {
    // Ratios 2, 2 and 4: logarithms a, a and 2a, with a = ln 2. The Walsh averages are a, a, 1.5a,
    // a, 1.5a and 2a, whose median is (a + 1.5a) / 2 = 1.25a, so the ratio is 2^1.25. All three
    // favor the second: W+ = 6, and 1 of the 8 sign patterns reaches it, so p = 2 / 8.
    const result = ratioAnalysis([
      { first: 1, second: 2 },
      { first: 0.5, second: 1 },
      { first: 1, second: 4 },
    ]);
    expect(result).toMatchObject({ tasks: 3, withoutRatio: 0, pValue: 0.25, interval: null });
    expect(result.ratio).toBeCloseTo(2 ** 1.25, 12);
  });

  it('gives an interval from 6 tasks, the fewest with a 95% level', () => {
    const pairs = [1, 1.5, 2, 2.5, 3, 4].map((second) => ({ first: 1, second }));
    const result = ratioAnalysis(pairs);
    // With 6 differences the exact interval runs from the smallest Walsh average to the largest.
    expect(result.interval?.low).toBeCloseTo(1, 12);
    expect(result.interval?.high).toBeCloseTo(4, 12);
  });

  it('leaves out a task with no mean, or a mean of 0, under either condition', () => {
    const result = ratioAnalysis([
      { first: null, second: 2 },
      { first: 1, second: null },
      { first: 0, second: 1 },
      { first: 1, second: 1 },
    ]);
    // The one ratio left is 1: a logarithm of 0, which the Wilcoxon test drops, so p = 1.
    expect(result).toMatchObject({ tasks: 1, withoutRatio: 3, pValue: 1, ratio: 1 });
    expect(ratioAnalysis([{ first: null, second: null }])).toEqual({
      tasks: 0,
      withoutRatio: 1,
      pValue: null,
      ratio: null,
      interval: null,
    });
  });

  it('counts as zero a difference of logarithms under 0.001', () => {
    // Six ratios of 1.0005, whose logarithms are about 0.0005: counted as zero, so p = 1. Six of
    // 1.002 all favor the second condition: p = 2 / 2^6.
    const close = Array.from({ length: 6 }, () => ({ first: 1, second: 1.0005 }));
    expect(ratioAnalysis(close).pValue).toBe(1);
    const apart = Array.from({ length: 6 }, () => ({ first: 1, second: 1.002 }));
    expect(ratioAnalysis(apart).pValue).toBe(2 / 64);
  });
});

describe('costAndTime, on the study made by hand', () => {
  // With 3 runs planned and no controls, B against A pairs alt-text and focus-ring. Every run of
  // A costs 0.20 USD, and every run of B 0.40, but focus-ring's third run under B, cut at its
  // time limit, reports no cost: each task's ratio is 2.
  const study = readStudy(studyRecords(), TASKS, STUDY_OPTIONS);
  const b = costAndTime(study, { first: 'A', second: 'B' });

  it('gives the ratio of the cost, and of the time of the runs that report a cost', () => {
    expect(b.tasks).toBe(2);
    // Two equal logarithms ln 2, both positive: W+ = 3 of a total of 3, so p = 2 / 4.
    expect(b.cost).toMatchObject({ tasks: 2, withoutRatio: 0, pValue: 0.5, interval: null });
    expect(b.cost.ratio).toBeCloseTo(2, 12);
    // Every run that reports a cost took the same time: ratios of 1, and no difference to test.
    expect(b.time).toMatchObject({ tasks: 2, pValue: 1, ratio: 1 });
  });

  it('counts the runs with no cost, and gives them the cap past 5% of a condition', () => {
    expect(b.noCost).toEqual([
      { condition: 'A', runs: 6, withoutCost: 0 },
      { condition: 'B', runs: 6, withoutCost: 1 },
    ]);
    // 1 of 6 is over 5%: focus-ring's mean under B becomes (0.4 + 0.4 + 5) / 3, a ratio of
    // 29/3. Logarithms a = ln 2 and b = ln(29/3): the Walsh averages a, (a + b) / 2 and b, whose
    // median is (a + b) / 2, so the ratio is sqrt(2 * 29/3). Both favor B: p = 2 / 4.
    expect(b.capped?.ratio).toBeCloseTo(Math.sqrt((2 * 29) / 3), 12);
    expect(b.capped?.pValue).toBe(0.5);
  });

  it('gives no capped cost when no condition passes 5% of runs with no cost', () => {
    const c = costAndTime(study, { first: 'A', second: 'C' });
    expect(c.noCost.map(({ withoutCost }) => withoutCost)).toEqual([0, 0]);
    expect(c.capped).toBeNull();
    // C costs 0.30 against 0.20: a ratio of 1.5.
    expect(c.cost.ratio).toBeCloseTo(1.5, 12);
  });

  it('gives no capped cost when the options give no cap', () => {
    const options: ReportOptions = { ...STUDY_OPTIONS, costCapUsd: null };
    const result = costAndTime(readStudy(studyRecords(), TASKS, options), {
      first: 'A',
      second: 'B',
    });
    expect(result.capped).toBeNull();
  });

  it('reads only the runs that count', () => {
    // A run of B that another model answered, at a cost of 4.00 USD, out of a study that leaves
    // such runs out: its task is then incomplete under B and leaves the comparison.
    const records = [
      run('alt-text', 'A', 1),
      run('alt-text', 'B', 1, {
        session: session(
          { servedModels: ['claude-haiku-5-5'], result: sessionResult({ costUsd: 4 }) },
          'B',
        ),
      }),
      run('focus-ring', 'A', 1),
      run('focus-ring', 'B', 1),
    ];
    const options: ReportOptions = { ...STUDY_OPTIONS, repetitions: 1, otherModel: 'leave-out' };
    const result = costAndTime(readStudy(records, TASKS, options), { first: 'A', second: 'B' });
    expect(result.tasks).toBe(1);
    expect(result.cost.ratio).toBeCloseTo(2, 12);
  });
});
