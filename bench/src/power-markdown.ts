// Renders the power tables as Markdown, for `bench/power/tables.md`. Every number comes from
// `tables.json`, so the two files cannot disagree.

import type { Estimate, Rule, StratumName } from './power.ts';
import type { PowerRow, PowerTables, ScenarioTable, SmallestRow } from './power-tables.ts';

/**
 * A proportion in percentage points, rounded once to one decimal, with a tie rounded up. The file
 * holds 8 decimals, so a value that only floating point puts a hair under a tie, such as 0.1765,
 * is lifted to it, and no other value moves.
 */
export function tenths(value: number): number {
  return Math.round(value * 1_000 + 1e-9) / 10;
}

/** A probability as a percentage with one decimal. */
export function percent(value: number): string {
  return `${tenths(value).toFixed(1)}%`;
}

/** A parameter given as a percentage, such as a fix rate or a share: no decimal unless needed. */
export function rate(value: number): string {
  return `${String(tenths(value))}%`;
}

/** A difference of rates in percentage points, signed. */
export function points(value: number): string {
  const rounded = String(tenths(value));
  return value > 0 ? `+${rounded}` : rounded;
}

export const KINDS: Readonly<Record<StratumName, string>> = {
  axe: 'Detected by axe-core',
  keyboard: 'Keyboard and focus only',
  angular: 'Needs Angular context',
  control: 'Control',
};

function ruleName(rule: Rule, runs: number): string {
  if (rule === 'first') return 'one run';
  return rule === 'majority' ? `majority of ${String(runs)}` : `every run of ${String(runs)}`;
}

/** The first letter in capitals, for a column header. */
function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

export function smallestLabel(
  { reaches, stays }: Pick<SmallestRow, 'reaches' | 'stays'>,
  maxTasks: number,
): string {
  if (reaches === null) return `over ${String(maxTasks)}`;
  if (stays === null) return `${String(reaches)} (falls under again)`;
  return reaches === stays ? String(reaches) : `${String(reaches)} (stays from ${String(stays)})`;
}

/** The power of each rule in a row: exact for the one-pair rules, Monte Carlo for every run. */
function rulePower(row: PowerRow, rule: Rule): number {
  return rule === 'each-run' ? row.monteCarlo.power['each-run'].power : row.exact[rule];
}

/** The rules that the tables show, with the runs of each: one run, then each k above 1. */
function shownRules(
  runs: readonly number[],
  kinds: readonly Rule[],
): { rule: Rule; runs: number }[] {
  const shown: { rule: Rule; runs: number }[] = [];
  if (kinds.includes('first')) shown.push({ rule: 'first', runs: 1 });
  for (const rule of kinds.filter((kind) => kind !== 'first')) {
    for (const k of runs.filter((count) => count > 1)) shown.push({ rule, runs: k });
  }
  return shown;
}

/** The largest standard error of `estimates`, in percentage points. */
function largestError(estimates: readonly Estimate[]): string {
  return tenths(Math.max(...estimates.map(({ standardError }) => standardError))).toFixed(1);
}

/** What the tables are, how they are made and the terms they use. */
function introduction(tables: PowerTables): string[] {
  const { config } = tables;
  return [
    '# Power of the exact McNemar test for study 1',
    [
      'These tables help size study 1. The power of a test is the chance that it detects an effect of a given size when the effect is real; its false-positive rate is the chance that it reports an effect that is not there.',
      "Study 1 plans three conditions ([ADR 0001](../../docs/adr/0001-scope-and-non-goals.md)): no MCP server (A), this project's server (B) and a third-party server (C). The tables model one comparison, a server condition against A, written B.",
    ].join(' '),
    [
      '`npm run gen` writes this file from `bench/src/power-tables.ts`, and `npm run power --workspace bench` writes it alone; do not edit it by hand.',
      'The header of `bench/src/power.ts` describes the model and the methods, and `tables.json` holds every number.',
      'The model rests on assumptions until a pilot estimates them: the pilot of [ADR 0002](../../docs/adr/0002-methodology.md) gives the fix rate without a server, and sigma and tau need repeated runs of each task.',
    ].join(' '),
    [
      `- Test: the exact McNemar test, two-sided. Each task gives a pair, its result in A and in B, and a pair is discordant when only one condition fixed the task. The test compares the discordant pairs fixed only in A with those fixed only in B, and rejects at p below ${String(config.alpha)}. That level is its nominal level: the false-positive rate it promises not to pass.`,
      `- Model: sigma = ${String(config.sigma)} says how much tasks differ in difficulty, and tau = ${String(config.tau)} how much a task suits one condition more than the average effect says, shared by its runs in that condition. Both are standard deviations on the logit scale, log(p / (1 - p)), where a rate of 50% is 0 and 1 unit multiplies the odds by about 2.7.`,
      '- Effect: the difference of the mean fix rates per run, B minus A, in percentage points.',
      '- Rules: one run counts only the first run of each task; the majority of k counts a task as fixed when more than half of its k runs fixed it, and a tie as not fixed; every run of k makes each run its own pair.',
      '- Exact: computed from the model, not simulated.',
      `- Monte Carlo: estimated from ${config.studies.toLocaleString('en-US')} simulated studies per cell, where a cell is one combination of parameters, with its own seed derived from base seed ${config.seed}; simulation version ${String(tables.version)}. The standard error of an estimate is its typical distance from the value that infinitely many simulated studies would give.`,
      '- `n/a`: a fix rate of 100% in B, which the model cannot hold.',
    ].join('\n'),
  ];
}

/** The power of each rule in the grid, and its false positives at effect 0. */
function gridSections(tables: PowerTables): string[] {
  const { config } = tables;
  const find = (
    baseRate: number,
    effect: number,
    tasks: number,
    runs: number,
  ): PowerRow | undefined =>
    tables.grid.find(
      (row) =>
        row.baseRate === baseRate &&
        row.effect === effect &&
        row.tasks === tasks &&
        row.runs === runs,
    );
  const gridTable = (baseRate: number, kinds: readonly Rule[]): string =>
    table(
      ['Tasks', 'Rule', ...config.effects.map(points)],
      config.tasks.flatMap((tasks) =>
        shownRules(config.runs, kinds).map(({ rule, runs }) => [
          String(tasks),
          ruleName(rule, runs),
          ...config.effects.map((effect) => {
            const row = find(baseRate, effect, tasks, runs);
            return row === undefined ? 'n/a' : percent(rulePower(row, rule));
          }),
        ]),
      ),
    );
  const everyRunErrors = tables.grid.map((row) => row.monteCarlo.power['each-run']);
  return [
    '## Power with one pair per task',
    'Exact. The columns are the effect in percentage points, and each cell is the power at that number of tasks. The one-run rule does not depend on the number of runs.',
    ...config.baseRates.flatMap((baseRate) => [
      `### Fix rate ${rate(baseRate)} in A`,
      gridTable(baseRate, ['first', 'majority']),
    ]),
    '## Power with every run as its own pair',
    `Monte Carlo, with a standard error of at most ${largestError(everyRunErrors)} points, laid out as above. This rule treats the runs of a task as independent, so its false-positive rate grows with tau and with the runs. Part of its power therefore comes from false positives above the nominal level, so it is not comparable with that of the other rules.`,
    ...config.baseRates.flatMap((baseRate) => [
      `### Every run, fix rate ${rate(baseRate)} in A`,
      gridTable(baseRate, ['each-run']),
    ]),
    '## False positives at effect 0',
    `Exact for the one-pair rules, Monte Carlo for every run. The one-pair rules stay well under ${rate(config.alpha)} because the counts of discordant pairs are whole numbers: the exact test can reject only at the p-values that those counts allow, and the largest of them under ${String(config.alpha)} often lies well under it.`,
    table(
      ['Fix rate in A', 'Rule', ...config.tasks.map((tasks) => `${String(tasks)} tasks`)],
      config.baseRates.flatMap((baseRate) =>
        shownRules(config.runs, ['first', 'majority', 'each-run']).map(({ rule, runs }) => [
          rate(baseRate),
          ruleName(rule, runs),
          ...config.tasks.map((tasks) => percent(rulePower(find(baseRate, 0, tasks, runs)!, rule))),
        ]),
      ),
    ),
    `### False positives and tau, ${String(config.falsePositives.tasks)} tasks, fix rate ${rate(config.falsePositives.baseRate)}`,
    'With tau = 0, the runs of a task are independent once its difficulty is known: with no effect, each discordant pair is then a fair coin, as the test assumes, and every run as its own pair stays under the nominal level. Above 0, its rate grows with tau and with the runs. The number after ± is the standard error, in percentage points.',
    table(
      ['tau', 'Runs', 'One run', 'Majority', 'Every run'],
      tables.falsePositives.map((row) => {
        const everyRun = row.monteCarlo.power['each-run'];
        return [
          String(row.tau),
          String(row.runs),
          percent(row.exact.first),
          percent(row.exact.majority),
          `${percent(everyRun.power)} ± ${tenths(everyRun.standardError).toFixed(1)}`,
        ];
      }),
    ),
  ];
}

/** How to read the smallest numbers of tasks. */
function smallestNote(tables: PowerTables): string {
  const { config } = tables;
  return [
    `Exact, searched up to ${String(config.maxTasks)} tasks. ${rate(config.target)} is the power that these tables search for; the preregistration fixes the study's own target.`,
    "The exact test's power goes up and down with the number of tasks. Where it differs, a number in parentheses says from which one it stays at the target; a single number means it stays from there.",
    `"Falls under again" means that the power reaches the target and is under it again at ${String(config.maxTasks)} tasks, and "over ${String(config.maxTasks)}" that it does not reach it.`,
  ].join(' ');
}

/** The smallest numbers of tasks of the grid, at both levels, and their sensitivity to sigma. */
function smallestSections(tables: PowerTables): string[] {
  const { config } = tables;
  const effects = config.effects.filter((effect) => effect > 0);
  const smallestTable = (
    rows: readonly (SmallestRow & { readonly baseRate: number; readonly effect: number })[],
  ): string =>
    table(
      ['Fix rate in A', 'Rule', ...effects.map(points)],
      config.baseRates.flatMap((baseRate) =>
        shownRules(config.runs, ['first', 'majority']).map(({ rule, runs }) => [
          rate(baseRate),
          ruleName(rule, runs),
          ...effects.map((effect) => {
            const row = rows.find(
              (entry) =>
                entry.baseRate === baseRate && entry.effect === effect && entry.runs === runs,
            );
            return row === undefined ? 'n/a' : smallestLabel(row, config.maxTasks);
          }),
        ]),
      ),
    );
  const { twoComparisons } = config;
  const shownTwo = tables.twoComparisons.filter(
    (row) => row.baseRate === twoComparisons.baseRate && twoComparisons.runs.includes(row.runs),
  );
  return [
    `## Smallest number of tasks for ${rate(config.target)} power`,
    smallestNote(tables),
    smallestTable(tables.smallest),
    `### Smallest number of tasks and sigma, one run, fix rate ${rate(config.difficulty.baseRate)}`,
    'A larger sigma makes the two conditions agree on more tasks, which leaves fewer discordant pairs, but their difference stays the effect, so they lean more toward B, and the test, which reads only those pairs, needs fewer tasks.',
    table(
      ['sigma', ...effects.map(points)],
      config.difficulty.sigmas.map((sigma) => [
        String(sigma),
        ...effects.map((effect) => {
          const row = tables.difficulty.find(
            (entry) => entry.sigma === sigma && entry.effect === effect,
          );
          return row === undefined ? 'n/a' : smallestLabel(row, config.maxTasks);
        }),
      ]),
    ),
    `## Two comparisons against A, at ${String(twoComparisons.alpha)}`,
    `If the primary outcome holds both comparisons, B against A and C against A, Holm's method (which keeps the chance of any false positive among the two comparisons at or under ${rate(config.alpha)}) tests the smaller p-value at ${String(config.alpha)} / 2 = ${String(twoComparisons.alpha)}, so a comparison is sure to count only with p below ${String(twoComparisons.alpha)}, whatever the other gives. These tables repeat the smallest number of tasks and the power at that level; the tables above stay at ${String(config.alpha)}.`,
    `### Smallest number of tasks for ${rate(config.target)} power, at ${String(twoComparisons.alpha)}`,
    smallestTable(tables.twoComparisons),
    `### Power at ${String(twoComparisons.alpha)}, fix rate ${rate(twoComparisons.baseRate)} in A`,
    'Exact, laid out as the power tables above.',
    table(
      ['Tasks', 'Rule', ...effects.map(points)],
      config.tasks.flatMap((tasks) =>
        twoComparisons.runs.map((runs) => [
          String(tasks),
          ruleName(runs === 1 ? 'first' : 'majority', runs),
          ...effects.map((effect) => {
            const row = shownTwo.find((entry) => entry.effect === effect && entry.runs === runs);
            const cell = row?.power.find((entry) => entry.tasks === tasks);
            return cell === undefined ? 'n/a' : percent(cell.power);
          }),
        ]),
      ),
    ),
  ];
}

/** One stratified scenario: its strata, its power at each size and its smallest numbers. */
function scenarioSection(tables: PowerTables, scenario: ScenarioTable): string[] {
  const { config } = tables;
  const rules = shownRules(config.runs, ['first', 'majority', 'each-run']);
  return [
    `### ${scenario.name}`,
    `${scenario.assumption} Pooled over the strata in the test: fix rate in A ${rate(scenario.pooledBaseRate)}, effect ${points(scenario.pooledEffect)} points.`,
    table(
      ['Stratum', 'Share', 'Fix rate in A', 'Effect', 'In the test'],
      scenario.strata.map(({ name, share, baseRate, effect, tested }) => [
        KINDS[name],
        rate(share),
        rate(baseRate),
        points(effect),
        tested === false ? 'no' : 'yes',
      ]),
    ),
    table(
      ['Tasks', 'Allocation', ...rules.map(({ rule, runs }) => capitalized(ruleName(rule, runs)))],
      config.tasks.map((tasks) => {
        const rows = scenario.rows.filter((row) => row.tasks === tasks);
        return [
          String(tasks),
          rows[0]!.allocation.join(', '),
          ...rules.map(({ rule, runs }) =>
            percent(
              rulePower(
                rows.find((row) => row.runs === runs)!,
                rule,
              ),
            ),
          ),
        ];
      }),
    ),
    `Smallest number of tasks for ${rate(config.target)} power: ${scenario.smallest
      .map((row) => `${smallestLabel(row, config.maxTasks)} with ${ruleName(row.rule, row.runs)}`)
      .join(', ')}.`,
  ];
}

/** Renders every table of `tables` as one Markdown document. */
export function renderMarkdown(tables: PowerTables): string {
  const sections = [
    ...introduction(tables),
    ...gridSections(tables),
    ...smallestSections(tables),
    '## Stratified scenarios',
    [
      'A stratum is a group of tasks of one kind, with its own share of the tasks, fix rate in A and effect.',
      'The test pools the strata marked as in the test. Tasks go to the strata by the Sainte-Laguë method, a rounding rule that keeps each stratum close to its share and never takes a task away from one when a task is added.',
      'The Allocation column gives the number of tasks in each stratum, in the order of the strata table, and the number of tasks counts every stratum.',
      'The columns of power follow the rules, Monte Carlo for every run and exact for the others.',
    ].join(' '),
    ...tables.scenarios.flatMap((scenario) => scenarioSection(tables, scenario)),
  ];
  return `${sections.join('\n\n')}\n`;
}
