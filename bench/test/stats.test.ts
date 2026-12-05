// The statistics against published values, where a source prints one, and against properties
// that follow from each method's definition, where none could be found. Each published value
// names its source.

import { describe, expect, it } from 'vitest';
import {
  hodgesLehmann,
  hodgesLehmannInterval,
  holm,
  mcnemarExact,
  mcnemarFromCounts,
  median,
  wilcoxonSignedRankExact,
  wilson,
} from '../src/stats.ts';

/** `count` pairs of [first succeeded, second succeeded]. */
const pairs = (count: number, pair: readonly [boolean, boolean]) =>
  Array.from({ length: count }, () => pair);

describe('wilson', () => {
  it('gives the one-sided lower limit of the NIST/SEMATECH e-Handbook', () => {
    // NIST/SEMATECH e-Handbook of Statistical Methods, section 7.2.4.1, "Confidence intervals"
    // (https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm, read on 2026-11-26):
    // the Wilson interval for p = 0.13 of 200, one-sided at 95% with z = 1.645, has the lower
    // limit 0.09577.
    expect(wilson(26, 200, 1.645).low).toBeCloseTo(0.09577, 5);
  });

  it('reaches 0 with no successes and 1 with all, at the closed form of the score interval', () => {
    // With 0 of n, the upper limit is z^2 / (n + z^2); with n of n, the lower one is n / (n + z^2).
    const z2 = 1.959963984540054 ** 2;
    const none = wilson(0, 10);
    expect(none.estimate).toBe(0);
    expect(none.low).toBe(0);
    expect(none.high).toBeCloseTo(z2 / (10 + z2), 12);
    const all = wilson(10, 10);
    expect(all.high).toBe(1);
    expect(all.low).toBeCloseTo(10 / (10 + z2), 12);
  });

  it('is symmetric, holds its estimate, narrows with more trials and widens with z', () => {
    for (const successes of [0, 1, 4, 7, 12]) {
      const here = wilson(successes, 12);
      const mirror = wilson(12 - successes, 12);
      expect(here.low).toBeCloseTo(1 - mirror.high, 12);
      expect(here.low).toBeLessThanOrEqual(here.estimate);
      expect(here.high).toBeGreaterThanOrEqual(here.estimate);
    }
    const few = wilson(3, 10);
    const many = wilson(30, 100);
    expect(many.high - many.low).toBeLessThan(few.high - few.low);
    const wide = wilson(3, 10, 2.575829303549);
    expect(wide.low).toBeLessThan(few.low);
    expect(wide.high).toBeGreaterThan(few.high);
  });

  it('gives all of 0 to 1 with no trials', () => {
    const empty = wilson(0, 0);
    expect(empty.estimate).toBeNaN();
    expect([empty.low, empty.high]).toEqual([0, 1]);
  });

  it('refuses impossible proportions and an impossible z', () => {
    expect(() => wilson(3, 2)).toThrow(RangeError);
    expect(() => wilson(-1, 2)).toThrow(RangeError);
    expect(() => wilson(1.5, 3)).toThrow(RangeError);
    expect(() => wilson(0, -1)).toThrow(RangeError);
    expect(() => wilson(1, 2, 0)).toThrow('invalid z');
    expect(() => wilson(1, 2, Number.NaN)).toThrow('invalid z');
  });
});

describe('mcnemarExact', () => {
  it('gives the exact conditional p-value of Fagerland, Lydersen and Laake', () => {
    // Fagerland MW, Lydersen S, Laake P. The McNemar test for binary matched-pairs data: mid-p and
    // asymptotic are better than exact conditional. BMC Med Res Methodol. 2013;13:91. Table 6: on
    // the airway hyper-responsiveness of 21 children (Bentur et al.), with 1 and 7 discordant
    // pairs, the exact conditional test gives 0.0703.
    const result = mcnemarExact([
      ...pairs(1, [true, false]),
      ...pairs(7, [false, true]),
      ...pairs(1, [true, true]),
      ...pairs(12, [false, false]),
    ]);
    expect([result.onlyFirst, result.onlySecond, result.discordant]).toEqual([1, 7, 8]);
    expect(result.pValue).toBeCloseTo(0.0703, 4);
  });

  it('reads only the discordant pairs, the same both ways round', () => {
    const one = mcnemarExact([...pairs(9, [false, true]), ...pairs(1, [true, false])]);
    const other = mcnemarExact([...pairs(9, [true, false]), ...pairs(1, [false, true])]);
    // Two-sided binomial with p = 1/2: 2 * (1 + 10) / 2^10.
    expect(one.pValue).toBeCloseTo(22 / 1024, 12);
    expect(other.pValue).toBe(one.pValue);
    const withAgreement = mcnemarExact([
      ...pairs(9, [false, true]),
      ...pairs(1, [true, false]),
      ...pairs(50, [true, true]),
    ]);
    expect(withAgreement.pValue).toBe(one.pValue);
  });

  it('gives 1 with no discordant pair, with no pair, and when the discordant pairs split evenly', () => {
    expect(
      mcnemarExact([
        [true, true],
        [false, false],
      ]).pValue,
    ).toBe(1);
    expect(mcnemarExact([])).toEqual({ onlyFirst: 0, onlySecond: 0, discordant: 0, pValue: 1 });
    expect(mcnemarExact([...pairs(3, [true, false]), ...pairs(3, [false, true])]).pValue).toBe(1);
  });

  it('gives 2 / 2^n when every discordant pair goes one way', () => {
    expect(mcnemarExact(pairs(6, [false, true])).pValue).toBeCloseTo(2 / 64, 12);
    expect(mcnemarExact(pairs(1, [true, false])).pValue).toBe(1);
  });
});

describe('mcnemarFromCounts', () => {
  it('gives what the test of the pairs gives', () => {
    const fromPairs = mcnemarExact([
      ...pairs(7, [false, true]),
      ...pairs(2, [true, false]),
      ...pairs(5, [true, true]),
    ]);
    expect(mcnemarFromCounts(2, 7)).toEqual(fromPairs);
  });

  it.each([
    [-1, 3],
    [2.5, 3],
    [2, Number.NaN],
  ])('refuses the counts %s and %s', (onlyFirst, onlySecond) => {
    expect(() => mcnemarFromCounts(onlyFirst, onlySecond)).toThrow(RangeError);
  });
});

describe('median', () => {
  it('takes the middle value, or the mean of the two middle ones, without sorting its input', () => {
    const values = [3, 1, 2];
    expect(median(values)).toBe(2);
    expect(values).toEqual([3, 1, 2]);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([-5])).toBe(-5);
  });

  it('is NaN for no value, and refuses a value that is not finite', () => {
    expect(median([])).toBeNaN();
    expect(() => median([1, Number.NaN])).toThrow(RangeError);
    expect(() => median([Number.POSITIVE_INFINITY])).toThrow(RangeError);
  });
});

describe('wilcoxonSignedRankExact', () => {
  // Hollander and Wolfe (1973), p. 29: Hamilton depression scale at the first (x) and second (y)
  // visits of nine patients, the example of R's help page for wilcox.test.
  const x = [1.83, 0.5, 1.62, 2.48, 1.68, 1.88, 1.55, 3.06, 1.3];
  const y = [0.878, 0.647, 0.598, 2.05, 1.06, 1.29, 1.06, 3.14, 1.29];

  it("matches the output of wilcox.test saved in R's sources, on the paired depression scores", () => {
    // R's own output of that example, tests/Examples/stats-Ex.Rout.save in R's sources
    // (https://github.com/wch/r-source, trunk, read on 2026-11-26):
    //   > wilcox.test(x, y, paired = TRUE, alternative = "greater")
    //   V = 40, p-value = 0.01953
    // With no ties and no zeros, the two-sided p-value is twice the one-sided one.
    const result = wilcoxonSignedRankExact(x.map((value, index) => value - (y[index] ?? 0)));
    expect([result.n, result.zeros, result.wPlus, result.wMinus]).toEqual([9, 0, 40, 5]);
    expect(result.pValue / 2).toBeCloseTo(0.01953, 5);
    expect(result.pValue).toBe(20 / 512);
  });

  it('drops zeros, as Wilcoxon did, and gives 1 with nothing left', () => {
    const zeros = wilcoxonSignedRankExact([0, 1, 2]);
    expect([zeros.n, zeros.zeros]).toEqual([2, 1]);
    expect(zeros.pValue).toBe(0.5);
    expect(wilcoxonSignedRankExact([])).toEqual({ n: 0, zeros: 0, wPlus: 0, wMinus: 0, pValue: 1 });
    expect(wilcoxonSignedRankExact([0, 0])).toEqual({
      n: 0,
      zeros: 2,
      wPlus: 0,
      wMinus: 0,
      pValue: 1,
    });
  });

  it('gives 1 with one difference, and 2 / 2^n when all go one way', () => {
    expect(wilcoxonSignedRankExact([3]).pValue).toBe(1);
    expect(wilcoxonSignedRankExact([1, 2, 3, 4, 5]).pValue).toBe(2 / 32);
  });

  it('counts tied sizes exactly, at their shared average rank', () => {
    // Sizes 1, 1, 1 share rank 2 and 2 takes rank 4: W+, the sum of the ranks of the positive
    // differences, = 2 + 2 + 4 = 8 of 10. Over the 16
    // patterns of signs, 4 reach 8 or more and 15 reach 8 or less, so p = 2 * 4 / 16.
    const ties = wilcoxonSignedRankExact([1, 1, -1, 2]);
    expect([ties.wPlus, ties.wMinus]).toEqual([8, 2]);
    expect(ties.pValue).toBe(0.5);
    // All tied and of one sign: only the pattern of all plus reaches W+ = 10.
    const allTied = wilcoxonSignedRankExact([1, 1, 1, 1]);
    expect(allTied.wPlus).toBe(10);
    expect(allTied.pValue).toBe(2 / 16);
  });

  it('is symmetric: the opposite differences swap W+ and W- and keep p', () => {
    const differences = [0.4, -1.2, 2.5, 0.9, -0.3, 1.7, 3.1];
    const here = wilcoxonSignedRankExact(differences);
    const opposite = wilcoxonSignedRankExact(differences.map((difference) => -difference));
    expect([opposite.wPlus, opposite.wMinus]).toEqual([here.wMinus, here.wPlus]);
    expect(opposite.pValue).toBe(here.pValue);
  });

  it('counts a difference within the tolerance as zero, and sizes within it as ties', () => {
    expect(wilcoxonSignedRankExact([1e-12, 1, 2]).n).toBe(3);
    const tolerant = wilcoxonSignedRankExact([1e-12, 1, 2], 1e-9);
    expect([tolerant.n, tolerant.zeros]).toEqual([2, 1]);
    // 0.1 + 0.2 is 0.30000000000000004 in floating point: apart from 0.3 with no tolerance, tied
    // with it at 1e-9.
    const sum = 0.1 + 0.2;
    expect(wilcoxonSignedRankExact([sum, -0.3, 1]).wPlus).toBe(5);
    expect(wilcoxonSignedRankExact([sum, -0.3, 1], 1e-9).wPlus).toBe(4.5);
  });

  it('refuses values that are not finite, a bad tolerance, and more differences than it counts', () => {
    expect(() => wilcoxonSignedRankExact([1, Number.NaN])).toThrow(RangeError);
    expect(() => wilcoxonSignedRankExact([Number.NEGATIVE_INFINITY])).toThrow(RangeError);
    expect(() => wilcoxonSignedRankExact([1], -1)).toThrow('invalid tolerance');
    expect(() => wilcoxonSignedRankExact([1], Number.NaN)).toThrow('invalid tolerance');
    expect(() => wilcoxonSignedRankExact(Array.from({ length: 1_001 }, () => 1))).toThrow(
      'more than the 1000',
    );
  });
});

describe('hodgesLehmann and its interval', () => {
  it("match the output of wilcox.test with conf.int on -2:12 saved in R's sources", () => {
    // R's own output, tests/Examples/stats-Ex.Rout.save in R's sources (https://github.com/wch/r-source,
    // trunk, read on 2026-11-26):
    //   > wilcox.test(  -2:12,        conf.int = TRUE, exact=TRUE)
    //   V = 112, p-value = 0.001465
    //   95.2 percent confidence interval:
    //    2.5 7.5
    //   (pseudo)median
    //               5
    // R prints the level that its exact interval reaches: with n = 15, the interval runs from the
    // 26th smallest to the 26th largest Walsh average, and 1 - 2 * P(T <= 25) = 0.952. It counts
    // every value, the zero included, as this one does. R ranks the zero in its test too: V = 112
    // comes out only if the zero takes rank 1, where this module drops it and gives W+ = 100, so
    // only the estimate and the interval are compared.
    const values = Array.from({ length: 15 }, (_, index) => index - 2);
    expect(hodgesLehmann(values)).toBe(5);
    expect(hodgesLehmannInterval(values)).toEqual({ low: 2.5, high: 7.5 });
  });

  it('is the median of the Walsh averages, and moves with a shift of the data', () => {
    expect(hodgesLehmann([1, 2, 3])).toBe(2);
    expect(hodgesLehmann([-1, 2, 10])).toBe(3.25);
    const differences = [0.952, -0.147, 1.022, 0.43, 0.62, 0.59, 0.49, -0.08, 0.01];
    const shifted = differences.map((difference) => difference + 10);
    expect(hodgesLehmann(shifted)).toBeCloseTo(hodgesLehmann(differences) + 10, 9);
    expect(hodgesLehmann([])).toBeNaN();
  });

  it('takes the exact order statistics of the Walsh averages', () => {
    // Six differences, with T the signed-rank statistic: P(T <= 0) = 1/64 <= 0.025 < P(T <= 1) = 2/64, so the interval runs from
    // the smallest to the largest Walsh average.
    expect(hodgesLehmannInterval([1, 2, 3, 4, 5, 6])).toEqual({ low: 1, high: 6 });
    // Nine differences: P(T <= 5) = 10/512 <= 0.025 < P(T <= 6) = 14/512, so the 6th smallest
    // and the 6th largest averages.
    const differences = [0.952, -0.147, 1.022, 0.43, 0.62, 0.59, 0.49, -0.08, 0.01];
    const averages = differences
      .flatMap((first, index) => differences.slice(index).map((second) => (first + second) / 2))
      .sort((a, b) => a - b);
    const interval = hodgesLehmannInterval(differences);
    expect(interval).toEqual({ low: averages[5], high: averages[averages.length - 6] });
    const estimate = hodgesLehmann(differences);
    expect(interval?.low).toBeLessThanOrEqual(estimate);
    expect(interval?.high).toBeGreaterThanOrEqual(estimate);
    // A lower confidence gives a narrower interval.
    const narrow = hodgesLehmannInterval(differences, 0.8);
    expect(narrow?.low).toBeGreaterThan(interval?.low ?? Number.NaN);
    expect(narrow?.high).toBeLessThan(interval?.high ?? Number.NaN);
  });

  it('takes a tail that equals half of 1 - confidence, as P(T <= k - 1) <= alpha / 2 allows', () => {
    // Four differences at 87.5%: P(T <= 0) = 1/16 is exactly alpha / 2, so k = 1.
    expect(hodgesLehmannInterval([1, 2, 3, 4], 0.875)).toEqual({ low: 1, high: 4 });
  });

  it('is null with too few differences for the level, or none', () => {
    // Five differences cannot reach 95%: the smallest tail is already 1/32 > 0.025.
    expect(hodgesLehmannInterval([1, 2, 3, 4, 5])).toBeNull();
    expect(hodgesLehmannInterval([4])).toBeNull();
    expect(hodgesLehmannInterval([])).toBeNull();
  });

  it('refuses values that are not finite, and a confidence outside 0 to 1', () => {
    expect(() => hodgesLehmann([Number.NaN])).toThrow(RangeError);
    expect(() => hodgesLehmannInterval([1, Number.NaN])).toThrow(RangeError);
    for (const confidence of [0, 1, 1.5, Number.NaN]) {
      expect(() => hodgesLehmannInterval([1, 2, 3, 4, 5, 6], confidence)).toThrow(
        'invalid confidence',
      );
    }
    expect(() => hodgesLehmannInterval(Array.from({ length: 1_001 }, () => 1))).toThrow(
      'more than the 1000',
    );
  });
});

describe('holm', () => {
  // No source found prints Holm's adjusted p-values for literal inputs: R's example for p.adjust
  // draws its p-values at random. These values follow from the definition: the i-th smallest of m
  // p-values becomes the largest of min(1, (m - j + 1) * p(j)) for j up to i.
  it('adjusts in step-down order and keeps the input order', () => {
    expect(holm([0.01, 0.04])).toEqual([0.02, 0.04]);
    expect(holm([0.04, 0.01])).toEqual([0.04, 0.02]);
    expect(holm([0.01, 0.04, 0.03, 0.005])).toEqual([0.03, 0.06, 0.06, 0.02]);
    expect(holm([0.6, 0.7])).toEqual([1, 1]);
  });

  it('never lowers a p-value, never passes 1 or Bonferroni, and keeps the order of the p-values', () => {
    const raw = [0.012, 0.3, 0.001, 0.04, 0.2, 0.049];
    const adjusted = holm(raw);
    raw.forEach((pValue, index) => {
      const value = adjusted[index] ?? Number.NaN;
      expect(value).toBeGreaterThanOrEqual(pValue);
      expect(value).toBeLessThanOrEqual(Math.min(1, raw.length * pValue));
    });
    const byRaw = raw.map((pValue, index) => [pValue, adjusted[index] ?? 0] as const);
    byRaw.sort((left, right) => left[0] - right[0]);
    byRaw.slice(1).forEach(([, value], index) => {
      expect(value).toBeGreaterThanOrEqual(byRaw[index]?.[1] ?? 0);
    });
  });

  it('gives nothing for no p-value, and refuses one outside 0 to 1', () => {
    expect(holm([])).toEqual([]);
    expect(holm([0.03])).toEqual([0.03]);
    expect(() => holm([0.5, -0.1])).toThrow('invalid p-value');
    expect(() => holm([1.1])).toThrow('invalid p-value');
    expect(() => holm([Number.NaN])).toThrow('invalid p-value');
  });
});
