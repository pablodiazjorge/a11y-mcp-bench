// The tables of the analyses that read each task's runs (see `power-analyses.ts`): their
// false-positive rates at effect 0 for several values of tau, their power at several effects, and
// the primary test on the planned split of the tasks. They go to `bench/power/analyses.json` and,
// readable, to `bench/power/analyses.md`, written by the same script as the power tables. A full
// run takes tens of seconds, so `test/analyses-tables.test.ts` recomputes a sample of rows.

import {
  ALPHA,
  SIMULATION_VERSION,
  exactPowerCurve,
  taskStrata,
  type Estimate,
  type Model,
  type Stratum,
} from './power.ts';
import { simulateAnalyses, type Analysis } from './power-analyses.ts';
import { cellSeed, round8, singleStratum } from './power-tables.ts';

/** The planned split of the tasks among the strata, for the primary test. */
export interface PlannedSplit {
  readonly strata: readonly Stratum[];
  readonly tasks: readonly number[];
  readonly runs: readonly number[];
}

/** Everything that decides the tables of the analyses. */
export interface AnalysesConfig {
  /** The seed from which each cell's own seed is derived, as in the power tables. */
  readonly seed: bigint;
  /** Simulated studies per cell. */
  readonly studies: number;
  readonly alpha: number;
  readonly sigma: number;
  /** tau for the cells with an effect. */
  readonly tau: number;
  readonly tasks: readonly number[];
  readonly runs: readonly number[];
  readonly baseRates: readonly number[];
  /** The effects above 0; effect 0 is in every table of false positives. */
  readonly effects: readonly number[];
  /** The values of tau at effect 0. */
  readonly taus: readonly number[];
  readonly planned: PlannedSplit;
}

/**
 * The configuration of the tables in `bench/power/analyses.*`. The planned split, the one planned
 * so far (the preregistration fixes the final one), gives 19, 17, 7 and 5 of 48 tasks to the four
 * strata, with the controls checked apart, and the mixed effect of the power tables.
 */
export const ANALYSES_CONFIG: AnalysesConfig = {
  seed: 1n,
  studies: 10_000,
  alpha: ALPHA,
  sigma: 1.5,
  tau: 0.5,
  tasks: [20, 30, 40, 48, 60],
  runs: [3, 5],
  baseRates: [0.5, 0.3, 0.7],
  effects: [0.1, 0.15, 0.2],
  taus: [0, 0.5, 1],
  planned: {
    strata: [
      { name: 'axe', share: 0.4, baseRate: 0.6, effect: 0.15 },
      { name: 'keyboard', share: 0.35, baseRate: 0.4, effect: 0.25 },
      { name: 'angular', share: 0.15, baseRate: 0.3, effect: 0.1 },
      { name: 'control', share: 0.1, baseRate: 0.5, effect: 0, tested: false },
    ],
    tasks: [48, 60],
    runs: [3, 5],
  },
};

/** One cell: exact power of the majority and of the sign test, and every analysis by Monte Carlo. */
export interface AnalysesCell {
  readonly tasks: number;
  readonly runs: number;
  readonly exact: { readonly majority: number; readonly sign: number };
  readonly monteCarlo: {
    readonly seed: string;
    readonly power: Readonly<Record<Analysis, Estimate>>;
    readonly fixRate: { readonly a: number; readonly b: number };
  };
}

export interface AnalysesRow extends AnalysesCell {
  readonly baseRate: number;
  readonly effect: number;
  readonly tau: number;
}

export interface PlannedRow extends AnalysesCell {
  /** The tasks of each stratum, in the order of the strata. */
  readonly allocation: readonly number[];
}

/** The content of `bench/power/analyses.json`. */
export interface AnalysesTables {
  readonly version: number;
  readonly config: Omit<AnalysesConfig, 'seed'> & { readonly seed: string };
  readonly rows: readonly AnalysesRow[];
  readonly planned: readonly PlannedRow[];
}

/** The exact power of the two one-pair analyses and the Monte Carlo of all, for one cell. */
export function analysesCell(
  config: AnalysesConfig,
  model: Model,
  tasks: number,
  runs: number,
): AnalysesCell {
  const exact = (rule: 'majority' | 'sign'): number =>
    round8(exactPowerCurve(model, rule, runs, tasks, config.alpha)[tasks]!);
  const seed = cellSeed(config.seed, model, tasks, runs);
  const result = simulateAnalyses({ model, tasks, runs }, config.studies, seed, config.alpha);
  const power = Object.fromEntries(
    Object.entries(result.power).map(([analysis, { rejections, power, standardError }]) => [
      analysis,
      { rejections, power: round8(power), standardError: round8(standardError) },
    ]),
  ) as Record<Analysis, Estimate>;
  return {
    tasks,
    runs,
    exact: { majority: exact('majority'), sign: exact('sign') },
    monteCarlo: {
      seed: result.seed,
      power,
      fixRate: { a: round8(result.fixRate.a), b: round8(result.fixRate.b) },
    },
  };
}

/** One cell with a single stratum. */
export function analysesRow(
  config: AnalysesConfig,
  baseRate: number,
  effect: number,
  tau: number,
  tasks: number,
  runs: number,
): AnalysesRow {
  const model = singleStratum(baseRate, effect, config.sigma, tau);
  return { baseRate, effect, tau, ...analysesCell(config, model, tasks, runs) };
}

/** One cell of the planned split. */
export function plannedRow(config: AnalysesConfig, tasks: number, runs: number): PlannedRow {
  const { strata } = config.planned;
  const allocation = strata.map(() => 0);
  for (const stratum of taskStrata(strata, tasks)) allocation[stratum] = allocation[stratum]! + 1;
  const model: Model = { sigma: config.sigma, tau: config.tau, strata };
  return { allocation, ...analysesCell(config, model, tasks, runs) };
}

/** Computes every table of `config`: effect 0 at each tau, then each effect at the default tau. */
export function buildAnalysesTables(config: AnalysesConfig): AnalysesTables {
  const settings = [
    ...config.taus.map((tau) => ({ effect: 0, tau })),
    ...config.effects.map((effect) => ({ effect, tau: config.tau })),
  ];
  return {
    version: SIMULATION_VERSION,
    config: { ...config, seed: config.seed.toString() },
    rows: config.baseRates.flatMap((baseRate) =>
      settings.flatMap(({ effect, tau }) =>
        config.tasks.flatMap((tasks) =>
          config.runs.map((runs) => analysesRow(config, baseRate, effect, tau, tasks, runs)),
        ),
      ),
    ),
    planned: config.planned.tasks.flatMap((tasks) =>
      config.planned.runs.map((runs) => plannedRow(config, tasks, runs)),
    ),
  };
}
