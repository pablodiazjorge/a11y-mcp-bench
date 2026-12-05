// The power tables for planning study 1: the grid of the round, four stratified scenarios, two
// sensitivity checks and the tables at the level of two comparisons against A. They go to
// `bench/power/tables.json` and, readable, to `bench/power/tables.md`.
// `npm run power --workspace bench` writes them, and `npm run gen` runs that. A full run takes
// tens of seconds, too slow for the test suite, so `test/power-tables.test.ts` recomputes a sample
// of rows and fails when the files drift from the code.

import {
  ALPHA,
  SIMULATION_VERSION,
  exactPowerCurve,
  simulate,
  taskStrata,
  type Estimate,
  type Model,
  type Rule,
  type Stratum,
} from './power.ts';
import { fnv1a64 } from './random.ts';

/** A stratified scenario: what it assumes, in words, and its strata. */
export interface Scenario {
  readonly name: string;
  readonly assumption: string;
  readonly strata: readonly Stratum[];
}

/** Everything that decides the tables. */
export interface PowerConfig {
  /** The seed from which each cell's own seed is derived. */
  readonly seed: bigint;
  /** Simulated studies per cell of the Monte Carlo method. */
  readonly studies: number;
  readonly alpha: number;
  /** The power that the smallest number of tasks must reach. */
  readonly target: number;
  /** The largest number of tasks that the search for the smallest one tries. */
  readonly maxTasks: number;
  readonly sigma: number;
  readonly tau: number;
  readonly tasks: readonly number[];
  readonly runs: readonly number[];
  readonly baseRates: readonly number[];
  readonly effects: readonly number[];
  readonly scenarios: readonly Scenario[];
  /** The false-positive rates at effect 0 for several values of tau. */
  readonly falsePositives: {
    readonly tasks: number;
    readonly baseRate: number;
    readonly runs: readonly number[];
    readonly taus: readonly number[];
  };
  /** The smallest number of tasks, with one run, for several values of sigma. */
  readonly difficulty: { readonly baseRate: number; readonly sigmas: readonly number[] };
  /**
   * The tables at the level of one of two comparisons against A under Holm's method: the smallest
   * number of tasks for every rate in A, and the power at `baseRate` with the given runs.
   */
  readonly twoComparisons: {
    readonly alpha: number;
    readonly baseRate: number;
    readonly runs: readonly number[];
  };
}

/** The shares of the four kinds of task in the stratified scenarios. */
const SHARES = { axe: 0.4, keyboard: 0.3, angular: 0.15, control: 0.15 };
/** The fix rate in A of each kind of task. */
const BASE_RATES = { axe: 0.6, keyboard: 0.4, angular: 0.3, control: 0.5 };

/** The four strata with these effects; `controlsTested: false` leaves the controls out of the test. */
function strata(
  effects: Readonly<Record<'axe' | 'keyboard' | 'angular', number>>,
  controlsTested = true,
): Stratum[] {
  return (['axe', 'keyboard', 'angular', 'control'] as const).map((name) => {
    const stratum = {
      name,
      share: SHARES[name],
      baseRate: BASE_RATES[name],
      effect: name === 'control' ? 0 : effects[name],
    };
    return name === 'control' && !controlsTested ? { ...stratum, tested: false } : stratum;
  });
}

/**
 * The configuration of the tables in `bench/power/`. sigma and tau are assumptions until a pilot
 * measures them. sigma, how much tasks differ in difficulty: at 1.5, a task one standard deviation
 * easier has about 4.5 times the odds of being fixed. tau, how much a task suits one condition more
 * than the average effect says: 0.5 is a third of sigma.
 */
export const POWER_CONFIG: PowerConfig = {
  seed: 1n,
  studies: 10_000,
  alpha: ALPHA,
  target: 0.8,
  maxTasks: 500,
  sigma: 1.5,
  tau: 0.5,
  tasks: [20, 24, 30, 40, 50],
  runs: [1, 3, 5],
  baseRates: [0.3, 0.5, 0.7],
  effects: [0, 0.1, 0.15, 0.2, 0.3],
  scenarios: [
    {
      name: 'Mixed effect',
      assumption:
        'The effect differs by kind of task: largest on keyboard and focus defects, smallest where the fix needs Angular context, none on the controls.',
      strata: strata({ axe: 0.15, keyboard: 0.25, angular: 0.1 }),
    },
    {
      name: 'Mixed effect, controls apart',
      assumption:
        'The strata of the mixed effect, with the controls left out of the pooled test and checked apart. The number of tasks still counts them.',
      strata: strata({ axe: 0.15, keyboard: 0.25, angular: 0.1 }, false),
    },
    {
      name: 'Half the mixed effect',
      assumption: 'The strata of the mixed effect, with every effect halved.',
      strata: strata({ axe: 0.075, keyboard: 0.125, angular: 0.05 }),
    },
    {
      name: 'Keyboard only',
      assumption:
        'The server helps only with keyboard and focus defects, which axe-core cannot see.',
      strata: strata({ axe: 0, keyboard: 0.3, angular: 0 }),
    },
  ],
  falsePositives: { tasks: 30, baseRate: 0.5, runs: [3, 5], taus: [0, 0.5, 1] },
  difficulty: { baseRate: 0.5, sigmas: [0.5, 1.5, 2.5] },
  twoComparisons: { alpha: 0.025, baseRate: 0.5, runs: [1, 5] },
};

/** The rules with one pair per task, which have an exact power. */
type OnePairRule = Exclude<Rule, 'each-run'>;

/** A Monte Carlo cell as the tables keep it. */
export interface MonteCarloCell {
  readonly seed: string;
  readonly power: Readonly<Record<Rule, Estimate>>;
  readonly fixRate: { readonly a: number; readonly b: number };
}

/** One cell of the grid or of a scenario: exact power for the one-pair rules, Monte Carlo for all. */
export interface PowerRow {
  readonly tasks: number;
  readonly runs: number;
  readonly exact: Readonly<Record<OnePairRule, number>>;
  readonly monteCarlo: MonteCarloCell;
}

export interface GridRow extends PowerRow {
  readonly baseRate: number;
  readonly effect: number;
}

export interface SmallestRow {
  readonly rule: OnePairRule;
  readonly runs: number;
  readonly reaches: number | null;
  readonly stays: number | null;
}

export interface GridSmallestRow extends SmallestRow {
  readonly baseRate: number;
  readonly effect: number;
}

/** A cell of a scenario, with the number of tasks in each stratum, in the order of its strata. */
export interface ScenarioRow extends PowerRow {
  readonly allocation: readonly number[];
}

export interface ScenarioTable {
  readonly name: string;
  readonly assumption: string;
  readonly strata: readonly Stratum[];
  readonly pooledBaseRate: number;
  readonly pooledEffect: number;
  readonly rows: readonly ScenarioRow[];
  readonly smallest: readonly SmallestRow[];
}

export interface FalsePositiveRow extends PowerRow {
  readonly tau: number;
}

/** The smallest numbers of tasks at the level of two comparisons, and the power at each size. */
export interface TwoComparisonsRow extends GridSmallestRow {
  readonly power: readonly { readonly tasks: number; readonly power: number }[];
}

export interface DifficultyRow {
  readonly sigma: number;
  readonly effect: number;
  readonly reaches: number | null;
  readonly stays: number | null;
}

/** The content of `bench/power/tables.json`. */
export interface PowerTables {
  readonly version: number;
  readonly config: Omit<PowerConfig, 'seed'> & { readonly seed: string };
  /** The cells of the grid that the model cannot hold: a mean rate of 1 or more in B. */
  readonly unreachable: readonly { readonly baseRate: number; readonly effect: number }[];
  readonly grid: readonly GridRow[];
  readonly smallest: readonly GridSmallestRow[];
  readonly scenarios: readonly ScenarioTable[];
  readonly falsePositives: readonly FalsePositiveRow[];
  readonly difficulty: readonly DifficultyRow[];
  readonly twoComparisons: readonly TwoComparisonsRow[];
}

/**
 * The smallest number of tasks at which a power curve reaches `target` (`reaches`), and the
 * smallest from which it stays at or above `target` up to the end of the curve (`stays`); `null`
 * when there is none. They differ because the exact test's power is not monotone in the number of
 * tasks: the discreteness of the counts makes it go up and down by a few points.
 */
export function smallestTasks(
  curve: readonly number[],
  target: number,
): { readonly reaches: number | null; readonly stays: number | null } {
  const reaches = curve.findIndex((power) => power >= target);
  let stays: number | null = null;
  for (let tasks = curve.length - 1; tasks >= 1 && curve[tasks]! >= target; tasks--) stays = tasks;
  return { reaches: reaches === -1 ? null : reaches, stays };
}

/**
 * Rounds a probability to 8 decimals for the file. The last bits of floating point, which could
 * differ between systems, never show at that precision, and it is far finer than the one decimal
 * of a percentage that `tables.md` shows, so the Markdown rounds each value only once.
 */
export function round8(value: number): number {
  return Math.round(value * 100_000_000) / 100_000_000;
}

/** A model with one stratum, the shape of every cell of the grid. */
export function singleStratum(baseRate: number, effect: number, sigma: number, tau: number): Model {
  return { sigma, tau, strata: [{ name: 'axe', share: 1, baseRate, effect }] };
}

/** The seed of one cell: the hash of the base seed and of everything that defines the cell. */
export function cellSeed(seed: bigint, model: Model, tasks: number, runs: number): bigint {
  return fnv1a64(JSON.stringify({ seed: seed.toString(), model, tasks, runs }));
}

/** The one-pair rules and their runs: `first` once, since it never depends on k, then majority. */
function onePairRules(runs: readonly number[]): { rule: OnePairRule; runs: number }[] {
  return [
    { rule: 'first', runs: 1 },
    ...runs.filter((k) => k > 1).map((k) => ({ rule: 'majority' as const, runs: k })),
  ];
}

/** The exact and Monte Carlo power of one model at one number of tasks and runs. */
export function powerRow(config: PowerConfig, model: Model, tasks: number, runs: number): PowerRow {
  const exact = (rule: OnePairRule): number =>
    round8(exactPowerCurve(model, rule, runs, tasks, config.alpha)[tasks]!);
  const seed = cellSeed(config.seed, model, tasks, runs);
  const result = simulate({ model, tasks, runs }, config.studies, seed, config.alpha);
  const rounded = (estimate: Estimate): Estimate => ({
    rejections: estimate.rejections,
    power: round8(estimate.power),
    standardError: round8(estimate.standardError),
  });
  return {
    tasks,
    runs,
    exact: { first: exact('first'), majority: exact('majority') },
    monteCarlo: {
      seed: result.seed,
      power: {
        first: rounded(result.power.first),
        majority: rounded(result.power.majority),
        'each-run': rounded(result.power['each-run']),
      },
      fixRate: { a: round8(result.fixRate.a), b: round8(result.fixRate.b) },
    },
  };
}

function smallestRows(config: PowerConfig, model: Model): SmallestRow[] {
  return onePairRules(config.runs).map(({ rule, runs }) => ({
    rule,
    runs,
    ...smallestTasks(
      exactPowerCurve(model, rule, runs, config.maxTasks, config.alpha),
      config.target,
    ),
  }));
}

/** Whether the model can hold a mean rate in B of `baseRate + effect`. */
function reachable(baseRate: number, effect: number): boolean {
  return baseRate + effect < 1;
}

/** One cell of the grid. */
export function gridRow(
  config: PowerConfig,
  baseRate: number,
  effect: number,
  tasks: number,
  runs: number,
): GridRow {
  const model = singleStratum(baseRate, effect, config.sigma, config.tau);
  return { baseRate, effect, ...powerRow(config, model, tasks, runs) };
}

/** The smallest numbers of tasks for one rate in A and one effect above 0. */
export function gridSmallest(
  config: PowerConfig,
  baseRate: number,
  effect: number,
): GridSmallestRow[] {
  const model = singleStratum(baseRate, effect, config.sigma, config.tau);
  return smallestRows(config, model).map((row) => ({ baseRate, effect, ...row }));
}

function scenarioModel(config: PowerConfig, scenario: Scenario): Model {
  return { sigma: config.sigma, tau: config.tau, strata: scenario.strata };
}

/** One cell of a scenario, with the number of tasks in each stratum. */
export function scenarioRow(
  config: PowerConfig,
  scenario: Scenario,
  tasks: number,
  runs: number,
): ScenarioRow {
  const allocation = scenario.strata.map(() => 0);
  for (const stratum of taskStrata(scenario.strata, tasks)) {
    allocation[stratum] = allocation[stratum]! + 1;
  }
  return { allocation, ...powerRow(config, scenarioModel(config, scenario), tasks, runs) };
}

/** A scenario's power at every number of tasks and runs, and its smallest numbers of tasks. */
export function scenarioTable(config: PowerConfig, scenario: Scenario): ScenarioTable {
  // Pooled over the strata in the test, weighted by their shares.
  const tested = scenario.strata.filter((stratum) => stratum.tested !== false);
  const share = tested.reduce((sum, stratum) => sum + stratum.share, 0);
  const pooled = (value: (stratum: Stratum) => number): number =>
    round8(tested.reduce((sum, stratum) => sum + stratum.share * value(stratum), 0) / share);
  return {
    ...scenario,
    pooledBaseRate: pooled(({ baseRate }) => baseRate),
    pooledEffect: pooled(({ effect }) => effect),
    rows: config.tasks.flatMap((tasks) =>
      config.runs.map((runs) => scenarioRow(config, scenario, tasks, runs)),
    ),
    smallest: smallestRows(config, scenarioModel(config, scenario)),
  };
}

/** The false-positive rates at effect 0 for one value of tau and one number of runs. */
export function falsePositiveRow(config: PowerConfig, tau: number, runs: number): FalsePositiveRow {
  const { tasks, baseRate } = config.falsePositives;
  const model = singleStratum(baseRate, 0, config.sigma, tau);
  return { tau, ...powerRow(config, model, tasks, runs) };
}

/** The smallest number of tasks with one run for one value of sigma and one effect. */
export function difficultyRow(config: PowerConfig, sigma: number, effect: number): DifficultyRow {
  const model = singleStratum(config.difficulty.baseRate, effect, sigma, config.tau);
  const curve = exactPowerCurve(model, 'first', 1, config.maxTasks, config.alpha);
  return { sigma, effect, ...smallestTasks(curve, config.target) };
}

/**
 * The smallest numbers of tasks at the level of two comparisons, for one rate in A and one effect
 * above 0, with the power at each number of tasks of the grid.
 */
export function twoComparisonsRows(
  config: PowerConfig,
  baseRate: number,
  effect: number,
): TwoComparisonsRow[] {
  const model = singleStratum(baseRate, effect, config.sigma, config.tau);
  return onePairRules(config.runs).map(({ rule, runs }) => {
    const curve = exactPowerCurve(model, rule, runs, config.maxTasks, config.twoComparisons.alpha);
    return {
      baseRate,
      effect,
      rule,
      runs,
      ...smallestTasks(curve, config.target),
      power: config.tasks.map((tasks) => ({ tasks, power: round8(curve[tasks]!) })),
    };
  });
}

/** Computes every table of `config`. */
export function buildTables(config: PowerConfig): PowerTables {
  const cells = config.baseRates.flatMap((baseRate) =>
    config.effects.map((effect) => ({ baseRate, effect })),
  );
  const held = cells.filter(({ baseRate, effect }) => reachable(baseRate, effect));
  return {
    version: SIMULATION_VERSION,
    config: { ...config, seed: config.seed.toString() },
    unreachable: cells.filter(({ baseRate, effect }) => !reachable(baseRate, effect)),
    grid: held.flatMap(({ baseRate, effect }) =>
      config.tasks.flatMap((tasks) =>
        config.runs.map((runs) => gridRow(config, baseRate, effect, tasks, runs)),
      ),
    ),
    smallest: held
      .filter(({ effect }) => effect > 0)
      .flatMap(({ baseRate, effect }) => gridSmallest(config, baseRate, effect)),
    scenarios: config.scenarios.map((scenario) => scenarioTable(config, scenario)),
    falsePositives: config.falsePositives.taus.flatMap((tau) =>
      config.falsePositives.runs.map((runs) => falsePositiveRow(config, tau, runs)),
    ),
    difficulty: config.difficulty.sigmas.flatMap((sigma) =>
      config.effects
        .filter((effect) => effect > 0 && reachable(config.difficulty.baseRate, effect))
        .map((effect) => difficultyRow(config, sigma, effect)),
    ),
    twoComparisons: held
      .filter(({ effect }) => effect > 0)
      .flatMap(({ baseRate, effect }) => twoComparisonsRows(config, baseRate, effect)),
  };
}
