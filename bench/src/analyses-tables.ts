// The tables of the analyses that read each task's runs (see `power-analyses.ts`): their
// false-positive rates at effect 0 for several values of tau, their power at several effects, and
// every analysis on the planned split of the tasks. ADR 0017 cites the rest: the planned split at
// the level of Holm's method, the Wilcoxon test over the grid of sigma and tau, and the coverage of
// the t interval of the mean difference. They go to `bench/power/analyses.json` and, readable, to
// `bench/power/analyses.md`, written by the same script as the power tables. A full run takes tens
// of seconds, so `test/analyses-tables.test.ts` recomputes a sample of rows.

import {
  ALPHA,
  SIMULATION_VERSION,
  exactPowerCurve,
  taskStrata,
  type Estimate,
  type Model,
  type Stratum,
} from './power.ts';
import { simulateAnalyses, simulateCoverage, type Analysis } from './power-analyses.ts';
import { cellSeed, round8, singleStratum } from './power-tables.ts';

/** The planned split of the tasks among the strata, for the primary test. */
export interface PlannedSplit {
  readonly strata: readonly Stratum[];
  readonly tasks: readonly number[];
  readonly runs: readonly number[];
}

/**
 * The grid of sigma and tau over which ADR 0017 (decision 5) declares the power of its primary
 * test, the Wilcoxon test, on the planned split with the same effect in every tested stratum.
 */
export interface GridConfig {
  readonly sigmas: readonly number[];
  readonly taus: readonly number[];
  readonly effects: readonly number[];
  readonly tasks: number;
  readonly runs: number;
}

/** One study whose t interval of the mean difference the tables check. */
export interface CoverageCase {
  readonly label: string;
  readonly model: Model;
  readonly tasks: number;
  readonly runs: number;
}

/** The coverage of the t interval (ADR 0017, decision 7): its cases, studies and confidence. */
export interface CoverageConfig {
  readonly studies: number;
  readonly confidence: number;
  readonly cases: readonly CoverageCase[];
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
  /**
   * The level at which Holm's method tests the smaller of two p-values, the least that each of
   * ADR 0017's two primary comparisons, B and C against A, is sure of.
   */
  readonly holmAlpha: number;
  readonly grid: GridConfig;
  readonly coverage: CoverageConfig;
}

/** The planned split's strata, with the mixed effect of the power tables. */
const PLANNED_STRATA: readonly Stratum[] = [
  { name: 'axe', share: 0.4, baseRate: 0.6, effect: 0.15 },
  { name: 'keyboard', share: 0.35, baseRate: 0.4, effect: 0.25 },
  { name: 'angular', share: 0.15, baseRate: 0.3, effect: 0.1 },
  { name: 'control', share: 0.1, baseRate: 0.5, effect: 0, tested: false },
];

/**
 * The model of the planned split at `sigma` and `tau`, with its mixed effect or with `effect` in
 * every tested stratum; the controls keep no effect. The keys keep the order of the strata above,
 * since a cell's seed hashes the model as JSON.
 */
export function plannedModel(sigma: number, tau: number, effect?: number): Model {
  return {
    sigma,
    tau,
    strata: PLANNED_STRATA.map((stratum) =>
      effect === undefined || stratum.tested === false ? stratum : { ...stratum, effect },
    ),
  };
}

/**
 * The configuration of the tables in `bench/power/analyses.*`. The planned split, the one planned
 * so far (the preregistration fixes the final one), gives 19, 17, 7 and 5 of 48 tasks to the four
 * strata, with the controls checked apart, and the mixed effect of the power tables. The grid and
 * the coverage are the figures that ADR 0017 cites, computed as the author first computed them
 * for it: the same models and seeds, and 4,000 studies for a coverage.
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
  planned: { strata: PLANNED_STRATA, tasks: [48, 60], runs: [3, 5] },
  holmAlpha: 0.025,
  grid: { sigmas: [0.5, 1.5, 2.5], taus: [0, 0.5, 1], effects: [0.15, 0.2], tasks: 48, runs: 5 },
  coverage: {
    studies: 4_000,
    confidence: 0.95,
    cases: [
      { label: 'Planned split, no effect', model: plannedModel(1.5, 0.5, 0), tasks: 48, runs: 5 },
      { label: 'Planned split, mixed effect', model: plannedModel(1.5, 0.5), tasks: 48, runs: 5 },
      {
        label: 'Planned split, mixed effect, worst cell',
        model: plannedModel(0.5, 1),
        tasks: 48,
        runs: 5,
      },
      {
        label: 'Five controls, no effect',
        model: singleStratum(0.5, 0, 1.5, 0.5),
        tasks: 5,
        runs: 5,
      },
      { label: 'Five controls, +10', model: singleStratum(0.5, 0.1, 1.5, 0.5), tasks: 5, runs: 5 },
      {
        label: 'Five controls, no effect, tau = 1',
        model: singleStratum(0.5, 0, 1.5, 1),
        tasks: 5,
        runs: 5,
      },
    ],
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

/** The Wilcoxon test at one cell of the grid, at the tables' level and at Holm's. */
export interface GridRow {
  readonly sigma: number;
  readonly tau: number;
  readonly effect: number;
  readonly seed: string;
  readonly wilcoxon: { readonly alpha: Estimate; readonly holm: Estimate };
}

/** The coverage of one case, with its true mean difference and half-width as rates. */
export interface CoverageRow {
  readonly label: string;
  readonly tasks: number;
  /** The tasks that enter the test, whose differences the interval reads. */
  readonly tested: number;
  readonly runs: number;
  readonly sigma: number;
  readonly tau: number;
  readonly seed: string;
  readonly truth: number;
  readonly covered: number;
  readonly noInterval: number;
  readonly coverage: number;
  readonly medianHalfWidth: number;
}

/** The content of `bench/power/analyses.json`. */
export interface AnalysesTables {
  readonly version: number;
  readonly config: Omit<AnalysesConfig, 'seed'> & { readonly seed: string };
  readonly rows: readonly AnalysesRow[];
  readonly planned: readonly PlannedRow[];
  /** The planned split again, at Holm's level. */
  readonly plannedHolm: readonly PlannedRow[];
  readonly grid: readonly GridRow[];
  readonly coverage: readonly CoverageRow[];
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

/** One cell of the planned split, at the level of `config`. */
export function plannedRow(config: AnalysesConfig, tasks: number, runs: number): PlannedRow {
  const { strata } = config.planned;
  const allocation = strata.map(() => 0);
  for (const stratum of taskStrata(strata, tasks)) allocation[stratum] = allocation[stratum]! + 1;
  const model: Model = { sigma: config.sigma, tau: config.tau, strata };
  return { allocation, ...analysesCell(config, model, tasks, runs) };
}

function rounded({ rejections, power, standardError }: Estimate): Estimate {
  return { rejections, power: round8(power), standardError: round8(standardError) };
}

/**
 * One cell of the grid: the same simulated studies read at the tables' level and at Holm's, since
 * a cell's seed does not depend on the level.
 */
export function gridRow(
  config: AnalysesConfig,
  sigma: number,
  tau: number,
  effect: number,
): GridRow {
  const { tasks, runs } = config.grid;
  const model = plannedModel(sigma, tau, effect);
  const seed = cellSeed(config.seed, model, tasks, runs);
  const at = (alpha: number): Estimate =>
    rounded(simulateAnalyses({ model, tasks, runs }, config.studies, seed, alpha).power.wilcoxon);
  return {
    sigma,
    tau,
    effect,
    seed: seed.toString(),
    wilcoxon: { alpha: at(config.alpha), holm: at(config.holmAlpha) },
  };
}

/** The coverage of one case of `config`. */
export function coverageRow(
  config: AnalysesConfig,
  { label, model, tasks, runs }: CoverageCase,
): CoverageRow {
  const seed = cellSeed(config.seed, model, tasks, runs);
  const { coverage } = config;
  const result = simulateCoverage(
    { model, tasks, runs },
    coverage.studies,
    seed,
    coverage.confidence,
  );
  const tested = taskStrata(model.strata, tasks).filter(
    (stratum) => model.strata[stratum]!.tested !== false,
  );
  return {
    label,
    tasks,
    tested: tested.length,
    runs,
    sigma: model.sigma,
    tau: model.tau,
    seed: result.seed,
    truth: round8(result.truth),
    covered: result.covered,
    noInterval: result.noInterval,
    coverage: round8(result.covered / result.studies),
    medianHalfWidth: round8(result.medianHalfWidth),
  };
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
    plannedHolm: config.planned.tasks.flatMap((tasks) =>
      config.planned.runs.map((runs) =>
        plannedRow({ ...config, alpha: config.holmAlpha }, tasks, runs),
      ),
    ),
    grid: config.grid.effects.flatMap((effect) =>
      config.grid.sigmas.flatMap((sigma) =>
        config.grid.taus.map((tau) => gridRow(config, sigma, tau, effect)),
      ),
    ),
    coverage: config.coverage.cases.map((coverageCase) => coverageRow(config, coverageCase)),
  };
}
