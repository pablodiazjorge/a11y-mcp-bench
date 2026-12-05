// Tests of the power simulation. The exact method is checked against closed forms and a direct
// sum; the Monte Carlo method against the exact one, within its standard error; and both against
// the nominal level of the test at effect 0.

import { describe, expect, it } from 'vitest';
import {
  ALPHA,
  decisionProbability,
  discordance,
  exactPower,
  exactPowerCurve,
  intercept,
  intercepts,
  rejectionLimits,
  signDiscordance,
  simulate,
  taskSampler,
  taskStrata,
  validateModel,
  type Model,
  type Stratum,
} from '../src/power.ts';
import { smallestTasks } from '../src/power-tables.ts';
import { mcnemarFromCounts } from '../src/stats.ts';

// These tests compute exact curves up to 500 tasks or simulate thousands of studies. Alone they
// take about 2 s, but several times longer under coverage beside the other test files, so they get
// more than the default 5 s.
const HEAVY = { timeout: 60_000 };

function single(baseRate: number, effect: number, sigma = 1.5, tau = 0.5): Model {
  return { sigma, tau, strata: [{ name: 'axe', share: 1, baseRate, effect }] };
}

const STRATA: readonly Stratum[] = [
  { name: 'axe', share: 0.4, baseRate: 0.6, effect: 0.15 },
  { name: 'keyboard', share: 0.3, baseRate: 0.4, effect: 0.25 },
  { name: 'angular', share: 0.15, baseRate: 0.3, effect: 0.1 },
  { name: 'control', share: 0.15, baseRate: 0.5, effect: 0 },
];

const logit = (p: number): number => Math.log(p / (1 - p));

/** Whether a Monte Carlo estimate lies within 4 of its standard errors of the exact value. */
function expectWithinError(
  estimate: { power: number; standardError: number },
  exact: number,
): void {
  // The standard error of the estimate, at least that of 1 rejection, so that 0 is not exact.
  const error = Math.max(estimate.standardError, 1e-3);
  expect(Math.abs(estimate.power - exact)).toBeLessThan(4 * error);
}

describe('validateModel', () => {
  const base = single(0.5, 0.1);
  const withStrata = (strata: readonly Stratum[]): Model => ({ ...base, strata });
  it.each([
    ['a negative sigma', { ...base, sigma: -1 }],
    ['an infinite tau', { ...base, tau: Number.POSITIVE_INFINITY }],
    ['no stratum', withStrata([])],
    ['five strata', withStrata([...STRATA, STRATA[0]!])],
    ['a stratum twice', withStrata([STRATA[0]!, { ...STRATA[0]!, share: 0.6 }])],
    [
      'a share of 0',
      withStrata([
        { ...STRATA[0]!, share: 0 },
        { ...STRATA[1]!, share: 1 },
      ]),
    ],
    ['shares that add up to 0.9', withStrata([{ ...STRATA[0]!, share: 0.9 }])],
    ['a fix rate of 0 in A', single(0, 0.1)],
    ['a fix rate of 1 in B', single(0.7, 0.3)],
    [
      'controls with an effect',
      withStrata([{ name: 'control', share: 1, baseRate: 0.5, effect: 0.1 }]),
    ],
    ['no stratum in the test', withStrata([{ ...STRATA[0]!, share: 1, tested: false }])],
  ])('refuses %s', (_, model) => {
    expect(() => validateModel(model)).toThrow(RangeError);
  });

  it('accepts four strata and a negative effect', () => {
    expect(() => validateModel(withStrata(STRATA))).not.toThrow();
    expect(() => validateModel(single(0.5, -0.2))).not.toThrow();
  });

  it('refuses a study with no runs, no tasks or no simulated study', () => {
    expect(() => exactPowerCurve(base, 'first', 0, 10)).toThrow(RangeError);
    expect(() => exactPowerCurve(base, 'first', 1, 0)).toThrow(RangeError);
    expect(() => simulate({ model: base, tasks: 10, runs: 1 }, 0, 1n)).toThrow(RangeError);
    expect(() => simulate({ model: base, tasks: 1.5, runs: 1 }, 10, 1n)).toThrow(RangeError);
  });
});

describe('taskStrata', () => {
  it('splits 20 tasks 8, 6, 3 and 3 among shares of 40%, 30%, 15% and 15%', () => {
    const counts = [0, 0, 0, 0];
    for (const stratum of taskStrata(STRATA, 20)) counts[stratum] = (counts[stratum] ?? 0) + 1;
    expect(counts).toEqual([8, 6, 3, 3]);
  });

  it('gives the allocation of fewer tasks as the start of the list for more', () => {
    for (const tasks of [1, 7, 24, 30]) {
      expect(taskStrata(STRATA, 50).slice(0, tasks)).toEqual(taskStrata(STRATA, tasks));
    }
  });
});

describe('calibration', () => {
  it('is the plain logit when nothing varies from task to task', () => {
    expect(intercept(0.3, 0)).toBeCloseTo(logit(0.3), 12);
    const { a, b } = intercepts(single(0.3, 0.2, 0, 0), {
      name: 'axe',
      share: 1,
      baseRate: 0.3,
      effect: 0.2,
    });
    expect(a).toBeCloseTo(logit(0.3), 12);
    expect(b).toBeCloseTo(logit(0.5), 12);
  });

  it('moves the intercept away from 0 as the spread grows, for a rate under 50%', () => {
    expect(intercept(0.5, 2)).toBeCloseTo(0, 12);
    expect(intercept(0.3, 2)).toBeLessThan(logit(0.3));
  });

  it('uses the same intercept in A and B when the effect is 0', () => {
    const { a, b } = intercepts(single(0.4, 0), {
      name: 'axe',
      share: 1,
      baseRate: 0.4,
      effect: 0,
    });
    expect(b).toBe(a);
  });

  it('refuses a mean rate of 1', () => {
    expect(() => intercept(1, 1)).toThrow(RangeError);
  });
});

describe('decisionProbability', () => {
  it('is the rate of one run for the first run, and for a majority of 1', () => {
    expect(decisionProbability('first', 5, 0.3)).toBe(0.3);
    expect(decisionProbability('majority', 1, 0.3)).toBe(0.3);
  });

  it('counts more than half of the runs, and a tie as not fixed', () => {
    const p = 0.3;
    expect(decisionProbability('majority', 3, p)).toBeCloseTo(p ** 3 + 3 * p ** 2 * (1 - p), 14);
    expect(decisionProbability('majority', 2, p)).toBeCloseTo(p ** 2, 14);
    expect(decisionProbability('majority', 4, p)).toBeCloseTo(p ** 4 + 4 * p ** 3 * (1 - p), 14);
  });
});

describe('discordance', () => {
  it('is the product of the two rates when nothing varies from task to task', () => {
    const model = single(0.3, 0.2, 0, 0);
    const { onlyA, onlyB } = discordance(model, model.strata[0]!, 'first', 1);
    expect(onlyA).toBeCloseTo(0.3 * 0.5, 10);
    expect(onlyB).toBeCloseTo(0.7 * 0.5, 10);
  });

  it('differs by exactly the effect, since only B minus only A is the difference of the rates', () => {
    for (const [baseRate, effect] of [
      [0.3, 0.1],
      [0.5, 0.15],
      [0.7, 0.2],
    ] as const) {
      const model = single(baseRate, effect);
      const { onlyA, onlyB } = discordance(model, model.strata[0]!, 'first', 1);
      expect(onlyB - onlyA).toBeCloseTo(effect, 9);
    }
  });

  it('has fewer discordant tasks when the difficulty spreads more', () => {
    const narrow = single(0.5, 0.15, 0.5);
    const wide = single(0.5, 0.15, 2.5);
    const sum = ({ onlyA, onlyB }: { onlyA: number; onlyB: number }): number => onlyA + onlyB;
    expect(sum(discordance(wide, wide.strata[0]!, 'first', 1))).toBeLessThan(
      sum(discordance(narrow, narrow.strata[0]!, 'first', 1)),
    );
  });
});

describe('rejectionLimits', () => {
  it('needs at least 6 discordant pairs, all one way, for p < 0.05', () => {
    expect(mcnemarFromCounts(0, 5).pValue).toBeCloseTo(2 / 32, 12);
    expect(mcnemarFromCounts(0, 6).pValue).toBeCloseTo(2 / 64, 12);
    const limits = rejectionLimits(20);
    expect(limits.slice(0, 7)).toEqual([-1, -1, -1, -1, -1, -1, 0]);
    // With 20 tasks, every split that rejects has 6 or more discordant pairs.
    const rejecting: [number, number][] = [];
    for (let a = 0; a <= 20; a++) {
      for (let b = 0; a + b <= 20; b++) {
        if (mcnemarFromCounts(a, b).pValue < ALPHA) rejecting.push([a, b]);
      }
    }
    expect(Math.min(...rejecting.map(([a, b]) => a + b))).toBe(6);
    expect(rejecting).toContainEqual([0, 6]);
    for (const [a, b] of rejecting) expect(Math.min(a, b)).toBeLessThanOrEqual(limits[a + b]!);
  });

  it('gives the same limits as each p-value, at any level', () => {
    for (const alpha of [0.05, 0.01]) {
      const limits = rejectionLimits(60, alpha);
      for (let discordant = 0; discordant <= 60; discordant++) {
        for (let smaller = 0; 2 * smaller <= discordant; smaller++) {
          const p = mcnemarFromCounts(smaller, discordant - smaller).pValue;
          expect(smaller <= limits[discordant]!).toBe(p < alpha);
        }
      }
    }
  });
});

describe('exactPowerCurve', HEAVY, () => {
  it('cannot reject with fewer than 6 tasks', () => {
    expect(exactPowerCurve(single(0.5, 0.3), 'first', 1, 6).slice(0, 6)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
  });

  it('matches a direct sum over the multinomial distribution of the counts', () => {
    const model = single(0.4, 0.2);
    const { onlyA, onlyB } = discordance(model, model.strata[0]!, 'majority', 3);
    const tasks = 12;
    const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));
    let power = 0;
    for (let a = 0; a <= tasks; a++) {
      for (let b = 0; a + b <= tasks; b++) {
        if (mcnemarFromCounts(a, b).pValue >= ALPHA) continue;
        const ways = factorial(tasks) / (factorial(a) * factorial(b) * factorial(tasks - a - b));
        power += ways * onlyA ** a * onlyB ** b * (1 - onlyA - onlyB) ** (tasks - a - b);
      }
    }
    expect(exactPower({ model, tasks, runs: 3 }, 'majority')).toBeCloseTo(power, 12);
  });

  it('keeps the false-positive rate at or under 5% at effect 0', () => {
    for (const model of [single(0.3, 0), single(0.7, 0, 2.5, 1)]) {
      for (const runs of [1, 3, 5]) {
        for (const rule of ['first', 'majority'] as const) {
          const curve = exactPowerCurve(model, rule, runs, 60);
          expect(Math.max(...curve)).toBeLessThanOrEqual(ALPHA);
        }
      }
    }
  });

  it('gives the one-run rule the same power whatever the number of runs', () => {
    const model = single(0.5, 0.15);
    expect(exactPower({ model, tasks: 30, runs: 5 }, 'first')).toBe(
      exactPower({ model, tasks: 30, runs: 1 }, 'first'),
    );
  });

  it('gives more power to the majority of 5 runs than to one run', () => {
    const study = { model: single(0.5, 0.15), tasks: 40, runs: 5 };
    expect(exactPower(study, 'majority')).toBeGreaterThan(exactPower(study, 'first') + 0.2);
  });
});

describe('a stratum left out of the test', HEAVY, () => {
  // With equal shares, the tasks alternate between the two strata, starting with the first.
  const model: Model = {
    sigma: 1.5,
    tau: 0.5,
    strata: [
      { name: 'axe', share: 0.5, baseRate: 0.4, effect: 0.2 },
      { name: 'control', share: 0.5, baseRate: 0.5, effect: 0, tested: false },
    ],
  };

  it('adds no pair, so 2m tasks have the power of m tested tasks', () => {
    const mixed = exactPowerCurve(model, 'majority', 3, 40);
    const alone = exactPowerCurve(single(0.4, 0.2), 'majority', 3, 20);
    for (let tasks = 1; tasks <= 20; tasks++)
      expect(mixed[2 * tasks]).toBeCloseTo(alone[tasks]!, 12);
  });

  it('gives the Monte Carlo the same power, and still counts its runs in the fix rates', () => {
    const study = { model, tasks: 40, runs: 3 };
    const { power, fixRate } = simulate(study, 4_000, 8n);
    expectWithinError(power.first, exactPower(study, 'first'));
    expectWithinError(power.majority, exactPower(study, 'majority'));
    // Half the runs are controls at 50%, half the tested stratum at 40% in A and 60% in B.
    expect(Math.abs(fixRate.a - 0.45)).toBeLessThan(0.012);
    expect(Math.abs(fixRate.b - 0.55)).toBeLessThan(0.012);
  });
});

describe('smallestTasks', () => {
  it('tells where a curve first reaches the target and from where it stays there', () => {
    expect(smallestTasks([0, 0.5, 0.81, 0.79, 0.85, 0.9], 0.8)).toEqual({ reaches: 2, stays: 4 });
    expect(smallestTasks([0, 0.9, 0.7], 0.8)).toEqual({ reaches: 1, stays: null });
    expect(smallestTasks([0, 0.1, 0.2], 0.8)).toEqual({ reaches: null, stays: null });
  });
});

describe('simulate', HEAVY, () => {
  it('records everything that reproduces it', () => {
    const study = { model: single(0.5, 0.2), tasks: 20, runs: 3 };
    const result = simulate(study, 1_000, 42n);
    expect(result).toMatchObject({ version: 1, seed: '42', studies: 1_000, alpha: ALPHA, study });
    expect(result.power.first.standardError).toBeCloseTo(
      Math.sqrt((result.power.first.power * (1 - result.power.first.power)) / 1_000),
      15,
    );
  });

  it('gives the same counts as version 1 for the same seed', () => {
    // A change here changes the tables: bump SIMULATION_VERSION and run `npm run gen`.
    const { power } = simulate({ model: single(0.5, 0.2), tasks: 20, runs: 3 }, 1_000, 42n);
    expect([
      power.first.rejections,
      power.majority.rejections,
      power['each-run'].rejections,
    ]).toEqual([173, 297, 659]);
  });

  it('gives a different estimate with a different seed', () => {
    const study = { model: single(0.5, 0.2), tasks: 20, runs: 3 };
    expect(simulate(study, 1_000, 43n).power.first.rejections).not.toBe(173);
  });

  it('gives the three rules the same pairs with one run', () => {
    const { power } = simulate({ model: single(0.5, 0.15), tasks: 30, runs: 1 }, 2_000, 7n);
    expect(power.majority).toEqual(power.first);
    expect(power['each-run']).toEqual(power.first);
  });

  it('fixes tasks at the rates of the model, independently of the integrals', () => {
    const { fixRate } = simulate({ model: single(0.3, 0.2), tasks: 30, runs: 3 }, 3_000, 11n);
    // About 0.003 of standard error, from 90,000 tasks per condition.
    expect(Math.abs(fixRate.a - 0.3)).toBeLessThan(0.012);
    expect(Math.abs(fixRate.b - 0.5)).toBeLessThan(0.012);
  });

  it('agrees with the exact power within 4 standard errors, with one stratum, four and even runs', () => {
    const cases = [
      { study: { model: single(0.5, 0.15), tasks: 30, runs: 3 }, seed: 1n },
      { study: { model: single(0.3, 0.3, 2.5, 1), tasks: 20, runs: 5 }, seed: 2n },
      { study: { model: { sigma: 1.5, tau: 0.5, strata: STRATA }, tasks: 40, runs: 3 }, seed: 3n },
      // An even number of runs, where a tie must count as not fixed in both methods.
      { study: { model: single(0.5, 0.2, 1, 0.5), tasks: 30, runs: 2 }, seed: 6n },
    ];
    for (const { study, seed } of cases) {
      const { power } = simulate(study, 4_000, seed);
      expectWithinError(power.first, exactPower(study, 'first'));
      expectWithinError(power.majority, exactPower(study, 'majority'));
    }
  });

  it('keeps the false-positive rate near the exact one at effect 0', () => {
    const study = { model: single(0.5, 0), tasks: 50, runs: 5 };
    const { power } = simulate(study, 4_000, 4n);
    expectWithinError(power.first, exactPower(study, 'first'));
    expectWithinError(power.majority, exactPower(study, 'majority'));
  });

  it('keeps every run as its own pair under 5% only when tau is 0', () => {
    const level = (tau: number): { power: number; standardError: number } =>
      simulate({ model: single(0.5, 0, 1.5, tau), tasks: 30, runs: 5 }, 4_000, 5n).power[
        'each-run'
      ];
    const independent = level(0);
    expect(independent.power).toBeLessThan(ALPHA + 4 * independent.standardError);
    const clustered = level(1);
    expect(clustered.power).toBeGreaterThan(ALPHA + 4 * clustered.standardError);
  });
});

describe('the sign rule', () => {
  it('is the one-run rule when there is one run', () => {
    const model = single(0.4, 0.2);
    const sign = exactPowerCurve(model, 'sign', 1, 30);
    const first = exactPowerCurve(model, 'first', 1, 30);
    sign.forEach((power, tasks) => expect(power).toBeCloseTo(first[tasks]!, 12));
  });

  it('gives the closed form when nothing varies from task to task', () => {
    const model = single(0.3, 0.2, 0, 0);
    // Two runs: A fixes 0, 1 or 2 with 0.49, 0.42 and 0.09; B with 0.25, 0.5 and 0.25.
    const a = [0.49, 0.42, 0.09];
    const b = [0.25, 0.5, 0.25];
    let aAbove = 0;
    let bAbove = 0;
    for (let x = 0; x <= 2; x++) {
      for (let y = 0; y < x; y++) {
        aAbove += a[x]! * b[y]!;
        bAbove += b[x]! * a[y]!;
      }
    }
    const { onlyA, onlyB } = signDiscordance(model, model.strata[0]!, 2);
    expect(onlyA).toBeCloseTo(aAbove, 10);
    expect(onlyB).toBeCloseTo(bAbove, 10);
  });
});

describe('taskSampler', () => {
  it('fills outcomes that agree with each other, and the same ones for the same seed', () => {
    const study = { model: single(0.5, 0.2), tasks: 30, runs: 5 };
    const first = taskSampler(study, 3n);
    const second = taskSampler(study, 3n);
    first.next();
    second.next();
    const { runsA, runsB, onlyA, onlyB, first: firstRun } = first.outcomes;
    for (let task = 0; task < 30; task++) {
      expect(onlyA[task]! - onlyB[task]!).toBe(runsA[task]! - runsB[task]!);
      expect(onlyA[task]!).toBeLessThanOrEqual(runsA[task]!);
      expect([0, 1, 2]).toContain(firstRun[task]);
    }
    expect(second.outcomes.runsB).toEqual(runsB);
  });
});
