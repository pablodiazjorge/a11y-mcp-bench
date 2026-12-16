// The statistics of the study's analysis, small and with no dependency, so that anyone can audit
// them: the Wilson interval of a proportion, the exact McNemar test of paired successes, the
// median, the exact Wilcoxon signed-rank test of paired differences, the Hodges-Lehmann estimate
// of their shift with its exact interval, and Holm's adjustment of a family of p-values. For
// analyses on each task's runs, it adds the exact sign test, the paired test of mean differences
// and the clustered McNemar test, with the normal and Student's t p-values they read, and the
// mean difference with its t interval, from the quantile of Student's t.
//
// Adapted from `bench/stats.ts` of rea-lab, by the same author, under the MIT license:
// https://github.com/pablodiazjorge/rea-lab/blob/98e4e2731956c3fc2d0237c2106d45509c09e512/bench/stats.ts
// What changed:
// - the style of this repository: interfaces, strict indexing and the type-checked lint rules;
// - invalid input throws a `RangeError` instead of giving a number: a value that is not finite,
//   a confidence outside 0 to 1, a p-value outside 0 to 1, or more differences than the exact
//   distributions can count;
// - the Wilcoxon test takes as a parameter the tolerance up to which a difference counts as zero,
//   and ranks with the same tolerance. Its default is 0, where rea-lab counted a difference under
//   1e-9 as zero and rounded sizes to 9 decimals for its costs in dollars: an explicit tolerance is
//   clearer, and the analysis passes one for costs and times;
// - the Wilson interval ends exactly at 0 with no success and at 1 with all;
// - the tests for each task's runs, from `signTest` on, and the t interval are new here, not from
//   rea-lab.

/** A proportion with the low and high ends of its interval. */
export interface Interval {
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
}

/** z for a two-sided 95% interval: the 0.975 quantile of the standard normal distribution. */
const Z_95 = 1.959963984540054;

/**
 * The exact distributions below count 2^n sign patterns in 64-bit floats, which hold up to about
 * 2^1023; 1,000 differences is far more than a study's runs.
 */
const MAX_DIFFERENCES = 1_000;

function requireFinite(values: readonly number[], what: string): void {
  for (const value of values) {
    if (!Number.isFinite(value)) {
      throw new RangeError(`${what} must be finite numbers, not ${String(value)}`);
    }
  }
}

/**
 * The value at an index that the code knows is in range, which the type of an indexed read
 * cannot say. A read out of range is a bug here, so it throws rather than give a number.
 */
function at<T>(values: ArrayLike<T>, index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error(`index ${String(index)} out of range`);
  return value;
}

function requireCountable(n: number): void {
  if (n > MAX_DIFFERENCES) {
    throw new RangeError(
      `${String(n)} differences, more than the ${String(MAX_DIFFERENCES)} that the exact distribution counts`,
    );
  }
}

/**
 * The Wilson score interval of a success rate: the range that likely holds the true rate, given
 * `successes` of `trials`, at `z` (by default 95%, two-sided), without continuity correction.
 * Unlike the plain estimate ± z·standard error, it stays inside 0 to 1 and behaves well with few
 * trials and with 0 or all successes, which is why it is used for each condition's success rate.
 * With no trials, the estimate is NaN and the interval is all of 0 to 1.
 */
export function wilson(successes: number, trials: number, z = Z_95): Interval {
  if (
    !Number.isInteger(successes) ||
    !Number.isInteger(trials) ||
    successes < 0 ||
    successes > trials
  ) {
    throw new RangeError(`invalid proportion ${String(successes)}/${String(trials)}`);
  }
  if (!Number.isFinite(z) || z <= 0) throw new RangeError(`invalid z ${String(z)}`);
  if (trials === 0) return { estimate: Number.NaN, low: 0, high: 1 };
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  // With no success, or all, the interval ends exactly at 0 or 1, which rounding would miss by a
  // few units of the last place and so leave out the estimate itself.
  return {
    estimate: p,
    low: successes === 0 ? 0 : Math.max(0, center - margin),
    high: successes === trials ? 1 : Math.min(1, center + margin),
  };
}

/** log(n choose k), exact enough for the sample sizes of a study. */
function logChoose(n: number, k: number): number {
  let total = 0;
  for (let index = 1; index <= k; index++) total += Math.log(n - k + index) - Math.log(index);
  return total;
}

/** The discordant pairs of a McNemar test, and its two-sided p-value. */
export interface McNemar {
  readonly onlyFirst: number;
  readonly onlySecond: number;
  readonly discordant: number;
  readonly pValue: number;
}

/**
 * The exact McNemar test, which compares two conditions on the same tasks: it counts only the
 * discordant pairs, where one condition succeeded and the other did not, and asks whether they
 * lean to one side more than a fair coin would (a two-sided binomial test with p = 1/2). Each pair
 * holds whether the first and the second condition succeeded on the same task and repetition.
 * With no discordant pair, the p-value is 1.
 *
 * It treats every pair as independent; repetitions of one task are not, so the analysis decides
 * how they enter.
 */
export function mcnemarExact(pairs: readonly (readonly [boolean, boolean])[]): McNemar {
  return mcnemarFromCounts(
    pairs.filter(([first, second]) => first && !second).length,
    pairs.filter(([first, second]) => !first && second).length,
  );
}

/**
 * The same exact McNemar test from the two counts of discordant pairs: those where only the first
 * condition succeeded and those where only the second did. The power simulation calls it with
 * counts, since it never builds the pairs.
 */
export function mcnemarFromCounts(onlyFirst: number, onlySecond: number): McNemar {
  if (
    !Number.isInteger(onlyFirst) ||
    !Number.isInteger(onlySecond) ||
    onlyFirst < 0 ||
    onlySecond < 0
  ) {
    throw new RangeError(`invalid counts ${String(onlyFirst)} and ${String(onlySecond)}`);
  }
  const discordant = onlyFirst + onlySecond;
  if (discordant === 0) return { onlyFirst, onlySecond, discordant, pValue: 1 };
  const smaller = Math.min(onlyFirst, onlySecond);
  let tail = 0;
  for (let k = 0; k <= smaller; k++) {
    tail += Math.exp(logChoose(discordant, k) - discordant * Math.LN2);
  }
  return { onlyFirst, onlySecond, discordant, pValue: Math.min(1, 2 * tail) };
}

/** The median of a list of numbers, or NaN when it is empty. */
export function median(values: readonly number[]): number {
  requireFinite(values, 'values');
  if (values.length === 0) return Number.NaN;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = at(sorted, middle);
  return sorted.length % 2 === 1 ? upper : (at(sorted, middle - 1) + upper) / 2;
}

/**
 * The counts of each sum of `ranks` over the 2^n assignments of signs, by dynamic programming:
 * `counts[s]` is how many subsets of the ranks add up to `s`.
 */
function signedRankCounts(ranks: readonly number[]): Float64Array {
  const total = ranks.reduce((sum, rank) => sum + rank, 0);
  let counts = new Float64Array(total + 1);
  counts[0] = 1;
  for (const rank of ranks) {
    const next = counts.slice();
    for (let sum = 0; sum + rank <= total; sum++) {
      const ways = at(counts, sum);
      if (ways !== 0) next[sum + rank] = at(next, sum + rank) + ways;
    }
    counts = next;
  }
  return counts;
}

/** A Wilcoxon signed-rank test: the differences ranked, those counted as zero, W+, W- and p. */
export interface Wilcoxon {
  readonly n: number;
  readonly zeros: number;
  readonly wPlus: number;
  readonly wMinus: number;
  readonly pValue: number;
}

/**
 * The exact two-sided Wilcoxon signed-rank test of paired differences (second minus first): it
 * ranks the differences by size and asks whether the ranks of the positive ones (W+) and of the
 * negative ones (W-) are too unequal for differences that lean neither way. It suits measures such
 * as cost or turns, which need not follow a normal distribution.
 *
 * - A difference whose size is at most `tolerance` counts as zero and is dropped (Wilcoxon's
 *   method). The Hodges-Lehmann interval keeps zeros instead, so the two handle them differently.
 * - By default only an exact zero counts. The analysis must pass a tolerance in the unit of costs
 *   and times, which are sums of floating-point values: with none, rounding noise is a difference,
 *   and it parts sizes that should tie, as 0.1 + 0.2 against 0.3.
 * - Sizes that round to the same multiple of `tolerance` (or are equal, with no tolerance) are tied
 *   and share their average rank.
 * - The null distribution is counted over doubled ranks, which are whole numbers even with ties,
 *   so the p-value is exact for the ranks given.
 */
export function wilcoxonSignedRankExact(differences: readonly number[], tolerance = 0): Wilcoxon {
  requireFinite(differences, 'differences');
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError(`invalid tolerance ${String(tolerance)}`);
  }
  const nonZero = differences.filter((difference) => Math.abs(difference) > tolerance);
  const zeros = differences.length - nonZero.length;
  const n = nonZero.length;
  requireCountable(n);
  if (n === 0) return { n, zeros, wPlus: 0, wMinus: 0, pValue: 1 };

  const sizeOf = (difference: number) =>
    tolerance > 0 ? Math.round(Math.abs(difference) / tolerance) : Math.abs(difference);
  const order = nonZero
    .map((difference, index) => ({ size: sizeOf(difference), index }))
    .sort((left, right) => left.size - right.size);
  const doubled = new Array<number>(n).fill(0);
  for (let start = 0; start < n;) {
    let end = start;
    while (end + 1 < n && at(order, end + 1).size === at(order, start).size) end++;
    // The average of the ranks start + 1 to end + 1, doubled.
    for (let position = start; position <= end; position++) {
      doubled[at(order, position).index] = start + end + 2;
    }
    start = end + 1;
  }

  const total = doubled.reduce((sum, rank) => sum + rank, 0);
  const positive = nonZero.reduce(
    (sum, difference, index) => sum + (difference > 0 ? at(doubled, index) : 0),
    0,
  );
  const counts = signedRankCounts(doubled);
  let lower = 0;
  let upper = 0;
  for (let sum = 0; sum <= total; sum++) {
    if (sum <= positive) lower += at(counts, sum);
    if (sum >= positive) upper += at(counts, sum);
  }
  return {
    n,
    zeros,
    wPlus: positive / 2,
    wMinus: (total - positive) / 2,
    pValue: Math.min(1, (2 * Math.min(lower, upper)) / 2 ** n),
  };
}

/** The Walsh averages (d_i + d_j) / 2 for i <= j, sorted. */
function walshAverages(differences: readonly number[]): number[] {
  const averages: number[] = [];
  differences.forEach((first, index) => {
    for (const second of differences.slice(index)) averages.push((first + second) / 2);
  });
  return averages.sort((left, right) => left - right);
}

/**
 * The Hodges-Lehmann estimate of the typical paired difference: the median of the Walsh averages,
 * the means of every pair of differences (each with itself included). Unlike the mean, a few
 * extreme runs barely move it, so it reports how large the effect that the Wilcoxon test detects
 * is. NaN when there is no difference.
 */
export function hodgesLehmann(differences: readonly number[]): number {
  requireFinite(differences, 'differences');
  return median(walshAverages(differences));
}

/**
 * The exact interval of the Hodges-Lehmann estimate, at `confidence`: the k-th smallest and the
 * k-th largest Walsh averages, where k is the largest count with P(T <= k - 1) <= (1 - confidence)
 * / 2, T being the signed-rank statistic under its null distribution without ties, so with tied
 * differences the level is approximate. Every difference counts, zeros included, where the
 * Wilcoxon test drops them. Null when there are too few differences for that level.
 */
export function hodgesLehmannInterval(
  differences: readonly number[],
  confidence = 0.95,
): { low: number; high: number } | null {
  requireFinite(differences, 'differences');
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError(`invalid confidence ${String(confidence)}`);
  }
  const n = differences.length;
  requireCountable(n);
  const counts = signedRankCounts(Array.from({ length: n }, (_, index) => index + 1));
  const alpha = 1 - confidence;
  let cumulative = 0;
  let k = 0;
  for (let sum = 0; sum < counts.length; sum++) {
    cumulative += at(counts, sum) / 2 ** n;
    if (cumulative > alpha / 2) break;
    k = sum + 1;
  }
  if (k === 0) return null;
  const averages = walshAverages(differences);
  return { low: at(averages, k - 1), high: at(averages, averages.length - k) };
}

/**
 * Holm's step-down adjustment of a family of p-values, in their original order: it raises each
 * p-value so that testing several hypotheses at once does not raise the chance of any false
 * finding above the chosen level. It is never stricter than Bonferroni's adjustment (each p-value
 * times their count) and is often less strict.
 */
export function holm(pValues: readonly number[]): number[] {
  for (const pValue of pValues) {
    if (!(pValue >= 0 && pValue <= 1)) throw new RangeError(`invalid p-value ${String(pValue)}`);
  }
  const order = pValues
    .map((pValue, index) => ({ pValue, index }))
    .sort((left, right) => left.pValue - right.pValue);
  const adjusted = new Array<number>(pValues.length).fill(0);
  let running = 0;
  order.forEach(({ pValue, index }, rank) => {
    running = Math.max(running, Math.min(1, (pValues.length - rank) * pValue));
    adjusted[index] = running;
  });
  return adjusted;
}

/** A sign test: how many differences are positive, negative and zero, and the p-value. */
export interface SignTest {
  readonly positive: number;
  readonly negative: number;
  readonly zeros: number;
  readonly pValue: number;
}

/**
 * The exact two-sided sign test of paired differences: it counts the positive and the negative
 * ones and asks whether they split more unevenly than a fair coin would. A difference whose size
 * is at most `tolerance` counts as zero and is dropped. It is the McNemar test's binomial test on
 * those two counts, so it reuses it.
 */
export function signTest(differences: readonly number[], tolerance = 0): SignTest {
  requireFinite(differences, 'differences');
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError(`invalid tolerance ${String(tolerance)}`);
  }
  const positive = differences.filter((difference) => difference > tolerance).length;
  const negative = differences.filter((difference) => difference < -tolerance).length;
  return {
    positive,
    negative,
    zeros: differences.length - positive - negative,
    pValue: mcnemarFromCounts(negative, positive).pValue,
  };
}

/**
 * erfc(x), the complementary error function, for x >= 0. Below 3 it uses the series of
 * Abramowitz and Stegun 7.1.6 for erf, whose terms are all positive, so no digits cancel; from 3
 * up, where 1 - erf would lose digits, it uses their continued fraction 7.1.14. Both reach about
 * 12 significant digits for the p-values that a study reads.
 */
function erfc(x: number): number {
  if (x < 3) {
    let term = x;
    let sum = x;
    for (let n = 1; term > sum * 1e-17; n++) {
      term *= (2 * x * x) / (2 * n + 1);
      sum += term;
    }
    return 1 - (2 / Math.sqrt(Math.PI)) * Math.exp(-x * x) * sum;
  }
  // Evaluated from the inside out; 60 levels are far more than x >= 3 needs.
  let fraction = x;
  for (let n = 60; n >= 1; n--) fraction = x + n / 2 / fraction;
  return Math.exp(-x * x) / Math.sqrt(Math.PI) / fraction;
}

/** The two-sided p-value of a standard normal statistic z: the chance of a value as far from 0. */
export function normalTwoSidedP(z: number): number {
  if (Number.isNaN(z)) throw new RangeError('z must be a number');
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
}

/**
 * The two-sided p-value of Student's t, the curve for a mean over a standard error estimated from
 * few values, wider than the normal, with `df` degrees of freedom (n - 1 for n paired values). It
 * uses the finite sums of Abramowitz and Stegun 26.7.3 and 26.7.4 for P(|T| <= t), which hold for
 * every whole number of degrees of freedom and need only trigonometry.
 */
export function studentTwoSidedP(t: number, df: number): number {
  if (Number.isNaN(t)) throw new RangeError('t must be a number');
  if (!Number.isInteger(df) || df < 1)
    throw new RangeError(`invalid degrees of freedom ${String(df)}`);
  const theta = Math.atan(Math.abs(t) / Math.sqrt(df));
  const cos2 = Math.cos(theta) ** 2;
  let term = 1;
  let sum = 1;
  let inside: number;
  if (df % 2 === 1) {
    // (2 / pi) (theta + sin cos (1 + (2/3) cos^2 + (2 4)/(3 5) cos^4 + ...)), up to cos^(df - 3).
    for (let j = 1; 2 * j <= df - 3; j++) {
      term *= ((2 * j) / (2 * j + 1)) * cos2;
      sum += term;
    }
    inside = (2 / Math.PI) * (theta + (df > 1 ? Math.sin(theta) * Math.cos(theta) * sum : 0));
  } else {
    // sin (1 + (1/2) cos^2 + (1 3)/(2 4) cos^4 + ...), up to cos^(df - 2).
    for (let j = 1; 2 * j <= df - 2; j++) {
      term *= ((2 * j - 1) / (2 * j)) * cos2;
      sum += term;
    }
    inside = Math.sin(theta) * sum;
  }
  return Math.min(1, Math.max(0, 1 - inside));
}

/**
 * The two-sided quantile of Student's t with `df` degrees of freedom: the value t with
 * P(|T| <= t) = `confidence`, such as about 2.776 for 95% and 4 degrees of freedom. It is the
 * multiple of the standard error that a t interval adds to each side of the mean. Found by
 * bisection on `studentTwoSidedP`, which falls as t grows, down to adjacent floating-point values.
 */
export function studentQuantile(confidence: number, df: number): number {
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError(`invalid confidence ${String(confidence)}`);
  }
  if (!Number.isInteger(df) || df < 1) {
    throw new RangeError(`invalid degrees of freedom ${String(df)}`);
  }
  const tail = 1 - confidence;
  let low = 0;
  let high = 1;
  while (studentTwoSidedP(high, df) > tail) high *= 2;
  // Each step halves the bracket; about 60 steps reach adjacent doubles.
  for (let step = 0; step < 200; step++) {
    const middle = (low + high) / 2;
    if (middle === low || middle === high) break;
    if (studentTwoSidedP(middle, df) > tail) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** A mean with its two-sided t interval. */
export interface MeanInterval {
  readonly n: number;
  readonly mean: number;
  /**
   * Null with one value, or when every value is the same: there is then no spread from which to
   * measure the uncertainty of the mean.
   */
  readonly interval: { readonly low: number; readonly high: number } | null;
}

/**
 * The mean of `differences`, such as each task's difference in the share of fixed runs, with its
 * t interval at `confidence`: the mean plus and minus the t quantile with n - 1 degrees of freedom
 * times its standard error (`pairedMean`). ADR 0017 (decision 7) reports the size of each
 * comparison so, on the scale of the effect, a difference in fix rate per run.
 */
export function meanInterval(differences: readonly number[], confidence = 0.95): MeanInterval {
  requireFinite(differences, 'differences');
  if (!(confidence > 0 && confidence < 1)) {
    throw new RangeError(`invalid confidence ${String(confidence)}`);
  }
  const n = differences.length;
  if (n === 0) throw new RangeError('a mean needs at least 1 difference');
  const [first] = differences;
  // Equal values are compared, not read from the spread: their sum can round, and leave a spread
  // of a few units of the last place that would give an interval of no width.
  if (n === 1 || differences.every((difference) => difference === first)) {
    return { n, mean: differences.reduce((sum, value) => sum + value, 0) / n, interval: null };
  }
  const { mean, standardError } = pairedMean(differences);
  const margin = studentQuantile(confidence, n - 1) * standardError;
  return { n, mean, interval: { low: mean - margin, high: mean + margin } };
}

/** A paired test of the mean difference, with the task (or question) as the unit. */
export interface PairedMean {
  readonly n: number;
  readonly mean: number;
  /** The standard deviation of the differences, with n - 1, over the square root of n. */
  readonly standardError: number;
  /** The mean over its standard error. */
  readonly statistic: number;
  /** Against the standard normal distribution, as Miller (2024) does. */
  readonly normalPValue: number;
  /** Against Student's t with n - 1 degrees of freedom, the usual paired t-test. */
  readonly tPValue: number;
}

/**
 * The paired test of the mean of per-task differences, such as the difference of each task's
 * share of fixed runs, B minus A: the mean over its standard error, with each task counted once.
 * It follows "Adding Error Bars to Evals" (Evan Miller, 2024, arXiv:2411.00640), which compares
 * two models through their per-question differences and reads the statistic against the normal
 * distribution, a large-sample rule, accurate only with many tasks; the same statistic against
 * Student's t is the paired t-test.
 * When every difference is the same, the standard error is 0: the p-values are then 1 for a mean
 * of 0 and 0 for any other mean.
 */
export function pairedMean(differences: readonly number[]): PairedMean {
  requireFinite(differences, 'differences');
  const n = differences.length;
  if (n < 2) throw new RangeError(`a paired test needs at least 2 differences, not ${String(n)}`);
  const mean = differences.reduce((sum, difference) => sum + difference, 0) / n;
  const variance =
    differences.reduce((sum, difference) => sum + (difference - mean) ** 2, 0) / (n - 1);
  const standardError = Math.sqrt(variance / n);
  if (standardError === 0) {
    const pValue = mean === 0 ? 1 : 0;
    const statistic = mean === 0 ? 0 : Math.sign(mean) * Number.POSITIVE_INFINITY;
    return { n, mean, standardError, statistic, normalPValue: pValue, tPValue: pValue };
  }
  const statistic = mean / standardError;
  return {
    n,
    mean,
    standardError,
    statistic,
    normalPValue: normalTwoSidedP(statistic),
    tPValue: studentTwoSidedP(statistic, n - 1),
  };
}

/** One cluster of matched pairs: its pairs, and the discordant ones of each kind. */
export interface Cluster {
  readonly pairs: number;
  readonly onlyFirst: number;
  readonly onlySecond: number;
}

/** A clustered McNemar test: its chi-square statistic, with 1 degree of freedom, and p. */
export interface ClusteredMcNemar {
  readonly statistic: number;
  readonly pValue: number;
}

/**
 * The McNemar test adjusted for clustered pairs, such as the runs of one task, which are not
 * independent: the statistic of Durkalski, Palesch, Lipsitz and Rust, "Analysis of clustered
 * matched-pair data", Statistics in Medicine 22(15):2417-2428 (2003),
 * (sum of d_i)^2 / sum of d_i^2, where d_i is cluster i's discordant pairs of the first kind minus
 * those of the second, divided by its number of pairs. The formula follows the R package
 * clust.bin.pair 0.1.2 on CRAN, by Dan Gopstein (`R/durkalski.R`); the paper itself was not read.
 * Its p-value reads the statistic against the chi-square distribution with 1 degree of freedom,
 * that of a squared standard normal value, which holds only with many clusters (a large-sample
 * test). With no discordant pair, the p-value is 1.
 */
export function mcnemarClustered(clusters: readonly Cluster[]): ClusteredMcNemar {
  let sum = 0;
  let squares = 0;
  for (const { pairs, onlyFirst, onlySecond } of clusters) {
    if (
      !Number.isInteger(pairs) ||
      !Number.isInteger(onlyFirst) ||
      !Number.isInteger(onlySecond) ||
      pairs < 1 ||
      onlyFirst < 0 ||
      onlySecond < 0 ||
      onlyFirst + onlySecond > pairs
    ) {
      throw new RangeError(
        `invalid cluster: ${String(onlyFirst)} and ${String(onlySecond)} of ${String(pairs)} pairs`,
      );
    }
    const difference = (onlyFirst - onlySecond) / pairs;
    sum += difference;
    squares += difference * difference;
  }
  if (squares === 0) return { statistic: 0, pValue: 1 };
  const statistic = (sum * sum) / squares;
  return { statistic, pValue: normalTwoSidedP(Math.sqrt(statistic)) };
}
