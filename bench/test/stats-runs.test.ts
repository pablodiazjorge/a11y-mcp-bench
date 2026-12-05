// Tests of the analyses on each task's runs in the statistics module: the sign test, the paired
// test of mean differences, the clustered McNemar test, and the normal and Student t tails they
// read. Each published value names its source; the t tail is also checked against an integral
// of its density that shares none of its steps.

import { describe, expect, it } from 'vitest';
import {
  mcnemarClustered,
  mcnemarFromCounts,
  normalTwoSidedP,
  pairedMean,
  signTest,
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
