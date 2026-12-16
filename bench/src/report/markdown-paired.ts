// The sections of a study's report on the paired comparisons and on cost and time, as ADR 0017
// fixes them: the primary test, B and C against A with Holm's method; each comparison with its
// mean difference, its t interval and its other analyses, each with its label; B against C with
// no test; the controls and their reading; the tasks fixed by majority; and the ratios of cost
// and time. A pilot's report has none of them (ADR 0002, rule 5).

import { ALPHA } from '../power.ts';
import { percent, rate, table, tenths } from '../power-markdown.ts';
import type { Condition } from '../runs/record.ts';
import type { MeanInterval } from '../stats.ts';
import { costAndTime, NO_COST_SHARE, type RatioAnalysis } from './costs.ts';
import { readStudy, type Study } from './outcomes.ts';
import {
  COMPARISONS,
  compare,
  controls,
  majorityShares,
  MANY_LEFT_OUT,
  meanOfPairs,
  pairTasks,
  primaryTest,
  REPORT_ANALYSES,
  SERVERS,
  tasksLeftOut,
  wilcoxonTest,
  type Comparison,
  type ComparisonResult,
  type LeftOut,
  type PairedResult,
  type ReportAnalysis,
  type TaskPair,
} from './paired.ts';

/**
 * The name of each analysis, shown with its id, which `bench/power/analyses.md` uses and the
 * preregistration can cite.
 */
const ANALYSIS_NAMES: Readonly<Record<ReportAnalysis, string>> = {
  wilcoxon: 'Wilcoxon signed-rank',
  majority: 'Majority',
  sign: 'Sign test',
  'clustered-mcnemar': 'Clustered McNemar',
  'paired-t': 'Paired t',
};

/** A difference in points, signed and with one decimal, so that every one reads the same. */
function points(value: number): string {
  const rounded = tenths(value).toFixed(1);
  return tenths(value) > 0 ? `+${rounded}` : rounded;
}

function pValue(value: number | null): string {
  if (value === null) return 'n/a';
  return value < 0.0001 ? '< 0.0001' : value.toFixed(4);
}

function statistic(result: PairedResult): string {
  if (result.statistic === null) return '';
  const { name, value } = result.statistic;
  if (!Number.isFinite(value)) return `${name} = ${value > 0 ? '+∞' : '-∞'}`;
  return `${name} = ${name === 'W+' ? String(value) : value.toFixed(3)}`;
}

/** "+33.3 points, 95% t interval -10.2 to +76.9 points", or why there is no interval. */
function meanText(mean: MeanInterval | null): string {
  if (mean === null) return 'n/a, no task';
  const { interval } = mean;
  if (interval === null) {
    const why = mean.n === 1 ? 'one task' : 'every difference is the same';
    return `${points(mean.mean)} points, no interval (${why})`;
  }
  return `${points(mean.mean)} points, 95% t interval ${points(interval.low)} to ${points(interval.high)} points`;
}

/** The conditions of `comparison` with no run in `study`. */
function missingOf(study: Study, { first, second }: Comparison): Condition[] {
  return [first, second].filter((condition) => !study.conditions.includes(condition));
}

function leftOutLines(
  result: Comparison & { leftOut: readonly LeftOut[]; entered: readonly TaskPair[] },
): string[] {
  const lines: string[] = [];
  for (const condition of [result.first, result.second]) {
    for (const majority of ['incomplete', 'none'] as const) {
      const tasks = result.leftOut
        .filter((left) => left.condition === condition && left.majority === majority)
        .map((left) => `\`${left.task}\``);
      if (tasks.length === 0) continue;
      const why = majority === 'incomplete' ? 'Incomplete under' : 'No run that counts under';
      lines.push(`- ${why} ${condition}: ${tasks.join(', ')}.`);
    }
  }
  const ties = result.entered.flatMap(({ task, first, second }) => {
    const under = [
      ...(first.majority === 'tie' ? [result.first] : []),
      ...(second.majority === 'tie' ? [result.second] : []),
    ];
    return under.length === 0 ? [] : [`\`${task}\` (${under.join(' and ')})`];
  });
  if (ties.length > 0)
    lines.push(`- A tie, which the majority analysis leaves out: ${ties.join(', ')}.`);
  return lines;
}

/** The primary test: the Wilcoxon test of B and C against A, with Holm's method. */
function primarySection(study: Study): string[] {
  const rows = primaryTest(study);
  return [
    '',
    '### The primary test',
    '',
    `The exact two-sided Wilcoxon signed-rank test on each task's difference, B and C against A, adjusted together with Holm's method; a comparison with no p-value, for want of runs or of tasks, counts as p = 1 in the adjustment. A comparison holds when its adjusted p-value is under ${String(ALPHA)}; the conclusion comes from that alone.`,
    '',
    table(
      [
        'Comparison',
        'Tasks that enter',
        'Favor the first',
        'Favor the second',
        'Statistic',
        'p-value',
        "p-value after Holm's method",
        `Under ${String(ALPHA)}`,
      ],
      rows.map(({ comparison, pValue: raw, adjusted, holds }) => {
        const wilcoxon = comparison.results.find(({ analysis }) => analysis === 'wilcoxon')!;
        return [
          `${comparison.second} against ${comparison.first}`,
          String(comparison.entered.length),
          String(wilcoxon.favorFirst),
          String(wilcoxon.favorSecond),
          statistic(wilcoxon),
          pValue(raw),
          pValue(adjusted),
          holds === null ? 'n/a' : holds ? 'yes' : 'no',
        ];
      }),
    ),
  ];
}

/** A comparison of COMPARISONS: its mean, the tasks that leave it and each analysis. */
function comparisonSection(study: Study, other: Study, result: ComparisonResult): string[] {
  const title = `### ${result.second} against ${result.first}`;
  const missing = missingOf(study, result);
  if (missing.length > 0) {
    return ['', title, '', `No run of ${missing.join(' or ')}, so no pair.`];
  }
  const leftOut = leftOutLines(result);
  if (tasksLeftOut(result) > MANY_LEFT_OUT) {
    leftOut.push(
      `- More than ${String(MANY_LEFT_OUT)} tasks leave this primary comparison (ADR 0017, decision 4). The causes are above, and the analysis does not change.`,
    );
  }
  const sensitivity = wilcoxonTest(pairTasks(other, result).entered);
  const otherWords =
    other.options.otherModel === 'leave-out'
      ? 'runs of another model left out'
      : 'runs of another model counted';
  const row = (name: string, label: string, analysis: PairedResult): string[] => [
    name,
    label,
    String(analysis.tasks),
    String(analysis.pairs),
    String(analysis.favorFirst),
    String(analysis.favorSecond),
    statistic(analysis),
    pValue(analysis.pValue),
  ];
  return [
    '',
    title,
    '',
    `Tasks that enter: ${String(result.entered.length)}. Mean difference in the share of fixed runs, ${result.second} minus ${result.first}: ${meanText(result.mean)}.`,
    ...(leftOut.length === 0 ? [] : ['', ...leftOut]),
    '',
    table(
      [
        'Analysis',
        'Label',
        'Tasks',
        'Pairs',
        `Favor ${result.first}`,
        `Favor ${result.second}`,
        'Statistic',
        'p-value',
      ],
      [
        ...REPORT_ANALYSES.map(({ analysis, label }, index) =>
          row(`${ANALYSIS_NAMES[analysis]} (\`${analysis}\`)`, label, result.results[index]!),
        ),
        row(`Wilcoxon signed-rank, ${otherWords}`, 'sensitivity', sensitivity),
      ],
    ),
  ];
}

/** B against C, the exploratory comparison: its mean and interval, with no test. */
function serversSection(study: Study): string[] {
  const title = `### ${SERVERS.second} against ${SERVERS.first}`;
  const missing = missingOf(study, SERVERS);
  if (missing.length > 0) return ['', title, '', `No run of ${missing.join(' or ')}, so no pair.`];
  const { entered, leftOut } = pairTasks(study, SERVERS);
  const result = { ...SERVERS, entered, leftOut };
  const lines = leftOutLines(result).filter((line) => !line.startsWith('- A tie'));
  const mean = meanOfPairs(entered);
  return [
    '',
    title,
    '',
    `Exploratory, with no test (ADR 0017, decision 2). Tasks that enter: ${String(entered.length)}. Mean difference in the share of fixed runs, ${SERVERS.second} minus ${SERVERS.first}: ${meanText(mean)}.`,
    ...(lines.length === 0 ? [] : ['', ...lines]),
  ];
}

/** The controls of each comparison against A, read by the rule of ADR 0017 (decision 7). */
function controlsSection(study: Study, results: readonly ComparisonResult[]): string[] {
  const rows = results
    .filter((result) => missingOf(study, result).length === 0)
    .map((result) => controls(study, result, result.mean?.mean ?? null));
  const reading = (value: (typeof rows)[number]['reading']): string => {
    if (value === null) return 'n/a';
    return value === 'tool'
      ? 'at least half, in the same direction: part of the gain may come from having one more tool, not from its evidence'
      : 'under half, or in the other direction';
  };
  return [
    '',
    '### Controls',
    '',
    'The tasks of the control stratum, complete under both conditions, where the server has nothing to report. Their differences are given one by one, with their mean and its 95% t interval, and their mean is read against the mean of the tasks in the comparison: when it reaches at least half of it, in the same direction, part of the gain may come from having one more tool, not from its evidence (ADR 0017, decision 7). The reading never changes the conclusion of the primary test. With few controls, such as the 5 of study 1, the interval is wide, so the controls can show only a large effect, not its absence.',
    '',
    rows.length === 0
      ? 'No comparison against A has runs of both conditions.'
      : table(
          [
            'Comparison',
            'Differences',
            'Mean of the controls',
            'Mean of the tasks in the comparison',
            'Reading',
          ],
          rows.map((row) => [
            `${row.second} against ${row.first}`,
            row.differences.length === 0
              ? 'none'
              : row.differences
                  .map(({ task, difference }) => `\`${task}\` ${points(difference)}`)
                  .join(', '),
            meanText(row.mean),
            row.testedMean === null ? 'n/a' : `${points(row.testedMean)} points`,
            reading(row.reading),
          ]),
        ),
  ];
}

/** As description, the tasks that each condition fixed by the majority of their runs. */
function majoritySection(study: Study): string[] {
  return [
    '',
    '### Tasks fixed by the majority of their runs',
    '',
    "Descriptive. Of the tasks of the paired strata whose majority is decided, those that each condition fixed in most of their runs, with Wilson's 95% interval, over tasks, which are independent, and never over runs, which are not (ADR 0017, decision 7).",
    '',
    table(
      ['Condition', 'Tasks decided', 'Fixed', "Wilson's 95% interval"],
      majorityShares(study).map(({ condition, decided, fixed, interval }) => [
        condition,
        String(decided),
        decided === 0 ? 'none' : `${String(fixed)} (${percent(fixed / decided)})`,
        decided === 0 ? 'n/a' : `${percent(interval.low)} to ${percent(interval.high)}`,
      ]),
    ),
  ];
}

/** The paired comparisons of a study. */
export function pairedSection(study: Study): string[] {
  const results = COMPARISONS.map((comparison) => compare(study, comparison));
  // The sensitivity analysis reads the runs of another model the other way (ADR 0017, decision 6).
  const other = readStudy(study.records, study.tasks, {
    ...study.options,
    otherModel: study.options.otherModel === 'count' ? 'leave-out' : 'count',
  });
  return [
    '',
    '## Paired comparisons',
    '',
    `The analysis of ADR 0017. Each comparison pairs the tasks of the strata in the options that are complete under both conditions: a task with no run that counts, or fewer than planned, under either condition leaves it, and is listed. A task's difference is the share of its runs that count and fixed it under the second condition minus that under the first. The primary test reads those differences, and the mean difference with its 95% t interval describes their size, unadjusted, without changing the conclusion. The other analyses are secondary or sensitivity analyses, with p-values unadjusted; \`each-run\` and Miller's normal test are not read (ADR 0017, decisions 4 and 8). Every p-value is two-sided, and n/a when there are too few pairs for the test.`,
    ...primarySection(study),
    ...results.flatMap((result) => comparisonSection(study, other, result)),
    ...serversSection(study),
    ...controlsSection(study, results),
    ...majoritySection(study),
  ];
}

function ratioText(ratio: number | null): string {
  return ratio === null ? 'n/a' : ratio.toFixed(2);
}

function intervalText(analysis: RatioAnalysis): string {
  if (analysis.interval === null) return analysis.tasks === 0 ? 'n/a' : 'n/a, too few tasks';
  return `${ratioText(analysis.interval.low)} to ${ratioText(analysis.interval.high)}`;
}

/** The ratios of cost and time of B and C to A (ADR 0017, decision 8). */
export function costSection(study: Study): string[] {
  const comparisons = COMPARISONS.filter((comparison) => missingOf(study, comparison).length === 0);
  const analyses = comparisons.map((comparison) => costAndTime(study, comparison));
  const row = (name: string, label: string, analysis: RatioAnalysis): string[] => [
    name,
    label,
    String(analysis.tasks),
    String(analysis.withoutRatio),
    ratioText(analysis.ratio),
    intervalText(analysis),
    pValue(analysis.pValue),
  ];
  return [
    '',
    '## Cost and time',
    '',
    `Secondary, unadjusted (ADR 0017, decision 8). For each task that enters a comparison, the mean list-price equivalent cost and the mean wall time of its runs that count and report a cost, under each condition; then, over the tasks, the Hodges-Lehmann estimate of the ratio of the second condition to the first, with its exact 95% interval, and the exact Wilcoxon signed-rank test on the logarithms of the ratios, with differences under 0.001 counted as zero. A task has no ratio when a condition has no run that reports a cost. When the runs with no cost pass ${rate(NO_COST_SHARE)} under either condition, a sensitivity analysis gives them the cost cap of a run, ${study.options.costCapUsd === null ? 'which the options do not give' : `${study.options.costCapUsd.toFixed(2)} USD`}.`,
    '',
    analyses.length === 0
      ? 'No comparison against A has runs of both conditions.'
      : table(
          [
            'Comparison',
            'Label',
            'Tasks',
            'Tasks with no ratio',
            'Ratio',
            '95% interval',
            'p-value',
          ],
          analyses.flatMap((analysis) => {
            const name = `${analysis.second}/${analysis.first}`;
            return [
              row(`${name}, cost`, 'secondary', analysis.cost),
              row(`${name}, time`, 'secondary', analysis.time),
              ...(analysis.capped === null
                ? []
                : [
                    row(
                      `${name}, cost with the cap for runs with no cost`,
                      'sensitivity',
                      analysis.capped,
                    ),
                  ]),
            ];
          }),
        ),
    ...analyses.flatMap(({ first, second, noCost }) => [
      '',
      `Runs with no cost, ${second} against ${first}: ${noCost
        .map(
          ({ condition, runs, withoutCost }) =>
            `${condition} ${String(withoutCost)} of ${String(runs)}`,
        )
        .join(', ')}.`,
    ]),
  ];
}
