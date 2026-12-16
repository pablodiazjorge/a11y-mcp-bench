// Tests of the simulation of the analyses on each task's runs. The fast paths are checked against
// the functions of `stats.ts`, decision for decision; the exact analyses against their exact
// power; and the tests that are exact by construction against the nominal level at effect 0.

import { describe, expect, it } from 'vitest';
import { exactPower, simulate, type Model } from '../src/power.ts';
import {
  groupedSignedRankP,
  simulateAnalyses,
  simulateCoverage,
  trueMeanDifference,
} from '../src/power-analyses.ts';
import { randomFrom, xoshiro128StarStar } from '../src/random.ts';
import { meanInterval, wilcoxonSignedRankExact } from '../src/stats.ts';

// These tests simulate thousands of studies: about 2 s alone, several times longer under coverage
// beside the other test files.
const HEAVY = { timeout: 60_000 };

function single(baseRate: number, effect: number, sigma = 1.5, tau = 0.5): Model {
  return { sigma, tau, strata: [{ name: 'axe', share: 1, baseRate, effect }] };
}

/** Whether a Monte Carlo estimate lies within 4 of its standard errors of the exact value. */
function expectWithinError(
  estimate: { power: number; standardError: number },
  exact: number,
): void {
  const error = Math.max(estimate.standardError, 1e-3);
  expect(Math.abs(estimate.power - exact)).toBeLessThan(4 * error);
}

describe('groupedSignedRankP', () => {
  it('gives the p-value of wilcoxonSignedRankExact for the same differences', () => {
    const { uniform } = randomFrom(xoshiro128StarStar(11n));
    const draw = (below: number): number => Math.floor(uniform() * below);
    // Small structures, and some as large as those of 60 tasks with 5 runs.
    for (let trial = 0; trial < 340; trial++) {
      const sizes = 1 + draw(5);
      const largest = trial < 300 ? 9 : 25;
      const counts = [0, ...Array.from({ length: sizes }, () => draw(largest))];
      const positives = counts.map((count) => draw(count + 1));
      const differences = counts.flatMap((count, size) => [
        ...Array.from({ length: positives[size]! }, () => size),
        ...Array.from({ length: count - positives[size]! }, () => -size),
      ]);
      const expected = wilcoxonSignedRankExact(differences).pValue;
      expect(groupedSignedRankP(counts, positives)).toBeCloseTo(expected, 12);
    }
  });

  it('gives 1 with no difference, and the sign test when every size is the same', () => {
    expect(groupedSignedRankP([4, 0, 0], [0, 0, 0])).toBe(1);
    // Ten differences of size 1, all positive: 2 / 2^10.
    expect(groupedSignedRankP([0, 10], [0, 10])).toBeCloseTo(2 / 1024, 14);
  });
});

describe('simulateAnalyses', HEAVY, () => {
  it('gives the decisions of the functions of stats.ts', () => {
    for (const model of [
      single(0.5, 0.1),
      single(0.3, 0, 1.5, 1),
      {
        sigma: 1.5,
        tau: 0.5,
        strata: [
          { name: 'axe' as const, share: 0.6, baseRate: 0.5, effect: 0.2 },
          { name: 'control' as const, share: 0.4, baseRate: 0.5, effect: 0, tested: false },
        ],
      },
    ]) {
      const study = { model, tasks: 24, runs: 5 };
      const fast = simulateAnalyses(study, 300, 3n);
      const slow = simulateAnalyses(study, 300, 3n, 0.05, true);
      expect(fast.power).toEqual(slow.power);
    }
  });

  it('draws the same studies as simulate, so the shared rules give the same counts', () => {
    const study = { model: single(0.5, 0.15), tasks: 30, runs: 3 };
    const analyses = simulateAnalyses(study, 2_000, 9n);
    const rules = simulate(study, 2_000, 9n);
    expect(analyses.power.majority).toEqual(rules.power.majority);
    expect(analyses.power['each-run']).toEqual(rules.power['each-run']);
    expect(analyses.fixRate).toEqual(rules.fixRate);
  });

  it('agrees with the exact power of the majority and the sign test within 4 standard errors', () => {
    for (const [study, seed] of [
      [{ model: single(0.5, 0.15), tasks: 40, runs: 5 }, 1n],
      [{ model: single(0.7, 0, 1.5, 1), tasks: 20, runs: 3 }, 2n],
    ] as const) {
      const { power } = simulateAnalyses(study, 4_000, seed);
      expectWithinError(power.majority, exactPower(study, 'majority'));
      expectWithinError(power.sign, exactPower(study, 'sign'));
    }
  });

  it('keeps the sign and Wilcoxon tests at the nominal level at effect 0, whatever tau', () => {
    const { power } = simulateAnalyses(
      { model: single(0.5, 0, 1.5, 1), tasks: 48, runs: 5 },
      4_000,
      4n,
    );
    for (const analysis of ['sign', 'wilcoxon'] as const) {
      expect(power[analysis].power).toBeLessThan(0.05 + 4 * power[analysis].standardError);
    }
  });

  it('keeps the large-sample tests near the nominal level at 60 tasks with no effect', () => {
    const { power } = simulateAnalyses(
      { model: single(0.5, 0, 1.5, 0), tasks: 60, runs: 5 },
      4_000,
      6n,
    );
    for (const analysis of ['clustered-mcnemar', 'paired-normal', 'paired-t'] as const) {
      // Within 4 standard errors, plus 1 point for the large-sample approximation.
      expect(Math.abs(power[analysis].power - 0.05)).toBeLessThan(
        4 * power[analysis].standardError + 0.01,
      );
    }
  });

  it('gives the McNemar rules, the sign test and the Wilcoxon test the same counts with one run', () => {
    const { power } = simulateAnalyses({ model: single(0.4, 0.2), tasks: 30, runs: 1 }, 1_000, 5n);
    expect(power['each-run']).toEqual(power.majority);
    expect(power.sign).toEqual(power.majority);
    expect(power.wilcoxon).toEqual(power.majority);
  });

  it('refuses a number of studies that is not a positive integer', () => {
    const study = { model: single(0.5, 0.1), tasks: 20, runs: 3 };
    expect(() => simulateAnalyses(study, 0, 1n)).toThrow(RangeError);
  });
});

describe('trueMeanDifference', () => {
  it('weighs the effect of each tested stratum by its tasks', () => {
    const model: Model = {
      sigma: 1.5,
      tau: 0.5,
      strata: [
        { name: 'axe', share: 0.5, baseRate: 0.5, effect: 0.2 },
        { name: 'keyboard', share: 0.25, baseRate: 0.4, effect: 0.1 },
        { name: 'control', share: 0.25, baseRate: 0.5, effect: 0.3, tested: false },
      ],
    };
    // 4 tasks: 2, 1 and 1; the control leaves the test, so (2 * 0.2 + 0.1) / 3.
    expect(trueMeanDifference({ model, tasks: 4, runs: 5 })).toBeCloseTo(0.5 / 3, 14);
  });

  it('refuses a study with no task in the test', () => {
    const model: Model = {
      sigma: 1,
      tau: 0,
      strata: [{ name: 'control', share: 1, baseRate: 0.5, effect: 0, tested: false }],
    };
    expect(() => trueMeanDifference({ model, tasks: 3, runs: 5 })).toThrow('no task');
  });
});

describe('simulateCoverage', HEAVY, () => {
  it('counts the intervals that hold the truth, and those that none could give', () => {
    const study = { model: single(0.5, 0.1), tasks: 5, runs: 5 };
    const result = simulateCoverage(study, 500, 3n, 0.95);
    expect(result).toMatchObject({ studies: 500, confidence: 0.95, seed: '3', truth: 0.1 });
    // A 95% interval of a mean over 5 tasks holds the truth in about 95% of studies.
    expect(result.covered / 500).toBeGreaterThan(0.9);
    expect(result.covered + result.noInterval).toBeLessThanOrEqual(500);
    // A narrower confidence covers less with the same studies.
    expect(simulateCoverage(study, 500, 3n, 0.5).covered).toBeLessThan(result.covered);
  });

  it('gives no interval when every difference is the same, and so counts no coverage', () => {
    // A rate near 0 in both conditions leaves every difference at 0 in almost every study.
    const study = { model: single(0.001, 0, 0.1, 0), tasks: 3, runs: 1 };
    const result = simulateCoverage(study, 200, 9n, 0.95);
    expect(result.noInterval).toBeGreaterThan(190);
    expect(result.covered + result.noInterval).toBe(200);
    expect(meanInterval([0, 0, 0]).interval).toBeNull();
  });

  it('gives a median half-width of NaN when no study gives an interval', () => {
    const study = { model: single(0.000001, 0, 0.1, 0), tasks: 2, runs: 1 };
    const result = simulateCoverage(study, 20, 1n, 0.95);
    expect(result.noInterval).toBe(20);
    expect(result.medianHalfWidth).toBeNaN();
  });

  it('refuses a number of studies that is not a positive integer', () => {
    expect(() =>
      simulateCoverage({ model: single(0.5, 0), tasks: 5, runs: 5 }, 0, 1n, 0.95),
    ).toThrow(RangeError);
  });
});
