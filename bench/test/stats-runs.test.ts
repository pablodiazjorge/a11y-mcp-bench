// Tests of the analyses on each task's runs in the statistics module: the sign test, the paired
// test of mean differences, the clustered McNemar test, and the normal and Student t tails they
// read. Each published value names its source; the t tail is also checked against an integral
// of its density that shares none of its steps.

import { describe, expect, it } from 'vitest';
import {
  mcnemarClustered,
  mcnemarFromCounts,
  meanInterval,
  normalTwoSidedP,
  pairedMean,
  signTest,
  studentQuantile,
  studentTwoSidedP,
} from '../src/stats.ts';

/**
 * P(|T| > t) for Student's t, by Simpson's rule on the density, with its constant from the gamma
 * function at whole and half numbers: a check of the closed form that shares none of its steps.
 */
function studentTailBySimpson(t: number, df: number): number {
  const logGamma = (x: number): number => {
    let total = 0;
    let rest = x;
    while (rest > 1.25) {
      rest -= 1;
      total += Math.log(rest);
    }
    return total + (rest === 1 ? 0 : 0.5 * Math.log(Math.PI));
  };
  const constant = Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2)) / Math.sqrt(df * Math.PI);
  const density = (x: number): number => constant * (1 + (x * x) / df) ** (-(df + 1) / 2);
  const steps = 20_000;
  const step = t / steps;
  let sum = density(0) + density(t);
  for (let index = 1; index < steps; index++)
    sum += (index % 2 === 1 ? 4 : 2) * density(index * step);
  return 1 - 2 * ((sum * step) / 3);
}

describe('signTest', () => {
  it('counts the signs and gives the binomial p-value of the McNemar test', () => {
    const result = signTest([2, 1, 0, -1, 3, 4, 1, 0]);
    expect(result).toMatchObject({ positive: 5, negative: 1, zeros: 2 });
    expect(result.pValue).toBe(mcnemarFromCounts(1, 5).pValue);
    expect(result.pValue).toBeCloseTo(14 / 64, 12);
  });

  it('counts a difference within the tolerance as zero', () => {
    expect(signTest([0.05, -0.05, 1], 0.1)).toMatchObject({ positive: 1, negative: 0, zeros: 2 });
  });

  it('refuses a value that is not finite and a negative tolerance', () => {
    expect(() => signTest([1, Number.NaN])).toThrow(RangeError);
    expect(() => signTest([1], -1)).toThrow(RangeError);
  });
});

describe('normalTwoSidedP', () => {
  it('matches the integral of the normal density, on both sides of 3, where its method changes', () => {
    const density = (x: number): number => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
    for (const z of [0.5, 1.5, 1.96, 3.2, 4.5, 5.5]) {
      // 1 - 2 times the integral from 0 to z, by Simpson's rule.
      const steps = 20_000;
      const step = z / steps;
      let sum = density(0) + density(z);
      for (let index = 1; index < steps; index++) {
        sum += (index % 2 === 1 ? 4 : 2) * density(index * step);
      }
      expect(normalTwoSidedP(z)).toBeCloseTo(1 - (2 * sum * step) / 3, 12);
    }
  });

  it('gives the known values of erfc, as erfc(x) = p at z = x times the square root of 2', () => {
    for (const [x, erfc] of [
      [0.5, 0.4795001221869535],
      [1, 0.1572992070502851],
      [2, 0.004677734981047266],
      [3, 2.209049699858544e-5],
      [4, 1.541725790028002e-8],
    ] as const) {
      expect(normalTwoSidedP(x * Math.SQRT2) / erfc).toBeCloseTo(1, 12);
    }
  });

  it('gives 1 at 0 and 0.05 at the 0.975 quantile, and joins its two methods at 3', () => {
    expect(normalTwoSidedP(0)).toBe(1);
    expect(normalTwoSidedP(-1.959963984540054)).toBeCloseTo(0.05, 14);
    const below = normalTwoSidedP(2.9999999 * Math.SQRT2);
    const above = normalTwoSidedP(3.0000001 * Math.SQRT2);
    expect(below / above).toBeCloseTo(1, 5);
    expect(() => normalTwoSidedP(Number.NaN)).toThrow(RangeError);
  });
});

describe('studentTwoSidedP', () => {
  it('gives the closed forms for 1 and 2 degrees of freedom', () => {
    for (const t of [0.3, 1, 4.3, 12.7]) {
      expect(studentTwoSidedP(t, 1)).toBeCloseTo(1 - (2 / Math.PI) * Math.atan(t), 14);
      expect(studentTwoSidedP(-t, 2)).toBeCloseTo(1 - t / Math.sqrt(t * t + 2), 14);
    }
  });

  it('matches the integral of the density, for odd and even degrees of freedom', () => {
    for (const [t, df] of [
      [2.5, 4],
      [1, 19],
      [2.1, 19],
      [2.1, 29],
      [1, 47],
      [2, 59],
    ] as const) {
      expect(studentTwoSidedP(t, df)).toBeCloseTo(studentTailBySimpson(t, df), 10);
    }
  });

  it('gives 0.05 at the 0.975 quantiles of 19 and 29 degrees of freedom', () => {
    expect(studentTwoSidedP(2.093024054408263, 19)).toBeCloseTo(0.05, 12);
    expect(studentTwoSidedP(2.045229642132703, 29)).toBeCloseTo(0.05, 12);
  });

  it('gives 1 at 0 and 0 at infinity, and refuses what it cannot read', () => {
    expect(studentTwoSidedP(0, 5)).toBe(1);
    expect(studentTwoSidedP(Number.POSITIVE_INFINITY, 5)).toBeCloseTo(0, 14);
    expect(() => studentTwoSidedP(Number.NaN, 5)).toThrow(RangeError);
    expect(() => studentTwoSidedP(1, 0)).toThrow(RangeError);
    expect(() => studentTwoSidedP(1, 2.5)).toThrow(RangeError);
  });
});

describe('studentQuantile', () => {
  it('gives the closed forms for 1 and 2 degrees of freedom', () => {
    // With 1 degree of freedom, t is Cauchy: P(|T| <= t) = (2 / pi) atan(t), so t = tan(pi c / 2).
    // With 2, P(|T| <= t) = t / sqrt(t^2 + 2), so t = c sqrt(2 / (1 - c^2)).
    for (const confidence of [0.5, 0.9, 0.95, 0.99]) {
      expect(studentQuantile(confidence, 1)).toBeCloseTo(Math.tan((Math.PI * confidence) / 2), 9);
      expect(studentQuantile(confidence, 2)).toBeCloseTo(
        confidence * Math.sqrt(2 / (1 - confidence ** 2)),
        12,
      );
    }
  });

  it('gives the 0.975 quantiles of the table of critical values, as printed there', () => {
    // NIST/SEMATECH e-Handbook of Statistical Methods, section 1.3.6.7.2, "Critical values of the
    // Student's t distribution" (https://www.itl.nist.gov/div898/handbook/eda/section3/eda3672.htm),
    // to three decimals: 12.706 for 1 degree of freedom, 2.776 for 4 (the study's 5 controls),
    // 2.228 for 10, 2.042 for 30 and 2.018 for 42 (the study's 43 tasks in the test).
    for (const [df, printed] of [
      [1, 12.706],
      [4, 2.776],
      [10, 2.228],
      [30, 2.042],
      [42, 2.018],
    ] as const) {
      expect(studentQuantile(0.95, df)).toBeCloseTo(printed, 3);
    }
  });

  it('inverts studentTwoSidedP, at the quantiles that its own tests use', () => {
    expect(studentQuantile(0.95, 19)).toBeCloseTo(2.093024054408263, 12);
    expect(studentQuantile(0.95, 29)).toBeCloseTo(2.045229642132703, 12);
    for (const [confidence, df] of [
      [0.95, 4],
      [0.99, 42],
      [0.999, 1],
      [0.6, 7],
    ] as const) {
      expect(studentTwoSidedP(studentQuantile(confidence, df), df)).toBeCloseTo(1 - confidence, 12);
    }
  });

  it('refuses a confidence outside 0 to 1 and degrees of freedom that are not whole', () => {
    for (const confidence of [0, 1, -0.5, 1.5, Number.NaN]) {
      expect(() => studentQuantile(confidence, 4)).toThrow('invalid confidence');
    }
    expect(() => studentQuantile(0.95, 0)).toThrow('invalid degrees of freedom');
    expect(() => studentQuantile(0.95, 2.5)).toThrow('invalid degrees of freedom');
  });
});

describe('meanInterval', () => {
  it('gives the mean plus and minus the t quantile times its standard error', () => {
    // Mean 3 and standard error sqrt(0.5); the 0.975 quantile of 4 degrees of freedom is 2.776
    // in the table above, so the interval is 3 -/+ 1.963.
    const result = meanInterval([1, 2, 3, 4, 5]);
    expect(result.n).toBe(5);
    expect(result.mean).toBe(3);
    expect(result.interval?.low).toBeCloseTo(3 - 2.776 * Math.sqrt(0.5), 3);
    expect(result.interval?.high).toBeCloseTo(3 + 2.776 * Math.sqrt(0.5), 3);
    // At 90%, the table gives 2.132 for 4 degrees of freedom.
    expect(meanInterval([1, 2, 3, 4, 5], 0.9).interval?.high).toBeCloseTo(
      3 + 2.132 * Math.sqrt(0.5),
      3,
    );
  });

  it('is symmetric around the mean and widens with the confidence', () => {
    const differences = [0.2, -0.4, 0.6, 0, 0.2, 0.8];
    const at95 = meanInterval(differences);
    const at99 = meanInterval(differences, 0.99);
    expect(at95.mean).toBeCloseTo(0.2333333333333333, 14);
    expect((at95.interval?.low ?? 0) + (at95.interval?.high ?? 0)).toBeCloseTo(2 * at95.mean, 14);
    expect(at99.interval?.low).toBeLessThan(at95.interval?.low ?? 0);
    expect(at99.interval?.high).toBeGreaterThan(at95.interval?.high ?? 0);
  });

  it('gives no interval with one difference, or when every difference is the same', () => {
    expect(meanInterval([0.4])).toEqual({ n: 1, mean: 0.4, interval: null });
    // The sum of three 0.2 is not exactly 0.6 in floating point, so the spread around the mean is
    // a rounding error, not 0: equal differences are found by comparing them, not by the spread.
    const same = meanInterval([0.2, 0.2, 0.2]);
    expect(same).toMatchObject({ n: 3, interval: null });
    expect(same.mean).toBeCloseTo(0.2, 15);
  });

  it('refuses no difference, a value that is not finite and a confidence outside 0 to 1', () => {
    expect(() => meanInterval([])).toThrow('at least 1 difference');
    expect(() => meanInterval([1, Number.NaN])).toThrow(RangeError);
    expect(() => meanInterval([1, 2], 1)).toThrow('invalid confidence');
    expect(() => meanInterval([1], 0)).toThrow('invalid confidence');
  });
});

describe('pairedMean', () => {
  it('gives the mean over its standard error, read against the normal and against t', () => {
    const result = pairedMean([1, 2, 3, 4, 5]);
    // Standard deviation sqrt(2.5), so the standard error is sqrt(0.5) and the statistic 3 / it.
    expect(result.mean).toBe(3);
    expect(result.standardError).toBeCloseTo(Math.sqrt(0.5), 14);
    expect(result.statistic).toBeCloseTo(3 * Math.SQRT2, 13);
    // The statistic is 3 times the square root of 2, so the normal p-value is erfc(3).
    expect(result.normalPValue / 2.209049699858544e-5).toBeCloseTo(1, 10);
    expect(result.tPValue).toBeCloseTo(studentTailBySimpson(3 * Math.SQRT2, 4), 10);
  });

  it('gives p = 1 when every difference is 0, and p = 0 when every one is the same other value', () => {
    expect(pairedMean([0, 0, 0])).toMatchObject({ statistic: 0, normalPValue: 1, tPValue: 1 });
    expect(pairedMean([-2, -2])).toMatchObject({
      statistic: Number.NEGATIVE_INFINITY,
      normalPValue: 0,
      tPValue: 0,
    });
  });

  it('refuses fewer than 2 differences and a value that is not finite', () => {
    expect(() => pairedMean([1])).toThrow(RangeError);
    expect(() => pairedMean([1, Number.POSITIVE_INFINITY])).toThrow(RangeError);
  });
});

describe('mcnemarClustered', () => {
  it("gives Durkalski's statistic, with each cluster's difference over its pairs", () => {
    const result = mcnemarClustered([
      { pairs: 5, onlyFirst: 2, onlySecond: 0 },
      { pairs: 5, onlyFirst: 0, onlySecond: 1 },
      { pairs: 5, onlyFirst: 1, onlySecond: 1 },
      { pairs: 2, onlyFirst: 1, onlySecond: 0 },
    ]);
    // Differences 2/5, -1/5, 0 and 1/2: (0.7)^2 / (0.16 + 0.04 + 0.25).
    expect(result.statistic).toBeCloseTo(0.49 / 0.45, 14);
    expect(result.pValue).toBeCloseTo(normalTwoSidedP(Math.sqrt(0.49 / 0.45)), 14);
  });

  it('gives p = 1 with no discordant pair', () => {
    expect(mcnemarClustered([{ pairs: 3, onlyFirst: 0, onlySecond: 0 }])).toEqual({
      statistic: 0,
      pValue: 1,
    });
  });

  it.each([
    ['no pair', { pairs: 0, onlyFirst: 0, onlySecond: 0 }],
    ['a negative count', { pairs: 3, onlyFirst: -1, onlySecond: 0 }],
    ['more discordant pairs than pairs', { pairs: 3, onlyFirst: 2, onlySecond: 2 }],
    ['a fraction', { pairs: 3, onlyFirst: 0.5, onlySecond: 0 }],
  ])('refuses a cluster with %s', (_, cluster) => {
    expect(() => mcnemarClustered([cluster])).toThrow(RangeError);
  });
});
