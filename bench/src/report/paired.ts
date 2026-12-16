// The paired analyses of a study, as ADR 0017 fixes them. Each analysis is one function, named as
// `bench/power/analyses.md` names it, and each comes with its label: the Wilcoxon test is primary
// and its p-values are adjusted with Holm's method over B and C against A; the others are
// secondary or sensitivity analyses, with p-values left unadjusted. Every comparison gives the mean
// of the tasks' differences with its t interval, B against C as an exploratory one with no test,
// and the controls are read by the rule of ADR 0017 (decision 7). `each-run` and Miller's normal
// test are not read (decisions 4 and 8), so the report has no function for them.

import { ALPHA } from '../power.ts';
import type { Analysis } from '../power-analyses.ts';
import type { Condition } from '../runs/record.ts';
import {
  holm,
  mcnemarClustered,
  mcnemarFromCounts,
  meanInterval,
  pairedMean,
  signTest,
  wilson,
  wilcoxonSignedRankExact,
  type Interval,
  type MeanInterval,
} from '../stats.ts';
import type { Stratum } from '../defects/schema.ts';
import type { Majority, Study, TaskCell } from './outcomes.ts';

/** A comparison of two conditions: the second against the first, as B against A. */
export interface Comparison {
  readonly first: Condition;
  readonly second: Condition;
}

/** The two primary comparisons of study 1, adjusted together with Holm's method (ADR 0017). */
export const COMPARISONS: readonly Comparison[] = [
  { first: 'A', second: 'B' },
  { first: 'A', second: 'C' },
];

/** The exploratory comparison of the two servers, given its interval and no test. */
export const SERVERS: Comparison = { first: 'C', second: 'B' };

/** The label of each analysis (ADR 0017, decisions 1, 2, 7 and 8). */
export type Label = 'primary' | 'secondary' | 'sensitivity' | 'exploratory' | 'descriptive';

/** The analyses that the report gives: all of `analyses.md` but `each-run` and Miller's test. */
export type ReportAnalysis = Exclude<Analysis, 'each-run' | 'paired-normal'>;

/** Each analysis of a comparison with its label, in the order that the report gives them. */
export const REPORT_ANALYSES: readonly {
  readonly analysis: ReportAnalysis;
  readonly label: Label;
}[] = [
  { analysis: 'wilcoxon', label: 'primary' },
  { analysis: 'majority', label: 'secondary' },
  { analysis: 'sign', label: 'sensitivity' },
  { analysis: 'clustered-mcnemar', label: 'sensitivity' },
  { analysis: 'paired-t', label: 'sensitivity' },
];

/**
 * The tasks that may leave a primary comparison before the report says so: more than 4 of the 43
 * tasks in the test (ADR 0017, decision 4). The analysis does not change.
 */
export const MANY_LEFT_OUT = 4;

/** A task that enters a comparison, with its runs under the two conditions. */
export interface TaskPair {
  readonly task: string;
  readonly first: TaskCell;
  readonly second: TaskCell;
}

/** A task that leaves a comparison, and the outcome under the condition that leaves it out. */
export interface LeftOut {
  readonly task: string;
  readonly condition: Condition;
  readonly majority: Extract<Majority, 'incomplete' | 'none'>;
}

/** The result of one analysis of a comparison. */
export interface PairedResult {
  readonly analysis: ReportAnalysis;
  /** The tasks that the analysis reads. */
  readonly tasks: number;
  /** Its pairs: one per task, or one per pair of runs with the same repetition. */
  readonly pairs: number;
  /**
   * What favors each condition: the tasks fixed by it only, by majority, or with a larger share
   * fixed. For the clustered McNemar test, the tasks whose discordant runs lean to it: its pairs of
   * runs follow the repetition numbers, which mean nothing across conditions, and a count of them
   * would too, though its statistic does not.
   */
  readonly favorFirst: number;
  readonly favorSecond: number;
  /** The statistic that the p-value reads, or null when it reads the counts alone. */
  readonly statistic: { readonly name: string; readonly value: number } | null;
  /** Null when there are too few pairs for the test. */
  readonly pValue: number | null;
}

/**
 * The tasks of `study` in `strata` (by default, the paired strata of its options) that enter the
 * comparison: those with runs that count under both conditions, and not incomplete under either.
 * The others leave it, as ADR 0015 asks of a pair that stays incomplete, and the report lists them.
 * A tie enters, since only the majority analysis needs a majority.
 */
export function pairTasks(
  study: Study,
  { first, second }: Comparison,
  strata: readonly Stratum[] = study.options.pairedStrata,
): { entered: TaskPair[]; leftOut: LeftOut[] } {
  const entered: TaskPair[] = [];
  const leftOut: LeftOut[] = [];
  const included = new Set(strata);
  for (const { id, stratum } of study.tasks) {
    if (!included.has(stratum)) continue;
    const cells = { first: study.cell(id, first), second: study.cell(id, second) };
    let enters = true;
    for (const [condition, cell] of [
      [first, cells.first],
      [second, cells.second],
    ] as const) {
      if (cell.majority === 'incomplete' || cell.majority === 'none') {
        leftOut.push({ task: id, condition, majority: cell.majority });
        enters = false;
      }
    }
    if (enters) entered.push({ task: id, ...cells });
  }
  return { entered, leftOut };
}

/**
 * The difference in the share of fixed runs, second minus first. Computed as one division of
 * whole numbers, so equal fractions give the same number (2/5 and 4/10 alike) and the rank tests
 * see them tied with no tolerance.
 */
export function shareDifference({ first, second }: TaskPair): number {
  return (
    (second.fixed * first.counted - first.fixed * second.counted) / (first.counted * second.counted)
  );
}

/** The runs of the two conditions with the same repetition, each pair as [first, second] fixed. */
function runPairs({ first, second }: TaskPair): (readonly [boolean, boolean])[] {
  return [...first.byRepetition].flatMap(([repetition, fixed]) => {
    const other = second.byRepetition.get(repetition);
    return other === undefined ? [] : [[fixed, other] as const];
  });
}

/**
 * `majority`: the exact McNemar test on one pair per task, each condition counted as having fixed
 * the task when a strict majority of its runs did. A task with a tie under either condition has
 * no pair here.
 */
export function majorityTest(tasks: readonly TaskPair[]): PairedResult {
  const decided = tasks.filter(
    ({ first, second }) => first.majority !== 'tie' && second.majority !== 'tie',
  );
  const onlyFirst = decided.filter(
    ({ first, second }) => first.majority === 'fixed' && second.majority === 'not-fixed',
  ).length;
  const onlySecond = decided.filter(
    ({ first, second }) => first.majority === 'not-fixed' && second.majority === 'fixed',
  ).length;
  return {
    analysis: 'majority',
    tasks: decided.length,
    pairs: decided.length,
    favorFirst: onlyFirst,
    favorSecond: onlySecond,
    statistic: null,
    pValue: decided.length === 0 ? null : mcnemarFromCounts(onlyFirst, onlySecond).pValue,
  };
}

/**
 * `clustered-mcnemar`: the McNemar test on the pairs of runs with the same repetition, adjusted for
 * the runs of a task being alike (`mcnemarClustered`), with each task as a cluster. A large-sample
 * test.
 */
export function clusteredMcNemarTest(tasks: readonly TaskPair[]): PairedResult {
  const clusters = tasks
    .map(runPairs)
    .filter((pairs) => pairs.length > 0)
    .map((pairs) => ({
      pairs: pairs.length,
      onlyFirst: pairs.filter(([first, second]) => first && !second).length,
      onlySecond: pairs.filter(([first, second]) => !first && second).length,
    }));
  const { statistic, pValue } = mcnemarClustered(clusters);
  return {
    analysis: 'clustered-mcnemar',
    tasks: clusters.length,
    pairs: clusters.reduce((sum, cluster) => sum + cluster.pairs, 0),
    favorFirst: clusters.filter(({ onlyFirst, onlySecond }) => onlyFirst > onlySecond).length,
    favorSecond: clusters.filter(({ onlyFirst, onlySecond }) => onlySecond > onlyFirst).length,
    statistic: clusters.length === 0 ? null : { name: 'chi-square', value: statistic },
    pValue: clusters.length === 0 ? null : pValue,
  };
}

/** The counts of the share differences of `tasks` that favor each condition. */
function favoring(differences: readonly number[]): { favorFirst: number; favorSecond: number } {
  return {
    favorFirst: differences.filter((difference) => difference < 0).length,
    favorSecond: differences.filter((difference) => difference > 0).length,
  };
}

/**
 * `sign`: the exact sign test on each task's difference in the share of fixed runs: do the tasks
 * where the second condition did better outnumber those where the first did?
 */
export function signTestOfShares(tasks: readonly TaskPair[]): PairedResult {
  const differences = tasks.map(shareDifference);
  return {
    analysis: 'sign',
    tasks: tasks.length,
    pairs: tasks.length,
    ...favoring(differences),
    statistic: null,
    pValue: tasks.length === 0 ? null : signTest(differences).pValue,
  };
}

/**
 * `wilcoxon`, the primary test (ADR 0017, decision 1): the exact two-sided Wilcoxon signed-rank
 * test on the same differences, which also weighs how large each one is. Its statistic is W+, the
 * sum of the ranks of the differences that favor the second condition.
 */
export function wilcoxonTest(tasks: readonly TaskPair[]): PairedResult {
  const differences = tasks.map(shareDifference);
  const result = wilcoxonSignedRankExact(differences);
  return {
    analysis: 'wilcoxon',
    tasks: tasks.length,
    pairs: tasks.length,
    ...favoring(differences),
    statistic: tasks.length === 0 ? null : { name: 'W+', value: result.wPlus },
    pValue: tasks.length === 0 ? null : result.pValue,
  };
}

/**
 * `paired-t`: the mean of the same differences over its standard error, read against Student's t,
 * the paired t-test. It needs at least two tasks.
 */
export function pairedTTest(tasks: readonly TaskPair[]): PairedResult {
  const differences = tasks.map(shareDifference);
  const base = {
    analysis: 'paired-t' as const,
    tasks: tasks.length,
    pairs: tasks.length,
    ...favoring(differences),
  };
  if (tasks.length < 2) return { ...base, statistic: null, pValue: null };
  const result = pairedMean(differences);
  return { ...base, statistic: { name: 't', value: result.statistic }, pValue: result.tPValue };
}

/** Each analysis of the report, by its id. */
export const PAIRED_ANALYSES: Readonly<
  Record<ReportAnalysis, (tasks: readonly TaskPair[]) => PairedResult>
> = {
  wilcoxon: wilcoxonTest,
  majority: majorityTest,
  sign: signTestOfShares,
  'clustered-mcnemar': clusteredMcNemarTest,
  'paired-t': pairedTTest,
};

/** The mean of the differences of `tasks` with its 95% t interval, or null with no task. */
export function meanOfPairs(tasks: readonly TaskPair[]): MeanInterval | null {
  return tasks.length === 0 ? null : meanInterval(tasks.map(shareDifference));
}

/** A comparison: the tasks that enter and leave it, their mean difference and each analysis. */
export interface ComparisonResult extends Comparison {
  readonly entered: readonly TaskPair[];
  readonly leftOut: readonly LeftOut[];
  /**
   * The mean of the tasks' differences in the share of fixed runs, second minus first, with its
   * 95% t interval, unadjusted (ADR 0017, decision 7); null with no task.
   */
  readonly mean: MeanInterval | null;
  /** Each analysis of `REPORT_ANALYSES`, in its order. */
  readonly results: readonly PairedResult[];
}

/** Every analysis of `comparison` on `study`. */
export function compare(study: Study, comparison: Comparison): ComparisonResult {
  const { entered, leftOut } = pairTasks(study, comparison);
  return {
    ...comparison,
    entered,
    leftOut,
    mean: meanOfPairs(entered),
    results: REPORT_ANALYSES.map(({ analysis }) => PAIRED_ANALYSES[analysis](entered)),
  };
}

/** The tasks that leave a comparison, each once, whatever condition leaves it out. */
export function tasksLeftOut(result: Pick<ComparisonResult, 'leftOut'>): number {
  return new Set(result.leftOut.map(({ task }) => task)).size;
}

/** A primary comparison, with the p-value of the Wilcoxon test before and after Holm's method. */
export interface PrimaryRow {
  readonly comparison: ComparisonResult;
  readonly pValue: number | null;
  /** Null when the comparison has no p-value. */
  readonly adjusted: number | null;
  /** Whether the adjusted p-value is under the level of 0.05: the conclusion of ADR 0017. */
  readonly holds: boolean | null;
}

/**
 * The primary test of `study` (ADR 0017, decisions 1 and 2): the Wilcoxon test of B and of C
 * against A, adjusted together with Holm's method. The study fixes the family, not its data: a
 * comparison with no p-value, for want of runs or of tasks, counts as p = 1, so that it never
 * relaxes the other one. Testing B alone at 0.05, if C is left out for its cost (decision 3), will
 * need a field of the settings file that says so; none exists until that exit is taken.
 */
export function primaryTest(study: Study): PrimaryRow[] {
  const family = COMPARISONS.map((comparison) => compare(study, comparison));
  const pValues = family.map(
    (comparison) => comparison.results.find(({ analysis }) => analysis === 'wilcoxon')!.pValue,
  );
  const adjusted = holm(pValues.map((pValue) => pValue ?? 1));
  return family.map((comparison, index) => {
    const pValue = pValues[index] ?? null;
    const value = pValue === null ? null : adjusted[index]!;
    return { comparison, pValue, adjusted: value, holds: value === null ? null : value < ALPHA };
  });
}

/** The controls of a comparison against the tested tasks, and how ADR 0017 reads them. */
export interface ControlsResult extends Comparison {
  readonly entered: readonly TaskPair[];
  readonly leftOut: readonly LeftOut[];
  /** Each control's difference, second minus first, in the order of the ground truth. */
  readonly differences: readonly { readonly task: string; readonly difference: number }[];
  readonly mean: MeanInterval | null;
  /** The mean of the tested tasks' differences, which the rule reads; null with none. */
  readonly testedMean: number | null;
  /**
   * `tool` when the controls' mean reaches at least half of the tested tasks' mean, in the same
   * direction: part of the gain may come from having one more tool, not from its evidence.
   * `evidence` when it does not, and null when either mean is missing or the tested one is 0.
   */
  readonly reading: 'tool' | 'evidence' | null;
}

/**
 * Whether `controls` reaches at least half of `tested`, in the same direction (ADR 0017, decision
 * 7). Both are means of differences of whole runs, so a tolerance far under their smallest step
 * keeps an exact half from failing on a rounding.
 */
export function controlsReachHalf(controls: number, tested: number): boolean {
  if (tested === 0 || Math.sign(controls) !== Math.sign(tested)) return false;
  return 2 * Math.abs(controls) >= Math.abs(tested) - 1e-9;
}

/**
 * The controls of `comparison` (ADR 0011, decision 2, and ADR 0017, decision 7): the tasks of the
 * control stratum that are complete under both conditions, their differences, their mean with its
 * t interval, and the reading against `testedMean`, the mean of the tasks in the test.
 */
export function controls(
  study: Study,
  comparison: Comparison,
  testedMean: number | null,
): ControlsResult {
  const { entered, leftOut } = pairTasks(study, comparison, ['control']);
  const mean = meanOfPairs(entered);
  return {
    ...comparison,
    entered,
    leftOut,
    differences: entered.map((pair) => ({ task: pair.task, difference: shareDifference(pair) })),
    mean,
    testedMean,
    reading:
      mean === null || testedMean === null || testedMean === 0
        ? null
        : controlsReachHalf(mean.mean, testedMean)
          ? 'tool'
          : 'evidence',
  };
}

/** The tasks of the paired strata that one condition fixed by the majority of its runs. */
export interface MajorityShare {
  readonly condition: Condition;
  /** The tasks whose majority is decided, fixed or not fixed. */
  readonly decided: number;
  readonly fixed: number;
  /** Wilson's 95% interval, over tasks, which are independent; never over runs, which are not. */
  readonly interval: Interval;
}

/**
 * As description (ADR 0017, decision 7), the share of the paired strata's tasks that each
 * condition fixed by the majority of its runs, with Wilson's interval.
 */
export function majorityShares(study: Study): MajorityShare[] {
  const included = new Set(study.options.pairedStrata);
  const tasks = study.tasks.filter(({ stratum }) => included.has(stratum));
  return study.conditions.map((condition) => {
    const cells = tasks.map(({ id }) => study.cell(id, condition));
    const decided = cells.filter(
      ({ majority }) => majority === 'fixed' || majority === 'not-fixed',
    );
    const fixed = decided.filter(({ majority }) => majority === 'fixed').length;
    return {
      condition,
      decided: decided.length,
      fixed,
      interval: wilson(fixed, decided.length),
    };
  });
}
