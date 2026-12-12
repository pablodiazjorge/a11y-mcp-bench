// Tests of the paired analyses, on the study made by hand. Each expected number is worked out on
// paper in the comment above it, so that a wrong number cannot pass as a new reference.

import { describe, expect, it } from 'vitest';
import { ANALYSES } from '../../src/power-analyses.ts';
import {
  parseGroundTruth,
  readStudy,
  type ReportOptions,
  type TaskCell,
} from '../../src/report/outcomes.ts';
import {
  compare,
  majorityTest,
  PAIRED_ANALYSES,
  pairTasks,
  shareDifference,
  type PairedResult,
  type TaskPair,
} from '../../src/report/paired.ts';
import type { RunRecord } from '../../src/runs/record.ts';
import { EVERY_RUN, GROUND_TRUTH_TEXT, STUDY_OPTIONS, studyRecords } from './fixtures.ts';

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

  it('pairs every task, and gives every analysis in the order of analyses.md', () => {
    expect(result.entered.map((pair) => pair.task)).toEqual([
      'alt-text',
      'focus-ring',
      'tab-order',
      'label-control',
    ]);
    expect(result.leftOut).toEqual([]);
    expect(result.results.map((row) => row.analysis)).toEqual(ANALYSES);
    // The differences, B minus A: 2/3, 2/3, 1/3 and -1/3; their mean is 1/3.
    expect(result.meanDifference).toBeCloseTo(1 / 3, 12);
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
    // focus-ring 1 and 2 and tab-order 2: 1 and 5, so p = 2 · (1 + 6) / 64 = 0.21875.
    expect(by['each-run']).toMatchObject({ tasks: 4, pairs: 11, favorFirst: 1, favorSecond: 5 });
    expect(by['each-run']?.pValue).toBeCloseTo(0.21875, 12);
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
    expect(by['paired-normal']?.statistic?.value).toBeCloseTo(Math.SQRT2, 12);
    expect(by['paired-normal']?.pValue).toBeCloseTo(0.15729921, 6);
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
    expect(by['each-run']).toMatchObject({ tasks: 4, pairs: 11, favorSecond: 2, pValue: 0.5 });
    // Differences 1/3, 1/3, 1/2 - 2/3 = -1/6 and 0: 2 for C, 1 for A, so p = 1.
    expect(by.sign).toMatchObject({ favorFirst: 1, favorSecond: 2, pValue: 1 });
    // Ranks 2.5, 2.5 and 1: W+ = 5, and 2 of the 8 sums of 5, 5 and 2 are 10 or more: p = 0.5.
    expect(by.wilcoxon).toMatchObject({ statistic: { value: 5 }, pValue: 0.5 });
    // The mean is 1/8 and its standard error 1/8.
    expect(by['paired-normal']?.statistic?.value).toBeCloseTo(1, 12);
    expect(by['clustered-mcnemar']?.statistic?.value).toBeCloseTo(2, 12);
  });
});

describe('the options of the reference report, with 3 runs planned', () => {
  // tab-order has 2 runs that count under B and under C, so it is incomplete there and leaves
  // both comparisons; the other three tasks enter.
  const options = study(studyRecords(), STUDY_OPTIONS);

  it('compares B against A on alt-text, focus-ring and label-control', () => {
    const result = compare(options, { first: 'A', second: 'B' });
    expect(result.leftOut).toEqual([{ task: 'tab-order', condition: 'B', majority: 'incomplete' }]);
    const by = results(result);
    // Majority: B alone fixes alt-text and focus-ring, so 0 and 2 and p = 0.5.
    expect(by.majority).toMatchObject({ tasks: 3, favorFirst: 0, favorSecond: 2, pValue: 0.5 });
    // 9 pairs of runs: only A fixed label-control 3, only B 4 runs: p = 2 · (1 + 5) / 32.
    expect(by['each-run']).toMatchObject({ pairs: 9, favorFirst: 1, favorSecond: 4 });
    expect(by['each-run']?.pValue).toBeCloseTo(0.375, 12);
    // -2/3, -2/3 and 1/3 add up to -1, with squares that add up to 1.
    expect(by['clustered-mcnemar']?.statistic?.value).toBeCloseTo(1, 12);
    // Differences 2/3, 2/3 and -1/3: 2 for B and 1 for A, so p = 1; W+ = 2.5 + 2.5 = 5, and 2
    // of the 8 sums of the doubled ranks 5, 5 and 2 are 10 or more: p = 0.5.
    expect(by.sign).toMatchObject({ favorFirst: 1, favorSecond: 2, pValue: 1 });
    expect(by.wilcoxon).toMatchObject({ statistic: { value: 5 }, pValue: 0.5 });
    // Mean 1/3, standard error sqrt((1/3) / 3) = 1/3: z = t = 1, and with 2 degrees of freedom
    // p = 1 - 1 / sqrt(3).
    expect(result.meanDifference).toBeCloseTo(1 / 3, 12);
    expect(by['paired-t']?.statistic?.value).toBeCloseTo(1, 12);
    expect(by['paired-t']?.pValue).toBeCloseTo(1 - 1 / Math.sqrt(3), 6);
  });

  it('compares C against A on the same tasks, with no tie left', () => {
    const result = compare(options, { first: 'A', second: 'C' });
    expect(result.leftOut).toEqual([{ task: 'tab-order', condition: 'C', majority: 'incomplete' }]);
    const by = results(result);
    expect(by.majority).toMatchObject({ tasks: 3, favorFirst: 0, favorSecond: 1, pValue: 1 });
    expect(by['each-run']).toMatchObject({ pairs: 9, favorFirst: 0, favorSecond: 2, pValue: 0.5 });
    // Differences 1/3, 1/3 and 0: the sign test sees 2 for C and none for A, p = 2 / 4; the two
    // tied sizes share ranks 1 and 2, W+ = 3, and 1 of the 4 sums of 3 and 3 is 6: p = 0.5.
    expect(by.sign).toMatchObject({ favorFirst: 0, favorSecond: 2, pValue: 0.5 });
    expect(by.wilcoxon).toMatchObject({ statistic: { value: 3 }, pValue: 0.5 });
    // Mean 2/9, standard error sqrt((1/27) / 3) = 1/9: z = 2.
    expect(result.meanDifference).toBeCloseTo(2 / 9, 12);
    expect(by['paired-normal']?.statistic?.value).toBeCloseTo(2, 12);
    expect(by['paired-normal']?.pValue).toBeCloseTo(0.04550026, 6);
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
    for (const analysis of ANALYSES) {
      expect(PAIRED_ANALYSES[analysis]([])).toMatchObject({
        analysis,
        tasks: 0,
        pairs: 0,
        statistic: null,
        pValue: null,
      });
    }
  });

  it('gives the paired tests no p-value with one task, and the others one', () => {
    const one = [{ task: 't', first: cell(0, 3), second: cell(3, 3) }];
    expect(PAIRED_ANALYSES['paired-normal'](one).pValue).toBeNull();
    expect(PAIRED_ANALYSES['paired-t'](one).pValue).toBeNull();
    // 3 pairs, all for the second condition: p = 2 / 8.
    expect(PAIRED_ANALYSES['each-run'](one).pValue).toBeCloseTo(0.25, 12);
    expect(majorityTest(one)).toMatchObject({ favorSecond: 1, pValue: 1 });
  });

  it('gives an infinite statistic when every difference is the same', () => {
    const same = ['t', 'u'].map((task) => ({ task, first: cell(0, 1), second: cell(1, 1) }));
    expect(PAIRED_ANALYSES['paired-normal'](same)).toMatchObject({
      statistic: { name: 'z', value: Number.POSITIVE_INFINITY },
      pValue: 0,
    });
  });

  it('leaves a task with a tie under the first condition out of the majority', () => {
    const tie = [{ task: 't', first: cell(1, 2), second: cell(2, 2) }];
    expect(majorityTest(tie)).toMatchObject({ tasks: 0, pValue: null });
  });
});
