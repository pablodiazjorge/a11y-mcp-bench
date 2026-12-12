// The section of the report on the paired comparisons: for B against A and C against A, the
// tasks that enter and leave, and every analysis of `paired.ts`, none marked primary and every
// p-value unadjusted, since the preregistration makes those choices.

import type { Analysis } from '../power-analyses.ts';
import { points, table } from '../power-markdown.ts';
import type { Condition } from '../runs/record.ts';
import type { Study } from './outcomes.ts';
import { COMPARISONS, compare, type ComparisonResult, type PairedResult } from './paired.ts';

/**
 * The name of each analysis, shown with its id, which `bench/power/analyses.md` uses and the
 * preregistration can cite.
 */
const ANALYSIS_NAMES: Readonly<Record<Analysis, string>> = {
  majority: 'Majority',
  'each-run': 'Every run as a pair',
  sign: 'Sign test',
  wilcoxon: 'Wilcoxon signed-rank',
  'clustered-mcnemar': 'Clustered McNemar',
  'paired-normal': 'Paired, normal (Miller)',
  'paired-t': 'Paired t',
};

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

function leftOutLines(result: ComparisonResult): string[] {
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

function comparisonSection(study: Study, result: ComparisonResult): string[] {
  const title = `### ${result.second} against ${result.first}`;
  const missing = [result.first, result.second].filter(
    (condition: Condition) => !study.conditions.includes(condition),
  );
  if (missing.length > 0) {
    return ['', title, '', `No run of ${missing.join(' or ')}, so no pair.`];
  }
  const mean =
    result.meanDifference === null
      ? ''
      : ` Mean difference in the share of fixed runs, ${result.second} minus ${result.first}: ${points(result.meanDifference)} points.`;
  const leftOut = leftOutLines(result);
  return [
    '',
    title,
    '',
    `Tasks that enter: ${String(result.entered.length)}.${mean}`,
    ...(leftOut.length === 0 ? [] : ['', ...leftOut]),
    '',
    table(
      [
        'Analysis',
        'Tasks',
        'Pairs',
        `Favor ${result.first}`,
        `Favor ${result.second}`,
        'Statistic',
        'p-value',
      ],
      result.results.map((row) => [
        `${ANALYSIS_NAMES[row.analysis]} (\`${row.analysis}\`)`,
        String(row.tasks),
        String(row.pairs),
        String(row.favorFirst),
        String(row.favorSecond),
        statistic(row),
        pValue(row.pValue),
      ]),
    ),
  ];
}

/** The paired comparisons of `study`. */
export function pairedSection(study: Study): string[] {
  return [
    '',
    '## Paired comparisons',
    '',
    "Each comparison pairs the tasks of the strata in the options. A task enters when runs count under both conditions and neither is incomplete; the others leave it, and are listed. The analyses are those of `bench/power/analyses.md`, on the tests of `bench/src/stats.ts`: the McNemar tests count the pairs that only one condition fixed, a pair being a task by the majority of its runs or two runs with the same repetition; the others read each task's difference in the share of its runs that count and fixed it. The favor columns count those pairs or tasks for each condition. Every p-value is two-sided and unadjusted, and n/a when there are too few pairs for the test.",
    ...COMPARISONS.flatMap((comparison) => comparisonSection(study, compare(study, comparison))),
  ];
}
