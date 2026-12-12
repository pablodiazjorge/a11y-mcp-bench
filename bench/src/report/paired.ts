// The paired analyses of two conditions on the same tasks, one function per analysis, named as
// `bench/power/analyses.md` names them, so that the preregistration can name the one it takes as
// primary. Each reads only the tasks that enter the comparison and the tests of `stats.ts`; none
// adjusts its p-value for other comparisons, and none is marked primary here.

import { ANALYSES, type Analysis } from '../power-analyses.ts';
import type { Condition } from '../runs/record.ts';
import {
  mcnemarClustered,
  mcnemarFromCounts,
  pairedMean,
  signTest,
  wilcoxonSignedRankExact,
} from '../stats.ts';
import type { Majority, Study, TaskCell } from './outcomes.ts';

/** A comparison of two conditions: the second against the first, as B against A. */
export interface Comparison {
  readonly first: Condition;
  readonly second: Condition;
}

/**
 * The comparisons of study 1 (ADR 0011, decision 3), whichever of them the preregistration makes
 * primary.
 */
export const COMPARISONS: readonly Comparison[] = [
  { first: 'A', second: 'B' },
  { first: 'A', second: 'C' },
];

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
  readonly analysis: Analysis;
  /** The tasks that the analysis reads. */
  readonly tasks: number;
  /** Its pairs: one per task, or one per pair of runs with the same repetition. */
  readonly pairs: number;
  /** The pairs that favor each condition: fixed in it only, or with a larger share fixed. */
  readonly favorFirst: number;
  readonly favorSecond: number;
  /** The statistic that the p-value reads, or null when it reads the counts alone. */
  readonly statistic: { readonly name: string; readonly value: number } | null;
  /** Null when there are too few pairs for the test. */
  readonly pValue: number | null;
}

/**
 * The tasks of `study` in the paired strata that enter the comparison: those with runs that count
 * under both conditions, and not incomplete under either. The others leave it, as ADR 0015 asks of
 * a pair that stays incomplete, and the report lists them. A tie enters, since only the majority
 * analysis needs a majority.
 */
export function pairTasks(
  study: Study,
  { first, second }: Comparison,
): { entered: TaskPair[]; leftOut: LeftOut[] } {
  const entered: TaskPair[] = [];
  const leftOut: LeftOut[] = [];
  const strata = new Set(study.options.pairedStrata);
  for (const { id, stratum } of study.tasks) {
    if (!strata.has(stratum)) continue;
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
 * `each-run`: the exact McNemar test with every pair of runs of a task with the same repetition as
 * its own pair, which treats the runs of a task as independent.
 */
export function eachRunTest(tasks: readonly TaskPair[]): PairedResult {
  const byTask = tasks.map(runPairs).filter((pairs) => pairs.length > 0);
  const pairs = byTask.flat();
  const onlyFirst = pairs.filter(([first, second]) => first && !second).length;
  const onlySecond = pairs.filter(([first, second]) => !first && second).length;
  return {
    analysis: 'each-run',
    tasks: byTask.length,
    pairs: pairs.length,
    favorFirst: onlyFirst,
    favorSecond: onlySecond,
    statistic: null,
    pValue: pairs.length === 0 ? null : mcnemarFromCounts(onlyFirst, onlySecond).pValue,
  };
}

/**
 * `clustered-mcnemar`: the McNemar test on the same pairs of runs, adjusted for the runs of a task
 * being alike (`mcnemarClustered`), with each task as a cluster. A large-sample test.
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
    favorFirst: clusters.reduce((sum, cluster) => sum + cluster.onlyFirst, 0),
    favorSecond: clusters.reduce((sum, cluster) => sum + cluster.onlySecond, 0),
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
 * `wilcoxon`: the exact Wilcoxon signed-rank test on the same differences, which also weighs how
 * large each one is. Its statistic is W+, the sum of the ranks of the differences that favor the
 * second condition.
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
 * The paired test of the mean of the same differences, read against the normal distribution
 * (`paired-normal`, Miller's large-sample rule) or against Student's t (`paired-t`). It needs at
 * least two tasks.
 */
function pairedTest(
  tasks: readonly TaskPair[],
  analysis: 'paired-normal' | 'paired-t',
): PairedResult {
  const differences = tasks.map(shareDifference);
  const base = { analysis, tasks: tasks.length, pairs: tasks.length, ...favoring(differences) };
  if (tasks.length < 2) return { ...base, statistic: null, pValue: null };
  const result = pairedMean(differences);
  return {
    ...base,
    statistic: { name: analysis === 'paired-normal' ? 'z' : 't', value: result.statistic },
    pValue: analysis === 'paired-normal' ? result.normalPValue : result.tPValue,
  };
}

/** `paired-normal`: the mean difference over its standard error, against the normal curve. */
export function pairedNormalTest(tasks: readonly TaskPair[]): PairedResult {
  return pairedTest(tasks, 'paired-normal');
}

/** `paired-t`: the same statistic against Student's t, the paired t-test. */
export function pairedTTest(tasks: readonly TaskPair[]): PairedResult {
  return pairedTest(tasks, 'paired-t');
}

/** Each analysis, by its id. */
export const PAIRED_ANALYSES: Readonly<
  Record<Analysis, (tasks: readonly TaskPair[]) => PairedResult>
> = {
  majority: majorityTest,
  'each-run': eachRunTest,
  sign: signTestOfShares,
  wilcoxon: wilcoxonTest,
  'clustered-mcnemar': clusteredMcNemarTest,
  'paired-normal': pairedNormalTest,
  'paired-t': pairedTTest,
};

/** A comparison: the tasks that enter and leave it, their mean difference and each analysis. */
export interface ComparisonResult extends Comparison {
  readonly entered: readonly TaskPair[];
  readonly leftOut: readonly LeftOut[];
  /**
   * The mean of the tasks' differences in the share of fixed runs, second minus first; null with
   * no task.
   */
  readonly meanDifference: number | null;
  readonly results: readonly PairedResult[];
}

/** Every analysis of `comparison` on `study`. */
export function compare(study: Study, comparison: Comparison): ComparisonResult {
  const { entered, leftOut } = pairTasks(study, comparison);
  const differences = entered.map(shareDifference);
  return {
    ...comparison,
    entered,
    leftOut,
    meanDifference:
      differences.length === 0
        ? null
        : differences.reduce((sum, difference) => sum + difference, 0) / differences.length,
    results: ANALYSES.map((analysis) => PAIRED_ANALYSES[analysis](entered)),
  };
}
