// The secondary analysis of cost and time (ADR 0017, decision 8), unadjusted. For each task that
// enters a comparison, the mean list-price equivalent cost of its runs that report one under each
// condition, and the mean wall time of the same runs; then, over the tasks, the Wilcoxon test on
// the logarithm of the ratio of the second condition to the first, and the Hodges-Lehmann estimate
// of that ratio with its exact 95% interval. Cost and time are continuous, so the Hodges-Lehmann
// estimate suffers none of the ties that it suffers with shares of runs.

import type { Condition } from '../runs/record.ts';
import { hodgesLehmann, hodgesLehmannInterval, wilcoxonSignedRankExact } from '../stats.ts';
import { counts, type Study } from './outcomes.ts';
import { pairTasks, type Comparison } from './paired.ts';

/** Differences of the logarithm of a ratio up to this size count as zero in the Wilcoxon test. */
export const LOG_RATIO_TOLERANCE = 0.001;

/**
 * The share of a condition's runs with no cost above which a sensitivity analysis gives those runs
 * the cost cap (ADR 0017, decision 8).
 */
export const NO_COST_SHARE = 0.05;

/** The ratio of the second condition to the first, over the tasks of a comparison. */
export interface RatioAnalysis {
  /** The tasks with a ratio: a mean above 0 under both conditions. */
  readonly tasks: number;
  /** The tasks with no ratio: no run that reports a cost, or a mean of 0, under either. */
  readonly withoutRatio: number;
  /** The Wilcoxon test on the logarithms of the ratios; null with no task. */
  readonly pValue: number | null;
  /** The Hodges-Lehmann estimate of the ratio; null with no task. */
  readonly ratio: number | null;
  /** Its exact 95% interval; null with too few tasks for that level. */
  readonly interval: { readonly low: number; readonly high: number } | null;
}

/** The runs of one condition that count, and how many of them report no cost. */
export interface NoCost {
  readonly condition: Condition;
  readonly runs: number;
  readonly withoutCost: number;
}

/** The cost and the time of one comparison. */
export interface CostComparison extends Comparison {
  /** The tasks that enter the comparison, as for its paired analyses. */
  readonly tasks: number;
  /** Under the first condition, then the second, over the runs of those tasks that count. */
  readonly noCost: readonly [NoCost, NoCost];
  readonly cost: RatioAnalysis;
  readonly time: RatioAnalysis;
  /**
   * The cost again, with the runs that report none at the cost cap: a sensitivity analysis, given
   * when they pass 5% of the runs under either condition; null otherwise.
   */
  readonly capped: RatioAnalysis | null;
}

/** The analysis of the ratios of `pairs`, each a task's mean under the first and second condition. */
export function ratioAnalysis(
  pairs: readonly { readonly first: number | null; readonly second: number | null }[],
): RatioAnalysis {
  const logs = pairs.flatMap(({ first, second }) =>
    first !== null && second !== null && first > 0 && second > 0 ? [Math.log(second / first)] : [],
  );
  if (logs.length === 0) {
    return { tasks: 0, withoutRatio: pairs.length, pValue: null, ratio: null, interval: null };
  }
  const interval = hodgesLehmannInterval(logs, 0.95);
  return {
    tasks: logs.length,
    withoutRatio: pairs.length - logs.length,
    pValue: wilcoxonSignedRankExact(logs, LOG_RATIO_TOLERANCE).pValue,
    ratio: Math.exp(hodgesLehmann(logs)),
    interval:
      interval === null ? null : { low: Math.exp(interval.low), high: Math.exp(interval.high) },
  };
}

function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** What the analysis reads of a run that counts: its cost, or null when it reports none, and time. */
interface RunCost {
  readonly cost: number | null;
  readonly wallMs: number;
}

/** The cost and time of `comparison` on `study`, over the tasks that enter it. */
export function costAndTime(study: Study, comparison: Comparison): CostComparison {
  const { entered } = pairTasks(study, comparison);
  const runs = (task: string, condition: Condition): RunCost[] =>
    study.latest.flatMap((record) => {
      const { agent } = record;
      return record.task === task &&
        record.condition === condition &&
        agent !== null &&
        counts(record, study.options)
        ? [{ cost: agent.result?.costUsd ?? null, wallMs: agent.wallMs }]
        : [];
    });
  const byTask = entered.map(({ task }) => ({
    first: runs(task, comparison.first),
    second: runs(task, comparison.second),
  }));
  const noCostOf = (condition: Condition, of: readonly RunCost[]): NoCost => ({
    condition,
    runs: of.length,
    withoutCost: of.filter(({ cost }) => cost === null).length,
  });
  const noCost: [NoCost, NoCost] = [
    noCostOf(
      comparison.first,
      byTask.flatMap(({ first }) => first),
    ),
    noCostOf(
      comparison.second,
      byTask.flatMap(({ second }) => second),
    ),
  ];
  /**
   * Each task's means of `pick` over its runs that report a cost, and, with `cap`, over every run,
   * the cap standing for a cost that is missing.
   */
  const means = (pick: (run: RunCost, cost: number) => number, cap: number | null = null) =>
    byTask.map(({ first, second }) => {
      const of = (list: readonly RunCost[]): number | null =>
        mean(
          list.flatMap((run) => {
            const cost = run.cost ?? cap;
            return cost === null ? [] : [pick(run, cost)];
          }),
        );
      return { first: of(first), second: of(second) };
    });
  const cap = study.options.costCapUsd;
  const capNeeded = noCost.some(
    ({ runs: total, withoutCost }) => withoutCost > NO_COST_SHARE * total,
  );
  return {
    ...comparison,
    tasks: entered.length,
    noCost,
    cost: ratioAnalysis(means((_, cost) => cost)),
    time: ratioAnalysis(means(({ wallMs }) => wallMs)),
    capped: capNeeded && cap !== null ? ratioAnalysis(means((_, cost) => cost, cap)) : null,
  };
}
