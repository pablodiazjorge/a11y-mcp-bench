// The simulation of the analyses that read each task's runs, beside the rule that ADR 0011 first
// planned as study 1's primary test: the exact McNemar test on one pair per task, decided by the
// majority of its k runs, one of the rules of `power.ts`. ADR 0017 takes the Wilcoxon test below
// as the primary test instead, and keeps the majority as a secondary analysis. The question here
// is whether each analysis keeps the false-positive rate at the sizes the study may have (20 to 60
// tasks) and how much power it gives; `simulateCoverage` adds how often the t interval of the mean
// difference holds its true value. The model and the random numbers are those of `power.ts`: a
// study drawn here is the same study that `simulate` draws with the same seed.
//
// The analyses, each on the k runs per task and condition (A without the MCP server, B with it):
//
// - `majority`: the exact McNemar test on one pair per task, each condition counted as having
//   fixed the task when it fixed more than half of its runs.
// - `each-run`: the exact McNemar test with every run as its own pair, which treats the runs of a
//   task as independent.
// - `sign`: the exact sign test on the per-task differences, the runs that B fixed minus those
//   that A fixed: do the tasks where B did better outnumber those where A did by more than a fair
//   coin would explain?
// - `wilcoxon`: the exact Wilcoxon signed-rank test of `stats.ts` on the same differences, which
//   also weighs how large each difference is.
// - `clustered-mcnemar`: the McNemar test on every run as a pair, with its variance computed from
//   the tasks rather than from the runs, so that the runs of a task may be correlated (Durkalski
//   and coauthors, 2003; see `mcnemarClustered` in `stats.ts`). It is a large-sample test.
// - `paired-normal`: the mean of the per-task differences of the share of fixed runs over its
//   standard error, against the normal distribution, the approach of Miller's "Adding Error Bars
//   to Evals" (2024). It is a large-sample test too.
// - `paired-t`: the same statistic against Student's t with one degree of freedom less than the
//   tasks, the paired t-test, as an extra: Miller gives no rule for few questions (tasks here).
//
// The last three are near relatives. With the same k pairs in every task, each task's discordant
// runs, only in B minus only in A, equal its difference in fixed runs, so the clustered McNemar
// statistic is (sum of the differences)^2 / (sum of their squares): the paired statistic squared,
// with the variance taken around 0 instead of around the mean, and divided by n rather than
// n - 1.
//
// A mixed-effects logistic model (a regression that gives each task its own baseline) is left
// out. It would need its own fitting code, since the project adds no dependency: an integral over
// each task's baseline inside a numerical optimization, with checks that it converged. That
// cannot be made sound and run 10,000 times per cell within the time of `npm run gen`, and its
// tests are large-sample as well.
//
// At effect 0 the two conditions of a task are exchangeable for any tau (swapping A and B leaves
// every chance the same), so the sign and Wilcoxon tests cannot pass the nominal level, beyond
// Monte Carlo error.

import {
  ALPHA,
  SIMULATION_VERSION,
  estimate,
  rejectionLimits,
  rejects,
  taskSampler,
  taskStrata,
  type Estimate,
  type Study,
} from './power.ts';
import {
  mcnemarClustered,
  mcnemarFromCounts,
  meanInterval,
  median,
  pairedMean,
  signTest,
  wilcoxonSignedRankExact,
} from './stats.ts';

/** The analyses that the simulation compares (see the header of this file). */
export type Analysis =
  | 'majority'
  | 'each-run'
  | 'sign'
  | 'wilcoxon'
  | 'clustered-mcnemar'
  | 'paired-normal'
  | 'paired-t';

export const ANALYSES: readonly Analysis[] = [
  'majority',
  'each-run',
  'sign',
  'wilcoxon',
  'clustered-mcnemar',
  'paired-normal',
  'paired-t',
];

/**
 * The two-sided p-value of the exact Wilcoxon signed-rank test for whole-number differences,
 * given how many differences of each size there are (`counts[s]` of size s, zeros left out) and
 * how many of them are positive. It gives the p-value of `wilcoxonSignedRankExact` for the same
 * differences, but fast enough for thousands of simulated studies.
 *
 * The differences of one size are tied and share a rank, so W+ (in doubled ranks) is the sum over
 * sizes of the shared rank times the positives of that size, and with no effect each size's
 * positives are binomial with p = 1/2, independently. Every size but one is enumerated; the one
 * left, the size with the most differences, gives each tail at once through its binomial
 * distribution.
 */
export function groupedSignedRankP(
  counts: readonly number[],
  positives: readonly number[],
): number {
  const levels: { count: number; positive: number; rank: number }[] = [];
  let below = 0;
  counts.forEach((count, size) => {
    if (size === 0 || count === 0) return;
    levels.push({ count, positive: positives[size] ?? 0, rank: 2 * below + count + 1 });
    below += count;
  });
  if (levels.length === 0) return 1;
  const observed = levels.reduce((sum, { rank, positive }) => sum + rank * positive, 0);
  const pivot = levels.reduce((best, level) => (level.count > best.count ? level : best));
  const others = levels.filter((level) => level !== pivot);
  // cumulative[x] = P(at most x of the pivot's differences are positive).
  const cumulative: number[] = [];
  let probability = 2 ** -pivot.count;
  let total = 0;
  for (let x = 0; x <= pivot.count; x++) {
    total += probability;
    cumulative.push(total);
    probability = (probability * (pivot.count - x)) / (x + 1);
  }
  const atMost = (x: number): number => (x < 0 ? 0 : x >= pivot.count ? 1 : cumulative[x]!);
  let lower = 0;
  let upper = 0;
  const visit = (index: number, rest: number, weight: number): void => {
    if (index === others.length) {
      const left = observed - rest;
      lower += weight * atMost(Math.floor(left / pivot.rank));
      upper += weight * (1 - atMost(Math.ceil(left / pivot.rank) - 1));
      return;
    }
    const { count, rank } = others[index]!;
    let chance = 2 ** -count;
    for (let x = 0; x <= count; x++) {
      visit(index + 1, rest + rank * x, weight * chance);
      chance = (chance * (count - x)) / (x + 1);
    }
  };
  visit(0, 0, 1);
  return Math.min(1, 2 * Math.min(lower, upper));
}

/** A Monte Carlo result of every analysis, with everything needed to reproduce it. */
export interface AnalysesResult {
  readonly version: number;
  readonly seed: string;
  readonly studies: number;
  readonly alpha: number;
  readonly study: Study;
  readonly power: Readonly<Record<Analysis, Estimate>>;
  /** The share of all runs that fixed their task, in each condition. */
  readonly fixRate: { readonly a: number; readonly b: number };
}

/**
 * Simulates `studies` studies with the random numbers of `seed` and estimates the power of every
 * analysis; at effect 0, that is its false-positive rate. Tasks left out of the test enter no
 * analysis. The exact tests read precomputed rejection limits and the fast Wilcoxon path; with
 * `reference`, they call the functions of `stats.ts` instead, which the tests use to show that
 * both give the same decisions.
 */
export function simulateAnalyses(
  study: Study,
  studies: number,
  seed: bigint,
  alpha = ALPHA,
  reference = false,
): AnalysesResult {
  const { tasks, runs } = study;
  if (!Number.isInteger(studies) || studies < 1) {
    throw new RangeError(
      `the number of studies must be a positive integer, not ${String(studies)}`,
    );
  }
  const { outcomes, next } = taskSampler(study, seed);
  const tested = outcomes.tested.flatMap((enters, task) => (enters ? [task] : []));
  const limits = rejectionLimits(tasks * runs, alpha);
  const rejections: Record<Analysis, number> = {
    majority: 0,
    'each-run': 0,
    sign: 0,
    wilcoxon: 0,
    'clustered-mcnemar': 0,
    'paired-normal': 0,
    'paired-t': 0,
  };
  // Reused from study to study.
  const differences = tested.map(() => 0);
  const clusters = tested.map(() => ({ pairs: runs, onlyFirst: 0, onlySecond: 0 }));
  const counts = new Array<number>(runs + 1).fill(0);
  const positives = new Array<number>(runs + 1).fill(0);
  let fixedA = 0;
  let fixedB = 0;
  const reject = (analysis: Analysis, pValue: number): void => {
    if (pValue < alpha) rejections[analysis]++;
  };
  for (let index = 0; index < studies; index++) {
    next();
    for (let task = 0; task < tasks; task++) {
      fixedA += outcomes.runsA[task]!;
      fixedB += outcomes.runsB[task]!;
    }
    let majorityA = 0;
    let majorityB = 0;
    let eachRunA = 0;
    let eachRunB = 0;
    let signA = 0;
    let signB = 0;
    counts.fill(0);
    positives.fill(0);
    tested.forEach((task, position) => {
      const runsA = outcomes.runsA[task]!;
      const runsB = outcomes.runsB[task]!;
      const byMajorityA = 2 * runsA > runs;
      const byMajorityB = 2 * runsB > runs;
      if (byMajorityA && !byMajorityB) majorityA++;
      else if (byMajorityB && !byMajorityA) majorityB++;
      const cluster = clusters[position]!;
      cluster.onlyFirst = outcomes.onlyA[task]!;
      cluster.onlySecond = outcomes.onlyB[task]!;
      eachRunA += cluster.onlyFirst;
      eachRunB += cluster.onlySecond;
      const difference = runsB - runsA;
      differences[position] = difference;
      if (difference > 0) signB++;
      else if (difference < 0) signA++;
      const size = Math.abs(difference);
      counts[size] = counts[size]! + 1;
      if (difference > 0) positives[size] = positives[size]! + 1;
    });
    if (reference) {
      reject('majority', mcnemarFromCounts(majorityA, majorityB).pValue);
      reject('each-run', mcnemarFromCounts(eachRunA, eachRunB).pValue);
      reject('sign', signTest(differences).pValue);
      reject('wilcoxon', wilcoxonSignedRankExact(differences).pValue);
    } else {
      if (rejects(limits, majorityA, majorityB)) rejections.majority++;
      if (rejects(limits, eachRunA, eachRunB)) rejections['each-run']++;
      if (rejects(limits, signA, signB)) rejections.sign++;
      reject('wilcoxon', groupedSignedRankP(counts, positives));
    }
    reject('clustered-mcnemar', mcnemarClustered(clusters).pValue);
    // The paired tests read each task's share of fixed runs; the statistic does not depend on
    // the scale, so whole runs give the same p-values.
    const paired = pairedMean(differences);
    reject('paired-normal', paired.normalPValue);
    reject('paired-t', paired.tPValue);
  }
  const allRuns = studies * tasks * runs;
  return {
    version: SIMULATION_VERSION,
    seed: seed.toString(),
    studies,
    alpha,
    study,
    power: {
      majority: estimate(rejections.majority, studies),
      'each-run': estimate(rejections['each-run'], studies),
      sign: estimate(rejections.sign, studies),
      wilcoxon: estimate(rejections.wilcoxon, studies),
      'clustered-mcnemar': estimate(rejections['clustered-mcnemar'], studies),
      'paired-normal': estimate(rejections['paired-normal'], studies),
      'paired-t': estimate(rejections['paired-t'], studies),
    },
    fixRate: { a: fixedA / allRuns, b: fixedB / allRuns },
  };
}

/**
 * The mean difference per run, B minus A, over the tasks of `study` that enter the test: the
 * value that an interval of the mean difference should hold. The model sets each stratum's mean
 * rates so that its effect is exact (`power.ts`), so this is the tested strata's effects weighted
 * by their tasks.
 */
export function trueMeanDifference({ model, tasks }: Study): number {
  const tested = taskStrata(model.strata, tasks)
    .map((stratum) => model.strata[stratum]!)
    .filter((stratum) => stratum.tested !== false);
  if (tested.length === 0) throw new RangeError('no task of the study enters the test');
  return tested.reduce((sum, stratum) => sum + stratum.effect, 0) / tested.length;
}

/** How often the t interval of the mean difference holds its true value, by Monte Carlo. */
export interface CoverageResult {
  readonly version: number;
  readonly seed: string;
  readonly studies: number;
  readonly confidence: number;
  readonly study: Study;
  /** The true mean difference (`trueMeanDifference`), as a rate. */
  readonly truth: number;
  /** The studies whose interval holds the truth. */
  readonly covered: number;
  /**
   * The studies whose differences are all the same, which give no interval (`meanInterval`) and
   * count as not covering.
   */
  readonly noInterval: number;
  /** The median half-width of the intervals, as a rate; NaN when no study gave one. */
  readonly medianHalfWidth: number;
}

/**
 * Simulates `studies` studies with the random numbers of `seed`, takes the t interval at
 * `confidence` of the mean of the tested tasks' differences in the share of fixed runs, and counts
 * how often it holds the true mean difference: ADR 0017 (decision 7) reports the size of each
 * comparison with that interval.
 */
export function simulateCoverage(
  study: Study,
  studies: number,
  seed: bigint,
  confidence: number,
): CoverageResult {
  if (!Number.isInteger(studies) || studies < 1) {
    throw new RangeError(
      `the number of studies must be a positive integer, not ${String(studies)}`,
    );
  }
  const truth = trueMeanDifference(study);
  const { outcomes, next } = taskSampler(study, seed);
  const tested = outcomes.tested.flatMap((enters, task) => (enters ? [task] : []));
  let covered = 0;
  let noInterval = 0;
  const halfWidths: number[] = [];
  for (let index = 0; index < studies; index++) {
    next();
    const differences = tested.map(
      (task) => (outcomes.runsB[task]! - outcomes.runsA[task]!) / study.runs,
    );
    const { interval } = meanInterval(differences, confidence);
    if (interval === null) {
      noInterval++;
      continue;
    }
    halfWidths.push((interval.high - interval.low) / 2);
    if (interval.low <= truth && truth <= interval.high) covered++;
  }
  return {
    version: SIMULATION_VERSION,
    seed: seed.toString(),
    studies,
    confidence,
    study,
    truth,
    covered,
    noInterval,
    medianHalfWidth: median(halfWidths),
  };
}
