// Renders the tables of the analyses as Markdown, for `bench/power/analyses.md`. Every number
// comes from `analyses.json`, so the two files cannot disagree.

import type { Analysis } from './power-analyses.ts';
import type { AnalysesCell, AnalysesTables, GridRow, PlannedRow } from './analyses-tables.ts';
import { KINDS, percent, points, rate, table, tenths } from './power-markdown.ts';

/** ADR 0017, from `bench/power/`. */
const ADR_0017 = '[ADR 0017](../../docs/adr/0017-study-1-analysis-and-preregistration.md)';

/** The analyses in the order of the tables, with the name that the tables give each. */
const NAMES: readonly (readonly [Analysis, string])[] = [
  ['majority', 'Majority'],
  ['each-run', 'Every run as a pair'],
  ['sign', 'Sign test'],
  ['wilcoxon', 'Wilcoxon signed-rank'],
  ['clustered-mcnemar', 'Clustered McNemar'],
  ['paired-normal', 'Paired, normal (Miller)'],
  ['paired-t', 'Paired t (extra)'],
];

/** The analyses with an exact power, which the tables show instead of their Monte Carlo value. */
const EXACT = new Set<Analysis>(['majority', 'sign']);

/**
 * A cell's value of one analysis, as a percentage: exact where there is one. At effect 0, a Monte
 * Carlo rate more than 3 standard errors above the nominal level is in bold.
 */
function cellValue(cell: AnalysesCell, analysis: Analysis, alpha: number, flag: boolean): string {
  if (analysis === 'majority' || analysis === 'sign') return percent(cell.exact[analysis]);
  const { power, standardError } = cell.monteCarlo.power[analysis];
  const shown = percent(power);
  return flag && power > alpha + 3 * standardError ? `**${shown}**` : shown;
}

/** The largest Monte Carlo standard error of the analyses without an exact power, in points. */
function largestError(tables: AnalysesTables): string {
  let largest = 0;
  for (const row of [...tables.rows, ...tables.planned, ...tables.plannedHolm]) {
    for (const [analysis, estimate] of Object.entries(row.monteCarlo.power)) {
      if (!EXACT.has(analysis as Analysis)) largest = Math.max(largest, estimate.standardError);
    }
  }
  for (const { wilcoxon } of tables.grid) {
    largest = Math.max(largest, wilcoxon.alpha.standardError, wilcoxon.holm.standardError);
  }
  return tenths(largest).toFixed(1);
}

/** What the file is, the analyses in plain words, and how to read the tables. */
function introduction(tables: AnalysesTables): string[] {
  const { config } = tables;
  return [
    "# Analyses of each task's runs",
    [
      'These tables check the analyses that read every run of each task, at the sizes the study may have (20 to 60 tasks): whether each keeps its false-positive rate at effect 0, and how much power it gives.',
      "They began beside the exact McNemar test on one pair per task, with each condition counted as having fixed the task when it fixed the majority of its runs, one of the rules of [`tables.md`](tables.md), which ADR 0011 first planned as study 1's primary test.",
      `${ADR_0017} takes the Wilcoxon signed-rank test as the primary test instead, keeps the majority as a secondary analysis, and cites the last three sections below.`,
      'They use the model of [`tables.md`](tables.md), which explains its terms (power, the false-positive rate, sigma, tau, the effect and the Monte Carlo method), with one comparison, a server condition (B) against no server (A).',
    ].join(' '),
    [
      '`npm run gen` writes this file from `bench/src/analyses-tables.ts`, and `npm run power --workspace bench` writes it alone; do not edit it by hand.',
      `\`analyses.json\` holds every number, with each cell's seed: simulation version ${String(tables.version)}, base seed ${config.seed}, ${config.studies.toLocaleString('en-US')} simulated studies per cell, sigma = ${String(config.sigma)}.`,
    ].join(' '),
    '## The analyses',
    "Each condition runs each task k times (3 or 5 here) and fixes it in some of those runs. A task's difference is the runs fixed in B minus the runs fixed in A.",
    [
      '- **Majority:** the exact McNemar test on one pair per task, where a condition counts as having fixed the task when it fixed more than half of its runs.',
      '- **Every run as a pair:** the exact McNemar test with each run as its own pair. It treats the runs of a task as independent, which they are not when tau is above 0.',
      '- **Sign test:** an exact test, whose p-value comes from counting the possible outcomes rather than from an approximation. It counts the tasks where B fixed more runs and those where A did, and asks whether they split more unevenly than a fair coin would.',
      "- **Wilcoxon signed-rank:** the exact test of `bench/src/stats.ts`, study 1's primary test. It ranks the differences by size, with equal sizes sharing a rank, and asks whether the ranks of the positive differences outweigh those of the negative ones more than chance would.",
      '- **Clustered McNemar:** the McNemar test on every run as a pair, with its uncertainty measured from how the tasks vary rather than how the runs vary, so that runs of one task that tend to agree do not make it overconfident (Durkalski and coauthors, Statistics in Medicine, 2003, with the formula of the R package clust.bin.pair). It is a large-sample test: its p-value comes from an approximation, the chi-square distribution, that is accurate only with many tasks.',
      '- **Paired, normal (Miller):** the average over the tasks of the difference in the share of runs fixed, divided by its standard error (how much that average would vary with another set of tasks), and compared with the normal curve, as ["Adding Error Bars to Evals"](https://arxiv.org/abs/2411.00640) (Evan Miller, 2024) does. It is a large-sample test too, so it can pass the nominal level with few tasks.',
      "- **Paired t (extra):** the same statistic read against Student's t, a wider curve than the normal that allows for estimating the spread from few tasks (with degrees of freedom one less than the tasks): the paired t-test. Miller, writing for evals with many questions, gives no rule for few; this column shows what the usual small-sample rule changes.",
    ].join('\n'),
    'The last three are near relatives: with k runs per task, the clustered McNemar statistic is the paired statistic squared, with the variance taken around 0 instead of around the mean, and divided by n rather than n - 1.',
    'These tables leave out a mixed-effects logistic model, a regression that gives each task its own baseline. The project adds no dependency, so it would need its own fitting code, an integral over each baseline inside a numerical optimization with checks that it converged, and it could not be made sound and run 10,000 times per cell within the time of `npm run gen`. Its tests are large-sample as well, so with 20 to 60 tasks they would share the limits of the clustered McNemar test and of the paired test with the normal reference.',
    '## How to read the tables',
    [
      '- Each cell is a percentage: the false-positive rate at effect 0, and the power at the other effects. The columns are the number of tasks, and Runs is k, the runs per task and condition.',
      `- The power of the majority and of the sign test is computed exactly from the model; that of the other analyses is a Monte Carlo estimate, with a standard error of at most ${largestError(tables)} points.`,
      `- At effect 0, a Monte Carlo rate more than 3 standard errors above ${rate(config.alpha)}, too far to be simulation noise, is in bold. With no effect the two conditions of a task are interchangeable, so the sign and Wilcoxon tests, which are exact tests, stay at or under ${rate(config.alpha)}; the Wilcoxon test's Monte Carlo values can still pass it by the Monte Carlo error.`,
      '- The power of an analysis that passes the nominal level is not comparable with the others: part of it comes from false positives.',
    ].join('\n'),
  ];
}

/** One table: a row per analysis and number of runs, a column per number of tasks. */
function gridTable(tables: AnalysesTables, baseRate: number, effect: number, tau: number): string {
  const { config } = tables;
  return table(
    ['Analysis', 'Runs', ...config.tasks.map((tasks) => `${String(tasks)} tasks`)],
    NAMES.flatMap(([analysis, name]) =>
      config.runs.map((runs) => [
        name,
        String(runs),
        ...config.tasks.map((tasks) => {
          const row = tables.rows.find(
            (entry) =>
              entry.baseRate === baseRate &&
              entry.effect === effect &&
              entry.tau === tau &&
              entry.tasks === tasks &&
              entry.runs === runs,
          )!;
          return cellValue(row, analysis, config.alpha, effect === 0);
        }),
      ]),
    ),
  );
}

/** The primary test and every analysis on the planned split. */
function plannedSection(tables: AnalysesTables): string[] {
  const { config } = tables;
  const { strata } = config.planned;
  // "19, 17, 7 and 5 of 48 tasks".
  const counts = (tasks: number): string => {
    const allocation = tables.planned.find((row) => row.tasks === tasks)!.allocation.map(String);
    return `${allocation.slice(0, -1).join(', ')} and ${allocation.at(-1)!} of ${String(tasks)} tasks`;
  };
  return [
    '## The planned split',
    `The tasks split among the strata as planned so far (the preregistration fixes the final split), ${config.planned.tasks.map(counts).join(', or ')}, with the fix rates and effects of the mixed effect of [\`tables.md\`](tables.md), the shares below and tau = ${String(config.tau)}. In this plan the controls would be checked separately and enter no analysis, unlike most stratified scenarios of [\`tables.md\`](tables.md), whose test pools them.`,
    table(
      ['Stratum', 'Share', 'Fix rate in A', 'Effect', 'In the test'],
      strata.map(({ name, share, baseRate, effect, tested }) => [
        KINDS[name],
        rate(share),
        rate(baseRate),
        points(effect),
        tested === false ? 'no' : 'yes',
      ]),
    ),
    plannedTable(tables, tables.planned),
  ];
}

/** Every analysis on the planned split, a row per analysis and number of runs. */
function plannedTable(tables: AnalysesTables, rows: readonly PlannedRow[]): string {
  const { config } = tables;
  return table(
    ['Analysis', 'Runs', ...config.planned.tasks.map((tasks) => `${String(tasks)} tasks`)],
    NAMES.flatMap(([analysis, name]) =>
      config.planned.runs.map((runs) => [
        name,
        String(runs),
        ...config.planned.tasks.map((tasks) =>
          cellValue(
            rows.find((row) => row.tasks === tasks && row.runs === runs)!,
            analysis,
            config.alpha,
            false,
          ),
        ),
      ]),
    ),
  );
}

/** The planned split at the level of Holm's method. */
function holmSection(tables: AnalysesTables): string[] {
  const { config } = tables;
  return [
    `## The planned split at ${String(config.holmAlpha)}`,
    `${ADR_0017} (decision 2) tests B and C against A with Holm's method, which keeps the chance of any false positive among the two comparisons at or under ${rate(config.alpha)}: the smaller p-value is tested at ${String(config.holmAlpha)} and, if it passes, the other at ${String(config.alpha)}. So a comparison is sure to count only with p below ${String(config.holmAlpha)}, and its power at that level is a lower bound. The table repeats the planned split at ${String(config.holmAlpha)}, on the same simulated studies.`,
    plannedTable(tables, tables.plannedHolm),
  ];
}

/** "sigma 0.5, tau 1", the label of a cell of the grid. */
function cellLabel({ sigma, tau }: Pick<GridRow, 'sigma' | 'tau'>): string {
  return `sigma ${String(sigma)}, tau ${String(tau)}`;
}

/** The Wilcoxon test over the grid of sigma and tau. */
function gridSection(tables: AnalysesTables): string[] {
  const { config } = tables;
  const { grid } = config;
  const cells = grid.sigmas.flatMap((sigma) => grid.taus.map((tau) => ({ sigma, tau })));
  const levels = [
    { alpha: config.alpha, pick: (row: GridRow) => row.wilcoxon.alpha },
    { alpha: config.holmAlpha, pick: (row: GridRow) => row.wilcoxon.holm },
  ];
  const rows = grid.effects.flatMap((effect) =>
    levels.map(({ alpha, pick }) => {
      const values = cells.map(
        ({ sigma, tau }) =>
          pick(
            tables.grid.find(
              (row) => row.effect === effect && row.sigma === sigma && row.tau === tau,
            )!,
          ).power,
      );
      return { effect, alpha, values };
    }),
  );
  // The cell with the lowest power in each row, which ADR 0017 calls the worst cell.
  const worst = new Set(
    rows.map(({ values }) => cellLabel(cells[values.indexOf(Math.min(...values))]!)),
  );
  return [
    '## The grid of sigma and tau',
    `The power of the Wilcoxon test, study 1's primary test, over the grid of sigma and tau of [\`tables.md\`](tables.md), on the planned split with ${String(grid.tasks)} tasks and ${String(grid.runs)} runs, and with the same effect in every stratum in the test. ${ADR_0017} (decision 5) declares the power at the tables' assumptions, sigma = ${String(config.sigma)} and tau = ${String(config.tau)}, and at the worst cell of the grid, the one with the lowest power. Each cell reads the same simulated studies at both levels.`,
    table(
      ['Effect', 'Level', ...cells.map(cellLabel)],
      rows.map(({ effect, alpha, values }) => [
        points(effect),
        String(alpha),
        ...values.map(percent),
      ]),
    ),
    worst.size === 1
      ? `The worst cell of every row is ${[...worst][0]!}.`
      : `The worst cells of the rows are ${[...worst].join(' and ')}.`,
  ];
}

/** The coverage of the t interval of the mean difference. */
function coverageSection(tables: AnalysesTables): string[] {
  const { coverage } = tables.config;
  return [
    '## Coverage of the t interval',
    `${ADR_0017} (decision 7) reports the size of each comparison as the mean of the tasks' differences in the share of fixed runs, with its ${rate(coverage.confidence)} t interval: the mean plus and minus the quantile of Student's t times its standard error. Its coverage is the share of simulated studies, ${coverage.studies.toLocaleString('en-US')} per case, whose interval holds the true mean difference, which the model fixes exactly. A study whose differences are all the same gives no interval and counts as not covering. The half-width is half the length of the interval, in points. The controls are a single stratum of the study's 5 tasks, with a fix rate of 50% in A.`,
    table(
      [
        'Case',
        'Tasks in the test',
        'Runs',
        'sigma',
        'tau',
        'True difference',
        'Coverage',
        'Median half-width',
        'No interval',
      ],
      tables.coverage.map((row) => [
        row.label,
        String(row.tested),
        String(row.runs),
        String(row.sigma),
        String(row.tau),
        points(row.truth),
        percent(row.coverage),
        tenths(row.medianHalfWidth).toFixed(1),
        String(row.noInterval),
      ]),
    ),
  ];
}

/** Renders every table of `tables` as one Markdown document. */
export function renderAnalysesMarkdown(tables: AnalysesTables): string {
  const { config } = tables;
  const sections = [
    ...introduction(tables),
    '## False positives at effect 0',
    ...config.baseRates.flatMap((baseRate) =>
      config.taus.flatMap((tau) => [
        `### tau = ${String(tau)}, fix rate ${rate(baseRate)} in A`,
        gridTable(tables, baseRate, 0, tau),
      ]),
    ),
    `## Power at tau = ${String(config.tau)}`,
    ...config.baseRates.flatMap((baseRate) =>
      config.effects.flatMap((effect) => [
        `### ${points(effect)} points, fix rate ${rate(baseRate)} in A`,
        gridTable(tables, baseRate, effect, config.tau),
      ]),
    ),
    ...plannedSection(tables),
    ...holmSection(tables),
    ...gridSection(tables),
    ...coverageSection(tables),
  ];
  return `${sections.join('\n\n')}\n`;
}
