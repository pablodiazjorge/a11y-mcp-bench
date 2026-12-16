// Renders the report of a study as Markdown. Every number comes from `tables.ts` and `paired.ts`,
// and the order of every row is fixed, so the same results file gives the same report. The text
// prints no date and no path: the report is published with the results.
//
// Adapted from `bench/report.ts` of rea-lab, by the same author, under the MIT license:
// https://github.com/pablodiazjorge/rea-lab/blob/dc8459f10183e306bc04a0aae2bcbb418e9ede55/bench/report.ts
// What changed:
// - it reads the run record of `src/runs/record.ts`, the last record of each run, and checks it
//   against the ground truth of the defects;
// - a task's outcome is a strict majority of its runs that count (ADR 0011, decision 3), where
//   rea-lab's analysis by task counted a tie as solved; here a tie is marked, and the majority
//   analysis leaves it out;
// - the paired analyses are those of ADR 0017, each a function of `paired.ts` named as
//   `bench/power/analyses.md` names it: the Wilcoxon test is primary, adjusted with Holm's method
//   over B and C against A, and each other analysis carries its label. rea-lab's main test, which
//   paired the runs by repetition (`each-run`), is not read, since its p-value depends on the
//   repetition number; the choices of the preregistration come in as options that the report
//   prints;
// - a rate of runs carries no Wilson interval, which would treat the runs of a task as independent:
//   the size of a comparison is the mean of the tasks' differences with its t interval, and only
//   the tasks fixed by majority carry Wilson's interval;
// - cost and time are compared by the ratio of each task's means, as rea-lab's study 5 did;
// - an infrastructure failure is not a run of the agent: it is counted by type, and every attempt
//   has a table of its own;
// - new tables: by stratum, by what the hidden test shares with this project's server, by task,
//   the grade by part, the use of the MCP servers and the models that answered. The tables of
//   rea-lab's own tasks (families, programs, decoys, evidence) are gone;
// - the analyses are functions apart from the text, and Prettier formats the text;
// - no copy of the results to publish, since the records hold no path to clean.

import { table } from '../power-markdown.ts';
import { INFRASTRUCTURE_FAILURES } from '../runs/record.ts';
import { STRATUM_ORDER, type Study, type TaskCell } from './outcomes.ts';
import { distinct, FAILURE_HEADERS, medianOf, seconds, share, totalOf, usd } from './format.ts';
import { costSection, pairedSection } from './markdown-paired.ts';
import { runSections } from './markdown-runs.ts';
import {
  conditionRows,
  endingRows,
  groupRows,
  SHARED_GROUPS,
  sharedGroup,
  type GroupRow,
} from './tables.ts';

const MAJORITY_WORDS: Readonly<Record<TaskCell['majority'], string>> = {
  fixed: 'fixed',
  'not-fixed': 'not fixed',
  tie: 'tie',
  incomplete: 'incomplete',
  none: 'none',
};

function heading(study: Study): string[] {
  const name = study.name ?? '';
  if (study.mode === 'pilot') {
    return [
      `# Pilot report of ${name}`,
      '',
      "These are the runs of a pilot. A pilot's runs never enter the analysis of a study (ADR 0002, rule 5).",
    ];
  }
  return [`# Report of ${name}`];
}

function introduction(study: Study): string[] {
  const { repetitions, pairedStrata, otherModel, costCapUsd } = study.options;
  const strata = STRATUM_ORDER.filter((stratum) => pairedStrata.includes(stratum));
  const pilot = study.mode === 'pilot';
  return [
    '',
    '`npm run report` writes this report from a results file and the ground truth of the defects, and the same files give the same report. It reads the last record of each run (a task, a condition and a repetition). A run counts when that record has no infrastructure failure, which is not a run of the agent (ADR 0015).',
    '',
    pilot
      ? "Since a pilot's runs never enter an analysis, this report gives only the descriptive tables: no paired analysis and no p-value. It adds the verdicts that changed when a run was graded again, which the pilot measures (ADR 0015)."
      : "The report applies the analysis that ADR 0017 fixes for study 1 (ADR 0002, rule 1): the primary test and its adjustment, the label of every other analysis, and which runs enter. It makes no choice of its own: the options below are those of the study's settings file or of the flags that it was given. The tables by condition, stratum, shared definition and task, and those after cost and time, are descriptive, with no test (ADR 0017, decision 8).",
    '',
    '## Options',
    '',
    repetitions === null
      ? '- **Runs planned per task and condition:** none given, so the outcome of a task reads the runs that count, however many there are.'
      : `- **Runs planned per task and condition:** ${String(repetitions)}. A task with fewer runs that count under a condition is incomplete there${pilot ? '' : ', and leaves the paired analyses'}.`,
    ...(pilot
      ? []
      : [
          `- **Strata in the paired analyses:** ${strata.map((stratum) => `\`${stratum}\``).join(', ')}.`,
        ]),
    otherModel === 'count'
      ? '- **Runs that a model other than the one asked for answered:** they count.'
      : '- **Runs that a model other than the one asked for answered:** they do not count.',
    ...(pilot || costCapUsd === null
      ? []
      : [
          `- **Cost cap of a run:** ${costCapUsd.toFixed(2)} USD, which the sensitivity analysis of cost gives to the runs that report no cost.`,
        ]),
    '',
    '## Versions',
    '',
    `- **Claude Code:** ${distinct(study.latest, (record) => [record.versions.claudeCode])}`,
    `- **Model asked for:** ${distinct(study.latest, (record) => [record.versions.model])}`,
    `- **Effort:** ${distinct(study.latest, (record) => [record.versions.effort])}`,
    `- **Node:** ${distinct(study.latest, (record) => [record.versions.node])}`,
    `- **Chromium:** ${distinct(study.latest, (record) => [record.versions.chromium])}`,
    `- **MCP servers:** ${distinct(study.latest, (record) =>
      Object.entries(record.versions.mcpServers).map(([server, version]) => `${server} ${version}`),
    )}`,
  ];
}

function byCondition(study: Study): string[] {
  const rows = conditionRows(study).map((row) => [
    row.condition,
    String(row.runs),
    String(row.counted),
    share(row.fixed, row.counted),
    ...INFRASTRUCTURE_FAILURES.map((type) => String(row.failures[type])),
    String(row.otherModel),
    medianOf(row.costUsd, usd),
    totalOf(row.costUsd),
    medianOf(row.wallMs, seconds),
    medianOf(row.turns, String),
  ]);
  const endings = endingRows(study).map((row) => [
    row.condition,
    String(row.counted),
    String(row.timeLimit),
    String(row.costLimit),
    String(row.refusals),
    String(row.safetyStops),
    String(row.permissionDenials),
    String(row.apiRetries),
  ]);
  return [
    '',
    '## Runs by condition',
    '',
    'Fixed is out of the runs that count. The failures are the runs whose last record is still an infrastructure failure, by type; the table of attempts counts every attempt. The cost, the wall time and the turns are of the runs that count, and the cost is the equivalent cost that Claude Code computes at list price, not money spent.',
    '',
    table(
      [
        'Condition',
        'Runs',
        'Runs that count',
        'Fixed',
        ...INFRASTRUCTURE_FAILURES.map((type) => FAILURE_HEADERS[type]),
        'Answered by another model',
        'Median cost',
        'Total cost',
        'Median wall time',
        'Median turns',
      ],
      rows,
    ),
    '',
    '## How the runs ended',
    '',
    'Of the runs that count. A run that reached its time or cost limit, or that the model ended with a refusal, counts as not fixed (ADR 0015).',
    '',
    table(
      [
        'Condition',
        'Runs that count',
        'Time limit',
        'Cost limit',
        'Refusals',
        'Runs with a safety stop',
        'Denied calls',
        'API retries',
      ],
      endings,
    ),
  ];
}

function groupTable(study: Study, label: string, rows: readonly GroupRow[]): string {
  return table(
    [
      label,
      'Tasks',
      ...study.conditions.flatMap((condition) => [
        `${condition}: runs fixed`,
        `${condition}: tasks fixed`,
      ]),
    ],
    rows.map((row) => [
      `\`${row.group}\``,
      String(row.tasks),
      ...study.conditions.flatMap((condition) => {
        const cell = row.cells.get(condition);
        return cell === undefined
          ? ['none', 'none']
          : [share(cell.fixed, cell.counted), share(cell.fixedTasks, cell.decided)];
      }),
    ]),
  );
}

function byGroup(study: Study): string[] {
  return [
    '',
    '## By stratum',
    '',
    'Runs fixed out of the runs that count, and tasks fixed by the majority of their runs out of the tasks whose majority is decided; the table by task gives the outcome of each.',
    '',
    groupTable(
      study,
      'Stratum',
      groupRows(study, (task) => task.stratum, STRATUM_ORDER),
    ),
    '',
    "## By what the hidden test shares with this project's server",
    '',
    "The same counts, by what a task's hidden test shares with the server of condition B: a definition, such as what counts as visible focus, or the version of axe-core. Through it, B can tell the agent what the grader checks, and the report gives each group apart (ADR 0011, decision 10). C pins the same version of axe-core as B, so that advantage is shared by both servers (ADR 0017, decision 8).",
    '',
    groupTable(study, 'Shares', groupRows(study, sharedGroup, SHARED_GROUPS)),
  ];
}

function taskCell(cell: TaskCell): string {
  const notes = [
    ...(cell.failures > 0 ? [`${String(cell.failures)} failed`] : []),
    ...(cell.otherModel > 0 ? [`${String(cell.otherModel)} by another model`] : []),
  ];
  const outcome =
    cell.counted === 0
      ? MAJORITY_WORDS[cell.majority]
      : `${String(cell.fixed)}/${String(cell.counted)} ${MAJORITY_WORDS[cell.majority]}`;
  return notes.length === 0 ? outcome : `${outcome} (${notes.join(', ')})`;
}

function byTask(study: Study): string[] {
  return [
    '',
    '## By task',
    '',
    'Each cell gives the runs that fixed the task out of the runs that count, then its outcome: fixed or not fixed by a strict majority of those runs, a tie, incomplete when fewer runs count than planned, or none when no run counts. The runs that do not count follow in parentheses: failed, for an infrastructure failure, or by another model, when the options leave those out.',
    '',
    table(
      ['Task', 'Stratum', 'Shares', ...study.conditions],
      study.tasks.map((task) => [
        `\`${task.id}\``,
        `\`${task.stratum}\``,
        sharedGroup(task),
        ...study.conditions.map((condition) => taskCell(study.cell(task.id, condition))),
      ]),
    ),
  ];
}

/** The report of `study` as Markdown, before Prettier aligns its tables. */
export function renderReport(study: Study): string {
  if (study.name === null) return '# Report\n\nThe results file holds no runs.\n';
  const lines = [
    ...heading(study),
    ...introduction(study),
    ...byCondition(study),
    ...byGroup(study),
    ...byTask(study),
    // A pilot's runs never enter an analysis (ADR 0002, rule 5), so its report tests nothing.
    ...(study.mode === 'pilot' ? [] : [...pairedSection(study), ...costSection(study)]),
    ...runSections(study),
  ];
  return `${lines.join('\n')}\n`;
}
