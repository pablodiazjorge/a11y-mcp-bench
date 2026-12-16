// The power simulation of the exact McNemar test on the tasks that each condition fixed, which
// ADR 0011 first planned as study 1's primary test; ADR 0017 takes the Wilcoxon test of
// `power-analyses.ts` instead. Study 1 plans three conditions (ADR 0001): no MCP server (A), this
// project's server (B) and a third-party server (C). The simulation models one comparison, a
// server condition against A, written B here. It answers two questions before the study runs:
// how likely the test is to detect an effect of a given size (its power), and how often it
// reports an effect that is not there (its false-positive rate, at effect 0).
//
// Each task gives a pair, its result in A and in B. A pair is discordant when only one condition
// fixed the task, and the test reads only those pairs: it asks whether they lean to one side more
// than a fair coin would.
//
// The model
//
// Probabilities are modeled on the logit scale, logit(p) = log(p / (1 - p)), where 50% is 0 and
// one unit multiplies the odds by about 2.7. logistic(x) = 1 / (1 + exp(-x)) turns a logit back
// into a probability.
//
// - Each task has a latent difficulty u, normal with mean 0 and standard deviation sigma, on the
//   logit scale. Both conditions and all runs of the task share it: a hard task tends to stay
//   unfixed with and without the server, which is why the test pairs the conditions on the same
//   task.
// - Each task and condition has its own deviation v, normal with mean 0 and standard deviation
//   tau, which the k runs of the task in that condition share: some tasks suit one condition more
//   than the average effect says, and every run repeats that. With tau = 0, the runs of a task are
//   independent once its difficulty is known.
// - A run fixes task i with probability logistic(a + u_i + v_iA) in A and
//   logistic(a + delta + u_i + v_iB) in B, independently of the other runs.
// - The effect is the difference of the mean fix rates per run, B minus A, over tasks, in rate
//   points and not a ratio. The intercept a and the shift delta are solved so that the mean rate
//   is `baseRate` in A and `baseRate + effect` in B. A difference of fix rates is the unit in
//   which the study reports its result, so with the mean rate per run the tables read in the same
//   unit. If the study reports by the majority rule instead, the difference per task is usually
//   larger than the table's effect, so the preregistration has to say which unit it reports. The
//   shift itself acts on the logit scale, so every task's rate stays inside 0 and 1 and the
//   difficulty acts the same way in both conditions; an additive shift would push the rates of
//   easy tasks over 1. A mean rate of 1 stays out of reach, since it would need every task fixed
//   in every run.
// - Strata: up to four groups of tasks, each with its share of the tasks, its own rate in A and its
//   own effect: defects that axe-core detects, keyboard and focus defects, defects that need
//   Angular context, and controls, where the server has nothing to fix and the effect is 0. The
//   test pools every stratum, controls included, unless a stratum is marked as left out of it; the
//   tasks of such a stratum still run, and still count in the number of tasks.
// - The repetition rule says how the k runs of a task enter the test:
//   - `first`: only the first run, one pair per task;
//   - `majority`: a condition fixed the task if it fixed it in more than half of the runs, one pair
//     per task; a tie, possible only with an even k, counts as not fixed, so a task fixed in only
//     half of its runs does not count as fixed;
//   - `each-run`: every run is its own pair, k pairs per task. The test then treats the runs of a
//     task as independent, which they are not when tau > 0, so its false-positive rate grows with
//     tau and with k and can pass the nominal level.
// - The effect applies to a single run. A majority of runs usually separates the two conditions
//   more clearly than one run, so the majority rule usually has more power; near a high fix rate
//   the gain shrinks, and with few tasks can turn into a small loss (see the tables at 70% in A).
//
// The two methods
//
// - Exact, for the rules with one pair per task: an integral over the latent variables gives
//   each stratum's probability that a task is fixed only in A and only in B; a recursion over the
//   tasks gives the distribution of the two counts, and the power is the probability of the
//   counts that the test rejects. The integrals use the trapezoid rule on a fine grid, with an
//   error far below 1e-9 for these smooth integrands.
// - Monte Carlo, for every rule: it simulates whole studies and counts the rejections. One
//   simulated study gives the result of all three rules. `taskSampler` draws the studies, and
//   `power-analyses.ts` reads the same studies for the analyses of each task's runs.
//
// The exact method also serves the sign test of `power-analyses.ts`, which is a one-pair rule
// too: a condition counts as having fixed a task when it fixed more of its runs than the other.
//
// Bump SIMULATION_VERSION whenever a change alters any number that the simulation gives for the
// same parameters and seed: the model, the integrals, the random numbers or the order of draws.

import { randomFrom, xoshiro128StarStar } from './random.ts';
import { mcnemarFromCounts } from './stats.ts';

/** The version of the simulation's numbers, recorded with every result. */
export const SIMULATION_VERSION = 1;

/**
 * The significance level of the study's primary test, also called its nominal level: the p-value
 * under which it rejects, and so the false-positive rate it promises not to pass.
 */
export const ALPHA = 0.05;

/** How the k runs of a task enter the test (see the header of this file). */
export type Rule = 'first' | 'majority' | 'each-run';

/**
 * The rules with one pair per task, which have an exact power: `first` and `majority`, and
 * `sign`, where a condition counts as having fixed the task when it fixed more of its runs than
 * the other condition did: the exact sign test on the per-task differences.
 */
export type OnePairRule = 'first' | 'majority' | 'sign';

/** The kinds of task that a stratum can hold. */
export type StratumName = 'axe' | 'keyboard' | 'angular' | 'control';

/** A group of tasks with its share of the tasks, its fix rate in A and its effect. */
export interface Stratum {
  readonly name: StratumName;
  readonly share: number;
  readonly baseRate: number;
  readonly effect: number;
  /**
   * `false` leaves the stratum's tasks out of the pooled test, as controls checked apart would
   * be. They still run and still count in the number of tasks. Without the field, it is tested.
   */
  readonly tested?: boolean;
}

/** The latent spreads and the strata of the model. */
export interface Model {
  /** sigma: how much tasks differ in difficulty, as a standard deviation on the logit scale. */
  readonly sigma: number;
  /**
   * tau: how much a task suits one condition more than the average effect says, shared by its
   * runs in that condition, as a standard deviation on the logit scale.
   */
  readonly tau: number;
  readonly strata: readonly Stratum[];
}

/** A study: its model, its number of tasks and its runs per task and condition. */
export interface Study {
  readonly model: Model;
  readonly tasks: number;
  readonly runs: number;
}

function requireRate(value: number, what: string): void {
  if (!(value > 0 && value < 1)) {
    throw new RangeError(`${what} must lie strictly between 0 and 1, not ${String(value)}`);
  }
}

function requireCount(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${what} must be a positive integer, not ${String(value)}`);
  }
}

/** Checks a model and throws a `RangeError` on anything that the simulation cannot run. */
export function validateModel(model: Model): void {
  for (const [what, spread] of [
    ['sigma', model.sigma],
    ['tau', model.tau],
  ] as const) {
    if (!(Number.isFinite(spread) && spread >= 0)) {
      throw new RangeError(`${what} must be a finite number from 0 up, not ${String(spread)}`);
    }
  }
  const { strata } = model;
  if (strata.length < 1 || strata.length > 4) {
    throw new RangeError(`a model has 1 to 4 strata, not ${String(strata.length)}`);
  }
  if (new Set(strata.map(({ name }) => name)).size !== strata.length) {
    throw new RangeError('each stratum appears once');
  }
  let shares = 0;
  for (const { name, share, baseRate, effect } of strata) {
    if (!(share > 0 && share <= 1)) throw new RangeError(`the share of ${name} must lie in (0, 1]`);
    requireRate(baseRate, `the fix rate of ${name} in A`);
    requireRate(baseRate + effect, `the fix rate of ${name} in B`);
    if (name === 'control' && effect !== 0) {
      throw new RangeError('the controls have nothing to fix, so their effect is 0');
    }
    shares += share;
  }
  if (Math.abs(shares - 1) > 1e-9)
    throw new RangeError(`the shares add up to ${String(shares)}, not 1`);
  if (strata.every(({ tested }) => tested === false)) {
    throw new RangeError('at least one stratum enters the test');
  }
}

/**
 * The stratum of each task, in order, for `tasks` tasks: each next task goes to the stratum with
 * the largest share / (its tasks so far + 0.5), with a tie going to the stratum listed first. This
 * is the Sainte-Laguë method, which some parliaments use to share seats among parties. It is
 * house-monotone (one more task never takes one away from a stratum), so the first n tasks of the
 * list are the allocation for n tasks, which lets the exact method add one task at a time. With
 * 40%, 30%, 15% and 15%, 20 tasks split 8, 6, 3 and 3.
 */
export function taskStrata(strata: readonly Stratum[], tasks: number): number[] {
  const counts = strata.map(() => 0);
  const order: number[] = [];
  for (let task = 0; task < tasks; task++) {
    let best = 0;
    let bestPriority = -1;
    strata.forEach(({ share }, index) => {
      const priority = share / (counts[index]! + 0.5);
      if (priority > bestPriority) {
        best = index;
        bestPriority = priority;
      }
    });
    counts[best] = counts[best]! + 1;
    order.push(best);
  }
  return order;
}

// The integrals over a standard normal variable use the trapezoid rule on [-8, 8] with a step of
// 0.1; the weights add up to exactly 1 once divided by their sum. Past 8 the density is under
// 1e-14, and the integrands are smooth and bounded, so the rule's error is far below 1e-9.
const NODES = Array.from({ length: 161 }, (_, index) => -8 + index / 10);
const WEIGHTS = ((): number[] => {
  const raw = NODES.map((z) => Math.exp((-z * z) / 2));
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  return raw.map((weight) => weight / total);
})();

function logistic(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** E[g(Z)] for a standard normal Z. */
function expectation(g: (z: number) => number): number {
  let total = 0;
  for (let index = 0; index < NODES.length; index++) total += WEIGHTS[index]! * g(NODES[index]!);
  return total;
}

/**
 * The intercept a for which E[logistic(a + spread * Z)] = rate, with Z standard normal: the mean
 * rate rises with a, so bisection finds it, until the interval cannot shrink any further.
 */
export function intercept(rate: number, spread: number): number {
  requireRate(rate, 'a mean fix rate');
  let low = -50;
  let high = 50;
  for (;;) {
    const middle = (low + high) / 2;
    if (middle === low || middle === high) return middle;
    if (expectation((z) => logistic(middle + spread * z)) < rate) low = middle;
    else high = middle;
  }
}

/** The logit intercepts of a stratum in A and B, from its rates; equal when its effect is 0. */
export function intercepts(
  model: Model,
  stratum: Stratum,
): { readonly a: number; readonly b: number } {
  const spread = Math.hypot(model.sigma, model.tau);
  const a = intercept(stratum.baseRate, spread);
  return { a, b: stratum.effect === 0 ? a : intercept(stratum.baseRate + stratum.effect, spread) };
}

/**
 * The probability that a condition counts as having fixed a task under a one-pair rule, given the
 * probability `p` that one run fixes it: `p` itself for `first`, and the chance of more than half
 * of the `runs` runs for `majority`.
 */
export function decisionProbability(rule: 'first' | 'majority', runs: number, p: number): number {
  if (rule === 'first' || runs === 1) return p;
  let total = 0;
  let choose = 1;
  for (let fixed = 0; fixed <= runs; fixed++) {
    if (2 * fixed > runs) total += choose * p ** fixed * (1 - p) ** (runs - fixed);
    choose = (choose * (runs - fixed)) / (fixed + 1);
  }
  return total;
}

/** The probabilities that a task of one stratum is fixed only in A and only in B. */
export interface Discordance {
  readonly onlyA: number;
  readonly onlyB: number;
}

/**
 * The discordance of a stratum under a one-pair rule. The deviations in A and B are independent
 * given the difficulty u, so each condition's chance is an integral over its own deviation, and
 * the pair's is an integral over u of their product.
 */
export function discordance(
  model: Model,
  stratum: Stratum,
  rule: 'first' | 'majority',
  runs: number,
): Discordance {
  const { a, b } = intercepts(model, stratum);
  let onlyA = 0;
  let onlyB = 0;
  for (let outer = 0; outer < NODES.length; outer++) {
    const u = model.sigma * NODES[outer]!;
    const fixedA = expectation((z) =>
      decisionProbability(rule, runs, logistic(a + u + model.tau * z)),
    );
    const fixedB = expectation((z) =>
      decisionProbability(rule, runs, logistic(b + u + model.tau * z)),
    );
    onlyA += WEIGHTS[outer]! * fixedA * (1 - fixedB);
    onlyB += WEIGHTS[outer]! * (1 - fixedA) * fixedB;
  }
  return { onlyA, onlyB };
}

/**
 * The distribution of the number of runs, out of `runs`, that fix a task at logit `level` plus
 * the difficulty `u`: the binomial distribution of each value of the condition's deviation,
 * averaged over that deviation.
 */
function runsDistribution(level: number, u: number, tau: number, runs: number): Float64Array {
  const distribution = new Float64Array(runs + 1);
  for (let node = 0; node < NODES.length; node++) {
    const p = logistic(level + u + tau * NODES[node]!);
    let choose = 1;
    for (let fixed = 0; fixed <= runs; fixed++) {
      distribution[fixed] =
        distribution[fixed]! + WEIGHTS[node]! * choose * p ** fixed * (1 - p) ** (runs - fixed);
      choose = (choose * (runs - fixed)) / (fixed + 1);
    }
  }
  return distribution;
}

/**
 * The discordance of a stratum for the sign test: the probabilities that A fixes more of the
 * task's runs than B, and that B fixes more than A. The two counts are independent given the
 * difficulty u, so the pair's chance is an integral over u of a sum over the two distributions.
 */
export function signDiscordance(model: Model, stratum: Stratum, runs: number): Discordance {
  const { a, b } = intercepts(model, stratum);
  let onlyA = 0;
  let onlyB = 0;
  for (let outer = 0; outer < NODES.length; outer++) {
    const u = model.sigma * NODES[outer]!;
    const inA = runsDistribution(a, u, model.tau, runs);
    const inB = runsDistribution(b, u, model.tau, runs);
    let aAbove = 0;
    let bAbove = 0;
    for (let x = 0; x <= runs; x++) {
      for (let y = 0; y < x; y++) {
        aAbove += inA[x]! * inB[y]!;
        bAbove += inB[x]! * inA[y]!;
      }
    }
    onlyA += WEIGHTS[outer]! * aAbove;
    onlyB += WEIGHTS[outer]! * bAbove;
  }
  return { onlyA, onlyB };
}

const limitsByAlpha = new Map<number, number[]>();

/**
 * For each number d of discordant pairs up to `maxDiscordant`, the largest count m on the smaller
 * side for which the exact McNemar test rejects (p < alpha), or -1 when no split of d pairs
 * rejects. The test rejects counts b and c exactly when min(b, c) <= limit[b + c]. The p-value at a
 * fixed m falls as d grows, so each limit starts from the one before. Limits are kept per alpha.
 */
export function rejectionLimits(maxDiscordant: number, alpha = ALPHA): readonly number[] {
  const limits = limitsByAlpha.get(alpha) ?? [];
  for (let discordant = limits.length; discordant <= maxDiscordant; discordant++) {
    let limit = discordant === 0 ? -1 : limits[discordant - 1]!;
    while (
      2 * (limit + 1) <= discordant &&
      mcnemarFromCounts(limit + 1, discordant - limit - 1).pValue < alpha
    ) {
      limit++;
    }
    limits.push(limit);
  }
  limitsByAlpha.set(alpha, limits);
  return limits;
}

/** Whether the exact McNemar test rejects with `onlyA` and `onlyB` discordant pairs. */
export function rejects(limits: readonly number[], onlyA: number, onlyB: number): boolean {
  return Math.min(onlyA, onlyB) <= limits[onlyA + onlyB]!;
}

/**
 * The exact power of a one-pair rule for every number of tasks from 0 to `maxTasks`, with the
 * tasks allocated to the strata by `taskStrata`: entry n is the probability that the test rejects
 * with n tasks.
 */
export function exactPowerCurve(
  model: Model,
  rule: OnePairRule,
  runs: number,
  maxTasks: number,
  alpha = ALPHA,
): number[] {
  validateModel(model);
  requireCount(runs, 'runs');
  requireCount(maxTasks, 'the number of tasks');
  // A task left out of the test adds no pair, so its step of the recursion changes nothing.
  const probabilities = model.strata.map((stratum) => {
    if (stratum.tested === false) return { onlyA: 0, onlyB: 0 };
    return rule === 'sign'
      ? signDiscordance(model, stratum, runs)
      : discordance(model, stratum, rule, runs);
  });
  return powerCurveFromDiscordance(model.strata, probabilities, maxTasks, alpha);
}

/**
 * The exact power for every number of tasks up to `maxTasks`, given each stratum's discordance:
 * it adds one task at a time to the joint distribution of the two counts of discordant pairs,
 * kept in a square array indexed by (onlyA, onlyB), and sums the counts that the test rejects.
 */
function powerCurveFromDiscordance(
  strata: readonly Stratum[],
  probabilities: readonly Discordance[],
  maxTasks: number,
  alpha: number,
): number[] {
  const limits = rejectionLimits(maxTasks, alpha);
  const size = maxTasks + 1;
  const counts = new Float64Array(size * size);
  counts[0] = 1;
  const curve = [0];
  for (const [index, stratum] of taskStrata(strata, maxTasks).entries()) {
    const { onlyA, onlyB } = probabilities[stratum]!;
    const same = 1 - onlyA - onlyB;
    const tasks = index + 1;
    // In place, from the largest counts down, so that each cell still reads its old neighbors.
    for (let a = tasks; a >= 0; a--) {
      for (let b = tasks - a; b >= 0; b--) {
        const cell = a * size + b;
        let value = counts[cell]! * same;
        if (a > 0) value += counts[cell - size]! * onlyA;
        if (b > 0) value += counts[cell - 1]! * onlyB;
        counts[cell] = value;
      }
    }
    let power = 0;
    for (let a = 0; a <= tasks; a++) {
      for (let b = 0; b <= tasks - a; b++) {
        if (rejects(limits, a, b)) power += counts[a * size + b]!;
      }
    }
    curve.push(power);
  }
  return curve;
}

/** The exact power of a one-pair rule for one study. */
export function exactPower(study: Study, rule: OnePairRule, alpha = ALPHA): number {
  return exactPowerCurve(study.model, rule, study.runs, study.tasks, alpha)[study.tasks]!;
}

/**
 * One rule's Monte Carlo estimate: the share of simulated studies that rejected, with its standard
 * error, sqrt(p(1 - p) / studies), the typical distance between the estimate and the value that
 * infinitely many simulated studies would give.
 */
export interface Estimate {
  readonly rejections: number;
  readonly power: number;
  /** sqrt(power * (1 - power) / studies): 0 when no study, or every study, rejects. */
  readonly standardError: number;
}

/** A Monte Carlo result, with everything needed to reproduce it. */
export interface MonteCarloResult {
  readonly version: number;
  readonly seed: string;
  readonly studies: number;
  readonly alpha: number;
  readonly study: Study;
  readonly power: Readonly<Record<Rule, Estimate>>;
  /** The share of all runs that fixed their task, in each condition. */
  readonly fixRate: { readonly a: number; readonly b: number };
}

export function estimate(rejections: number, studies: number): Estimate {
  const power = rejections / studies;
  return { rejections, power, standardError: Math.sqrt((power * (1 - power)) / studies) };
}

/**
 * The outcome of each task in one simulated study. The arrays are overwritten by each new study,
 * so that simulating thousands of studies allocates nothing.
 */
export interface TaskOutcomes {
  /** Whether each task enters the test. */
  readonly tested: readonly boolean[];
  /** The runs that fixed each task, in A and in B. */
  readonly runsA: Int32Array;
  readonly runsB: Int32Array;
  /** The runs that fixed each task in A and not in B, and in B and not in A. */
  readonly onlyA: Int32Array;
  readonly onlyB: Int32Array;
  /** Whether the first run fixed each task only in A (1), only in B (2), or neither way (0). */
  readonly first: Int8Array;
}

/**
 * Simulates the tasks of one study after another with the random numbers of `seed`: each call of
 * `next` fills `outcomes` with a new study. The draws come in a fixed order, which
 * SIMULATION_VERSION covers: per task, its difficulty, its deviation in A and its deviation in B,
 * then for each run one uniform draw for A and one for B. A task left out of the test still draws
 * its numbers, so that leaving one out changes no other task's draws.
 */
export function taskSampler(
  study: Study,
  seed: bigint,
): { readonly outcomes: TaskOutcomes; readonly next: () => void } {
  const { model, tasks, runs } = study;
  validateModel(model);
  requireCount(tasks, 'the number of tasks');
  requireCount(runs, 'runs');
  const { uniform, normal } = randomFrom(xoshiro128StarStar(seed));
  const levels = model.strata.map((stratum) => intercepts(model, stratum));
  const order = taskStrata(model.strata, tasks).map((stratum) => levels[stratum]!);
  const outcomes = {
    tested: taskStrata(model.strata, tasks).map(
      (stratum) => model.strata[stratum]!.tested !== false,
    ),
    runsA: new Int32Array(tasks),
    runsB: new Int32Array(tasks),
    onlyA: new Int32Array(tasks),
    onlyB: new Int32Array(tasks),
    first: new Int8Array(tasks),
  };
  const next = (): void => {
    for (let task = 0; task < tasks; task++) {
      const { a, b } = order[task]!;
      const u = model.sigma * normal();
      const pA = logistic(a + u + model.tau * normal());
      const pB = logistic(b + u + model.tau * normal());
      let runsA = 0;
      let runsB = 0;
      let onlyA = 0;
      let onlyB = 0;
      let first = 0;
      for (let run = 0; run < runs; run++) {
        const inA = uniform() < pA;
        const inB = uniform() < pB;
        if (inA) runsA++;
        if (inB) runsB++;
        if (inA && !inB) {
          onlyA++;
          if (run === 0) first = 1;
        } else if (inB && !inA) {
          onlyB++;
          if (run === 0) first = 2;
        }
      }
      outcomes.runsA[task] = runsA;
      outcomes.runsB[task] = runsB;
      outcomes.onlyA[task] = onlyA;
      outcomes.onlyB[task] = onlyB;
      outcomes.first[task] = first;
    }
  };
  return { outcomes, next };
}

/** Simulates `studies` studies with the random numbers of `seed` and estimates each rule's power. */
export function simulate(
  study: Study,
  studies: number,
  seed: bigint,
  alpha = ALPHA,
): MonteCarloResult {
  const { tasks, runs } = study;
  requireCount(studies, 'the number of studies');
  const { outcomes, next } = taskSampler(study, seed);
  const limits = rejectionLimits(tasks * runs, alpha);
  const rejections = { first: 0, majority: 0, 'each-run': 0 };
  let fixedA = 0;
  let fixedB = 0;
  for (let index = 0; index < studies; index++) {
    next();
    // The discordant pairs of each rule: fixed only in A, and fixed only in B.
    let firstA = 0;
    let firstB = 0;
    let majorityA = 0;
    let majorityB = 0;
    let eachRunA = 0;
    let eachRunB = 0;
    for (let task = 0; task < tasks; task++) {
      const runsA = outcomes.runsA[task]!;
      const runsB = outcomes.runsB[task]!;
      fixedA += runsA;
      fixedB += runsB;
      if (!outcomes.tested[task]) continue;
      const first = outcomes.first[task]!;
      if (first === 1) firstA++;
      else if (first === 2) firstB++;
      eachRunA += outcomes.onlyA[task]!;
      eachRunB += outcomes.onlyB[task]!;
      const byMajorityA = 2 * runsA > runs;
      const byMajorityB = 2 * runsB > runs;
      if (byMajorityA && !byMajorityB) majorityA++;
      else if (byMajorityB && !byMajorityA) majorityB++;
    }
    if (rejects(limits, firstA, firstB)) rejections.first++;
    if (rejects(limits, majorityA, majorityB)) rejections.majority++;
    if (rejects(limits, eachRunA, eachRunB)) rejections['each-run']++;
  }
  const allRuns = studies * tasks * runs;
  return {
    version: SIMULATION_VERSION,
    seed: seed.toString(),
    studies,
    alpha,
    study,
    power: {
      first: estimate(rejections.first, studies),
      majority: estimate(rejections.majority, studies),
      'each-run': estimate(rejections['each-run'], studies),
    },
    fixRate: { a: fixedA / allRuns, b: fixedB / allRuns },
  };
}
