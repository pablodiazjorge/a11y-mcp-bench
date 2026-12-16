// Tests of the paired analyses, on the study made by hand. Each expected number is worked out on
// paper in the comment above it, so that a wrong number cannot pass as a new reference.

import { describe, expect, it } from 'vitest';
import {
  parseGroundTruth,
  readStudy,
  type ReportOptions,
  type TaskCell,
} from '../../src/report/outcomes.ts';
import {
  compare,
  controls,
  controlsReachHalf,
  majorityShares,
  majorityTest,
  PAIRED_ANALYSES,
  pairTasks,
  primaryTest,
  REPORT_ANALYSES,
  shareDifference,
  tasksLeftOut,
  type PairedResult,
  type TaskPair,
} from '../../src/report/paired.ts';
import type { RunRecord } from '../../src/runs/record.ts';
import {
  axeRecords,
  axeTasks,
  EVERY_RUN,
  GROUND_TRUTH_TEXT,
  run,
  STUDY_OPTIONS,
  studyRecords,
} from './fixtures.ts';

const TASKS = parseGroundTruth(GROUND_TRUTH_TEXT);

function study(records: readonly RunRecord[] = studyRecords(), options = EVERY_RUN) {
  return readStudy(records, TASKS, options);
}

/** The results of `comparison`, by analysis. */
function results(result: ReturnType<typeof compare>): Record<string, PairedResult> {
  return Object.fromEntries(result.results.map((row) => [row.analysis, row]));
}

/** A cell with `fixed` of `counted` runs, each repetition in order. */
function cell(fixed: number, counted: number): TaskCell {
  return {
    runs: counted,
    counted,
    fixed,
    failures: 0,
    otherModel: 0,
    majority: 2 * fixed > counted ? 'fixed' : 2 * fixed < counted ? 'not-fixed' : 'tie',
    byRepetition: new Map(
      Array.from({ length: counted }, (_, index) => [index + 1, index < fixed] as const),
    ),
  };
}

describe('B against A, on the study made by hand', () => {
  // Runs that count, fixed out of counted, A then B: alt-text 1/3 and 3/3, focus-ring 0/3 and
  // 2/3, tab-order 2/3 and 2/2 (its third B run failed), label-control 3/3 and 2/3.
  const result = compare(study(), { first: 'A', second: 'B' });
  const by = results(result);

  it('pairs every task, and gives each analysis of the report in its order', () => {
    expect(result.entered.map((pair) => pair.task)).toEqual([
      'alt-text',
      'focus-ring',
      'tab-order',
      'label-control',
    ]);
    expect(result.leftOut).toEqual([]);
    expect(result.results.map((row) => row.analysis)).toEqual([
      'wilcoxon',
      'majority',
      'sign',
      'clustered-mcnemar',
      'paired-t',
    ]);
    expect(REPORT_ANALYSES.map(({ label }) => label)).toEqual([
      'primary',
      'secondary',
      'sensitivity',
      'sensitivity',
      'sensitivity',
    ]);
    // The differences, B minus A: 2/3, 2/3, 1/3 and -1/3; their mean is 1/3. Around it they are
    // 1/3, 1/3, 0 and -2/3, so the variance is (6/9) / 3 and the standard error sqrt(1/18). The
    // 0.975 quantile of t with 3 degrees of freedom is 3.182 in the table of the NIST/SEMATECH
    // e-Handbook (section 1.3.6.7.2), so the interval is 1/3 -/+ 0.750.
    expect(result.mean?.mean).toBeCloseTo(1 / 3, 12);
    expect(result.mean?.interval?.low).toBeCloseTo(1 / 3 - 3.182 * Math.sqrt(1 / 18), 3);
    expect(result.mean?.interval?.high).toBeCloseTo(1 / 3 + 3.182 * Math.sqrt(1 / 18), 3);
  });

  it('counts the tasks that one condition fixed by the majority of its runs', () => {
    // A fixes neither alt-text nor focus-ring, B fixes both, and both fix the other two: 0 and 2
    // discordant, so p = 2 · (1/2)^2 = 0.5.
    expect(by.majority).toEqual({
      analysis: 'majority',
      tasks: 4,
      pairs: 4,
      favorFirst: 0,
      favorSecond: 2,
      statistic: null,
      pValue: 0.5,
    });
  });

  it('pairs the runs with the same repetition', () => {
    // 3 + 3 + 2 + 3 = 11 pairs; only A fixed label-control 3, only B alt-text 2 and 3,
    // focus-ring 1 and 2 and tab-order 2: label-control leans to A, the three others to B.
    expect(by['clustered-mcnemar']).toMatchObject({ pairs: 11, favorFirst: 1, favorSecond: 3 });
    // Each task's (only A - only B) / pairs: -2/3, -2/3, -1/2 and 1/3, which add up to -1.5, with
    // squares that add up to 1.25: 2.25 / 1.25 = 1.8.
    expect(by['clustered-mcnemar']).toMatchObject({ tasks: 4, pairs: 11, favorFirst: 1 });
    expect(by['clustered-mcnemar']?.statistic?.value).toBeCloseTo(1.8, 12);
    expect(by['clustered-mcnemar']?.pValue).toBeCloseTo(0.17971249, 6);
  });

  it("reads each task's difference in the share of fixed runs", () => {
    // 3 tasks favor B and 1 favors A: p = 2 · (1 + 4) / 16 = 0.625.
    expect(by.sign).toMatchObject({ favorFirst: 1, favorSecond: 3, pValue: 0.625 });
    // The two sizes of 1/3 share ranks 1 and 2, those of 2/3 ranks 3 and 4: W+ = 3.5 + 3.5 +
    // 1.5 = 8.5. Of the 16 sums of the doubled ranks 7, 7, 3 and 3, 3 are 17 or more: p = 0.375.
    expect(by.wilcoxon).toMatchObject({ statistic: { name: 'W+', value: 8.5 }, pValue: 0.375 });
    // The mean 1/3 over its standard error, sqrt((2/9) / 4), is sqrt(2).
    expect(by['paired-t']?.statistic?.name).toBe('t');
    expect(by['paired-t']?.statistic?.value).toBeCloseTo(Math.SQRT2, 12);
    expect(by['paired-t']?.pValue).toBeCloseTo(0.25218, 4);
  });
});

describe('C against A, on the study made by hand', () => {
  // C: alt-text 2/3, focus-ring 1/3, tab-order 1/2 (a tie: its third run failed), label-control
  // 3/3.
  const by = results(compare(study(), { first: 'A', second: 'C' }));

  it('leaves the tie out of the majority analysis only', () => {
    // Of the 3 tasks with a majority, only alt-text is discordant, for C: p = 1.
    expect(by.majority).toMatchObject({ tasks: 3, favorFirst: 0, favorSecond: 1, pValue: 1 });
    // Differences 1/3, 1/3, 1/2 - 2/3 = -1/6 and 0: 2 for C, 1 for A, so p = 1.
    expect(by.sign).toMatchObject({ favorFirst: 1, favorSecond: 2, pValue: 1 });
    // Ranks 2.5, 2.5 and 1: W+ = 5, and 2 of the 8 sums of 5, 5 and 2 are 10 or more: p = 0.5.
    expect(by.wilcoxon).toMatchObject({ statistic: { value: 5 }, pValue: 0.5 });
    // The mean is 1/8 and its standard error 1/8.
    expect(by['paired-t']?.statistic?.value).toBeCloseTo(1, 12);
    expect(by['clustered-mcnemar']?.statistic?.value).toBeCloseTo(2, 12);
  });
});

describe('the options of the reference report, with 3 runs planned', () => {
  // The controls leave the paired strata, and tab-order has 2 runs that count under B and under
  // C, so it is incomplete there and leaves both comparisons: alt-text and focus-ring enter.
  const options = study(studyRecords(), STUDY_OPTIONS);

  it('compares B against A on alt-text and focus-ring', () => {
    const result = compare(options, { first: 'A', second: 'B' });
    expect(result.leftOut).toEqual([{ task: 'tab-order', condition: 'B', majority: 'incomplete' }]);
    const by = results(result);
    // Majority: B alone fixes both, so 0 and 2 and p = 0.5.
    expect(by.majority).toMatchObject({ tasks: 2, favorFirst: 0, favorSecond: 2, pValue: 0.5 });
    // 6 pairs of runs, all discordant ones for B, 2 per task: each task's difference is -2/3,
    // so (-4/3)^2 / (8/9) = 2.
    expect(by['clustered-mcnemar']).toMatchObject({ pairs: 6, favorFirst: 0, favorSecond: 2 });
    expect(by['clustered-mcnemar']?.statistic?.value).toBeCloseTo(2, 12);
    // Differences 2/3 and 2/3: both for B, so the sign test gives p = 2 / 4; they share ranks 1
    // and 2, W+ = 3, and 1 of the 4 sums of 3 and 3 is 6 or more: p = 0.5.
    expect(by.sign).toMatchObject({ favorFirst: 0, favorSecond: 2, pValue: 0.5 });
    expect(by.wilcoxon).toMatchObject({ statistic: { value: 3 }, pValue: 0.5 });
    // Equal differences: a mean of 2/3 with no interval, and a t statistic with no spread.
    expect(result.mean).toEqual({ n: 2, mean: 2 / 3, interval: null });
    expect(by['paired-t']).toMatchObject({
      statistic: { value: Number.POSITIVE_INFINITY },
      pValue: 0,
    });
  });

  it('compares C against A on the same tasks', () => {
    const result = compare(options, { first: 'A', second: 'C' });
    expect(result.leftOut).toEqual([{ task: 'tab-order', condition: 'C', majority: 'incomplete' }]);
    const by = results(result);
    // C fixes alt-text by majority, and neither fixes focus-ring: 0 and 1, so p = 1.
    expect(by.majority).toMatchObject({ tasks: 2, favorFirst: 0, favorSecond: 1, pValue: 1 });
    // Differences 1/3 and 1/3: p = 0.5 for the sign and Wilcoxon tests, W+ = 3.
    expect(by.sign).toMatchObject({ favorFirst: 0, favorSecond: 2, pValue: 0.5 });
    expect(by.wilcoxon).toMatchObject({ statistic: { value: 3 }, pValue: 0.5 });
    expect(result.mean).toEqual({ n: 2, mean: 1 / 3, interval: null });
    // One discordant run for C in each task: -1/3 each, so (-2/3)^2 / (2/9) = 2.
    expect(by['clustered-mcnemar']?.statistic?.value).toBeCloseTo(2, 12);
  });
});

describe('the tasks of a comparison', () => {
  it('leaves out a task that is incomplete or has no run that counts, under either condition', () => {
    const records = studyRecords().filter(
      (record) => !(record.task === 'focus-ring' && record.condition === 'C'),
    );
    const result = compare(study(records, { ...EVERY_RUN, repetitions: 3 }), {
      first: 'A',
      second: 'C',
    });
    expect(result.leftOut).toEqual([
      { task: 'focus-ring', condition: 'C', majority: 'none' },
      { task: 'tab-order', condition: 'C', majority: 'incomplete' },
    ]);
    expect(result.entered.map((pair) => pair.task)).toEqual(['alt-text', 'label-control']);
  });

  it('pairs only the strata in the options', () => {
    const options: ReportOptions = { ...EVERY_RUN, pairedStrata: ['axe-core', 'control'] };
    const { entered } = pairTasks(study(studyRecords(), options), { first: 'A', second: 'B' });
    expect(entered.map((pair) => pair.task)).toEqual(['alt-text', 'label-control']);
  });

  it('gives the same difference for the same fraction of runs', () => {
    const pair = (first: TaskCell, second: TaskCell): TaskPair => ({ task: 't', first, second });
    expect(shareDifference(pair(cell(0, 5), cell(2, 5)))).toBe(
      shareDifference(pair(cell(1, 10), cell(5, 10))),
    );
    expect(shareDifference(pair(cell(2, 3), cell(1, 2)))).toBe(-1 / 6);
  });
});

describe('an analysis with too few pairs', () => {
  it('gives no p-value with no task', () => {
    for (const { analysis } of REPORT_ANALYSES) {
      expect(PAIRED_ANALYSES[analysis]([])).toMatchObject({
        analysis,
        tasks: 0,
        pairs: 0,
        statistic: null,
        pValue: null,
      });
    }
  });

  it('gives the paired t-test no p-value with one task, and the others one', () => {
    const one = [{ task: 't', first: cell(0, 3), second: cell(3, 3) }];
    expect(PAIRED_ANALYSES['paired-t'](one).pValue).toBeNull();
    // One difference of 1, the largest rank: p = 2 / 2.
    expect(PAIRED_ANALYSES.wilcoxon(one).pValue).toBe(1);
    expect(majorityTest(one)).toMatchObject({ favorSecond: 1, pValue: 1 });
  });

  it('gives an infinite statistic when every difference is the same', () => {
    const same = ['t', 'u'].map((task) => ({ task, first: cell(0, 1), second: cell(1, 1) }));
    expect(PAIRED_ANALYSES['paired-t'](same)).toMatchObject({
      statistic: { name: 't', value: Number.POSITIVE_INFINITY },
      pValue: 0,
    });
  });

  it('leaves a task with a tie under the first condition out of the majority', () => {
    const tie = [{ task: 't', first: cell(1, 2), second: cell(2, 2) }];
    expect(majorityTest(tie)).toMatchObject({ tasks: 0, pValue: null });
  });
});

function axeStudy(count: number, conditions: readonly ('A' | 'B' | 'C')[]) {
  return readStudy(axeRecords(count, conditions), axeTasks(count), EVERY_RUN);
}

describe('the primary test', () => {
  it("adjusts the Wilcoxon test of B and C against A together with Holm's method", () => {
    // With 3 runs planned, both comparisons have p = 0.5 (above): Holm doubles the smaller, 1.
    const rows = primaryTest(study(studyRecords(), STUDY_OPTIONS));
    expect(
      rows.map(({ comparison, pValue, adjusted, holds }) => [
        `${comparison.second}-${comparison.first}`,
        pValue,
        adjusted,
        holds,
      ]),
    ).toEqual([
      ['B-A', 0.5, 1, false],
      ['C-A', 0.5, 1, false],
    ]);
  });

  it('holds a comparison whose adjusted p-value is under 0.05', () => {
    // Seven tasks that B fixes and A does not: p = 2 / 2^7 = 0.015625, doubled by Holm to
    // 0.03125, under 0.05. C fixes none, as A: p = 1.
    const rows = primaryTest(axeStudy(7, ['A', 'B', 'C']));
    expect(rows.map(({ pValue, adjusted, holds }) => [pValue, adjusted, holds])).toEqual([
      [0.015625, 0.03125, true],
      [1, 1, false],
    ]);
  });

  it("tells Holm's method from Bonferroni's", () => {
    // Seven tasks: B fixes all and A none, p = 2 / 2^7 = 0.015625; C fixes six of them, so six
    // differences of 1 and a 0, p = 2 / 2^6 = 0.03125. Holm doubles the smaller and keeps the
    // larger, so both hold; Bonferroni would double both, and C's 0.0625 would not.
    const records = axeRecords(7, ['A', 'B', 'C']).map((record) =>
      record.condition === 'C' && record.task !== 't7'
        ? run(record.task, 'C', 1, { record: { stratum: 'axe-core' } })
        : record,
    );
    const rows = primaryTest(readStudy(records, axeTasks(7), EVERY_RUN));
    expect(rows.map(({ pValue, adjusted, holds }) => [pValue, adjusted, holds])).toEqual([
      [0.015625, 0.03125, true],
      [0.03125, 0.03125, true],
    ]);
  });

  it('keeps C against A in the family when C has no run, at p = 1', () => {
    // Six tasks: p = 2 / 2^6 = 0.03125 for B, doubled to 0.0625 beside a comparison with no p-value,
    // so it does not hold. Testing B alone needs a field of the settings file that does not exist.
    const rows = primaryTest(axeStudy(6, ['A', 'B']));
    expect(
      rows.map(({ comparison, pValue, adjusted, holds }) => [
        comparison.second,
        pValue,
        adjusted,
        holds,
      ]),
    ).toEqual([
      ['B', 0.03125, 0.0625, false],
      ['C', null, null, null],
    ]);
  });

  it('counts a comparison with no p-value as 1 in the family, so that it relaxes nothing', () => {
    // C has runs, but none of a task that A ran, so C against A has no task and no p-value; B
    // against A is still adjusted as one of two: 0.015625 doubled.
    const records = axeRecords(7, ['A', 'B']);
    records.push(run('t8', 'C', 1, { record: { stratum: 'axe-core' } }));
    const rows = primaryTest(readStudy(records, axeTasks(8), EVERY_RUN));
    expect(rows.map(({ pValue, adjusted, holds }) => [pValue, adjusted, holds])).toEqual([
      [0.015625, 0.03125, true],
      [null, null, null],
    ]);
  });

  it('gives both comparisons with no p-value without a run of B or of C', () => {
    const records = studyRecords().filter(({ condition }) => condition === 'A');
    expect(primaryTest(study(records)).map(({ adjusted }) => adjusted)).toEqual([null, null]);
  });
});

describe('the controls', () => {
  it('give the difference of each control, and read their mean against the tested tasks', () => {
    // With 3 runs planned, label-control: B 2/3 and A 3/3, so -1/3; the tested tasks' mean is
    // +1/3, in the other direction. C fixes it as often as A: 0, under half of +2/9.
    const options = study(studyRecords(), STUDY_OPTIONS);
    const b = controls(options, { first: 'A', second: 'B' }, 1 / 3);
    expect(b.differences).toEqual([{ task: 'label-control', difference: -1 / 3 }]);
    expect(b.mean).toEqual({ n: 1, mean: -1 / 3, interval: null });
    expect(b.reading).toBe('evidence');
    const c = controls(options, { first: 'A', second: 'C' }, 2 / 9);
    expect(c.differences).toEqual([{ task: 'label-control', difference: 0 }]);
    expect(c.reading).toBe('evidence');
    expect(controls(options, { first: 'A', second: 'B' }, -0.5).reading).toBe('tool');
    expect(controls(options, { first: 'A', second: 'B' }, 0).reading).toBeNull();
    expect(controls(options, { first: 'A', second: 'B' }, null).reading).toBeNull();
  });

  it('read nothing with no control complete under both conditions', () => {
    const records = studyRecords().filter((record) => record.task !== 'label-control');
    const result = controls(study(records, STUDY_OPTIONS), { first: 'A', second: 'B' }, 1 / 3);
    expect(result).toMatchObject({ differences: [], mean: null, reading: null });
    expect(result.leftOut).toEqual([
      { task: 'label-control', condition: 'A', majority: 'none' },
      { task: 'label-control', condition: 'B', majority: 'none' },
    ]);
  });

  it('reach half at exactly half, in the same direction only', () => {
    // 0.1 + 0.2 is a hair over 0.3 in floating point, and its half a hair under 0.15.
    expect(controlsReachHalf(0.15, 0.1 + 0.2)).toBe(true);
    expect(controlsReachHalf(0.1499, 0.3)).toBe(false);
    expect(controlsReachHalf(0.3, 0.3)).toBe(true);
    expect(controlsReachHalf(-0.2, -0.4)).toBe(true);
    expect(controlsReachHalf(-0.2, 0.4)).toBe(false);
    expect(controlsReachHalf(0, 0.4)).toBe(false);
    expect(controlsReachHalf(0.2, 0)).toBe(false);
  });
});

describe('the tasks fixed by majority', () => {
  it("give each condition's share of the decided tasks with Wilson's interval", () => {
    // With 3 runs planned and no controls: A fixes tab-order of its 3 decided tasks; B fixes its
    // 2 (tab-order is incomplete); C fixes alt-text of 2.
    const shares = majorityShares(study(studyRecords(), STUDY_OPTIONS));
    expect(shares.map(({ condition, decided, fixed }) => [condition, decided, fixed])).toEqual([
      ['A', 3, 1],
      ['B', 2, 2],
      ['C', 2, 1],
    ]);
    // Wilson's interval of 2 of 2 starts at 2 / (2 + z^2), with z = 1.96.
    expect(shares[1]?.interval.low).toBeCloseTo(2 / (2 + 1.959963984540054 ** 2), 12);
    expect(shares[1]?.interval.high).toBe(1);
  });

  it('read only the paired strata', () => {
    const options: ReportOptions = { ...STUDY_OPTIONS, pairedStrata: ['control'] };
    const shares = majorityShares(study(studyRecords(), options));
    expect(shares.map(({ decided, fixed }) => [decided, fixed])).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
  });
});

describe('the tasks that leave a comparison', () => {
  it('count each task once, whatever condition leaves it out', () => {
    const left = (task: string, condition: 'A' | 'B') => ({
      task,
      condition,
      majority: 'none' as const,
    });
    expect(tasksLeftOut({ leftOut: [left('t', 'A'), left('t', 'B'), left('u', 'B')] })).toBe(2);
    expect(tasksLeftOut({ leftOut: [] })).toBe(0);
  });
});
