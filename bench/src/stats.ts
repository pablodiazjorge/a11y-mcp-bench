// The statistics of the study's analysis, small and with no dependency, so that anyone can audit
// them: the Wilson interval of a proportion, the exact McNemar test of paired successes, the
// median, the exact Wilcoxon signed-rank test of paired differences, the Hodges-Lehmann estimate
// of their shift with its exact interval, and Holm's adjustment of a family of p-values.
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
// - the Wilson interval ends exactly at 0 with no success and at 1 with all.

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
