// The sections of the report on what the runs did besides their outcome: the grade by part, the
// use of the MCP servers, the models that answered, every attempt, the verdicts that a new grade
// changed (in a pilot's report) and the marks of isolation.

import { table } from '../power-markdown.ts';
import { INFRASTRUCTURE_FAILURES, type RunRecord } from '../runs/record.ts';
import type { Study } from './outcomes.ts';
import { FAILURE_HEADERS, runName, share, totalOf } from './format.ts';
import {
  attemptRows,
  flaggedRuns,
  modelUse,
  PART_NAMES,
  partsRows,
  regrades,
  serverUse,
  type PartName,
} from './tables.ts';

const PART_HEADERS: Readonly<Record<PartName, string>> = {
  expectedFailures: "Defect's tests",
  regressions: 'Regressions',
  build: 'Build',
  unitTests: 'Unit tests',
  lint: 'Lint',
};

function grades(study: Study): string[] {
  const rows = partsRows(study).map((row) => [
    row.condition,
    String(row.graded),
    ...PART_NAMES.map((part) => {
      const { passed, failed, 'not-run': notRun } = row.parts[part];
      return `${String(passed)} / ${String(failed)} / ${String(notRun)}`;
    }),
    String(row.restored),
    String(row.outsideSrc),
  ]);
  return [
    '',
    '## Grade by part',
    '',
    'Of the runs that count, every one of them graded. Each part gives the runs where it passed, failed or did not run, such as the hidden suite of an app that does not build. A run is fixed only when every part passed (ADR 0015). The last two columns count the runs in which the grader put back a protected file that the agent changed, such as a unit test, and those in which the agent changed a file outside `src/`.',
    '',
    table(
      [
        'Condition',
        'Graded',
        ...PART_NAMES.map((part) => `${PART_HEADERS[part]} (passed / failed / not run)`),
        'Protected file put back',
        'Changed outside `src/`',
      ],
      rows,
    ),
  ];
}

function servers(study: Study): string[] {
  const { servers, tools } = serverUse(study);
  const lines = ['', '## MCP servers', ''];
  if (servers.length === 0) return [...lines, 'No run of a condition with an MCP server.'];
  return [
    ...lines,
    'Of the runs that count under each condition with an MCP server; A has none. A tool of a server is named `mcp__<server>__<tool>`.',
    '',
    table(
      [
        'Condition',
        'Server',
        'Runs that count',
        'Runs that called it',
        'Calls',
        'Median calls per run',
      ],
      servers.map((row) => [
        row.condition,
        `\`${row.server}\``,
        String(row.counted),
        share(row.runsCalling, row.counted),
        String(row.calls),
        row.counted === 0 ? 'n/a' : String(row.medianCalls),
      ]),
    ),
    '',
    ...(tools.length === 0
      ? ['No run that counts called a tool of its server.']
      : [
          table(
            ['Condition', 'Tool', 'Calls', 'Runs that called it'],
            tools.map((row) => [
              row.condition,
              `\`${row.tool}\``,
              String(row.calls),
              String(row.runs),
            ]),
          ),
        ]),
  ];
}

function models(study: Study): string[] {
  const { models: rows, otherModel } = modelUse(study);
  return [
    '',
    '## Models',
    '',
    'Every run with a session, by its last record: the model that it asked for, each model that answered in its messages, and each model in its cost by model, which also counts compaction. A model is the one asked for when their ids match without the date of a snapshot, such as `-20261101`. A run that a model other than the one asked for answered is marked, and the options say whether it counts (ADR 0014; ADR 0017, decision 6).',
    '',
    table(
      ['Condition', 'Model', 'Asked for', 'Answered in runs', 'In the cost of runs'],
      rows.map((row) => [
        row.condition,
        `\`${row.model}\``,
        row.asked ? 'yes' : 'no',
        String(row.answered),
        String(row.inUsage),
      ]),
    ),
    '',
    ...(otherModel.length === 0
      ? ['No run was answered by a model other than the one asked for.']
      : [
          'Runs that a model other than the one asked for answered:',
          '',
          ...otherModel.map(
            ({ record, models: others, counts }) =>
              `- ${runName(record)}: ${others.map((model) => `\`${model}\``).join(', ')}; ${counts ? 'it counts' : 'it does not count'}.`,
          ),
        ]),
  ];
}

function attempts(study: Study): string[] {
  return [
    '',
    '## Attempts',
    '',
    'Every attempt of every run, from every record of the file: the runner attempts a run again after an infrastructure failure, and an attempt graded again has a new record. The failures are those of every record, a grade that failed and was done again included, and the cost is that of every attempt, those cut by the usage limit included (ADR 0015).',
    '',
    table(
      [
        'Condition',
        'Runs',
        'Attempts',
        'Runs attempted again',
        'Grades again',
        ...INFRASTRUCTURE_FAILURES.map((type) => FAILURE_HEADERS[type]),
        'Cost of every attempt',
      ],
      attemptRows(study).map((row) => [
        row.condition,
        String(row.runs),
        String(row.attempts),
        String(row.repeated),
        String(row.regrades),
        ...INFRASTRUCTURE_FAILURES.map((type) => String(row.failures[type])),
        totalOf(row.costUsd),
      ]),
    ),
  ];
}

/** What `record` marks for a person to review. */
function marks(record: RunRecord): string[] {
  return [
    ...(record.agent?.isolationFlags ?? []).map(
      ({ kind, event }) => `${kind} at event ${String(event)}`,
    ),
    ...(record.grade?.unreadable === true
      ? ['a change that git could not read, whose app is saved in place of the diff']
      : []),
  ];
}

function flagged(study: Study): string[] {
  const runs = flaggedRuns(study);
  return [
    '',
    '## Runs flagged for review',
    '',
    ...(runs.length === 0
      ? [
          'No run marks a path outside its folder, a command, an access to the network or a change that git could not read.',
        ]
      : [
          "Runs whose last record marks something for a person to review: a path outside the run's folder, a command or an access to the network, by the index of the event in the run's raw events, or a change that git could not read, whose app is saved in place of the diff:",
          '',
          ...runs.map((record) => `- ${runName(record)}: ${marks(record).join(', ')}.`),
        ]),
  ];
}

function verdict(fixed: boolean): string {
  return fixed ? 'fixed' : 'not fixed';
}

/** The attempts of a pilot graded more than once, and those whose verdict changed. */
function gradesAgain(study: Study): string[] {
  const { regraded, changed } = regrades(study);
  const lines = [
    '',
    '## Verdicts graded again',
    '',
    'ADR 0015 grades every run of a pilot twice, from its saved diff, to see whether a verdict changes by chance; if one does, the preregistration adds a rule for tests that pass or fail by chance. A new attempt is a new run of the agent, so only the grades of one attempt are compared.',
    '',
  ];
  if (regraded === 0) return [...lines, 'No attempt was graded more than once.'];
  if (changed.length === 0) {
    return [
      ...lines,
      `Of the ${String(regraded)} attempts graded more than once, none changed its verdict.`,
    ];
  }
  return [
    ...lines,
    `Of the ${String(regraded)} attempts graded more than once, ${String(changed.length)} changed verdict:`,
    '',
    table(
      ['Run', 'Attempt', 'Earlier verdicts', 'Last verdict'],
      changed.map(({ record, earlier, last }) => [
        runName(record),
        String(record.attempt),
        earlier.map(verdict).join(', '),
        verdict(last),
      ]),
    ),
  ];
}

/** The sections of `study` on what its runs did. */
export function runSections(study: Study): string[] {
  return [
    ...grades(study),
    ...servers(study),
    ...models(study),
    ...attempts(study),
    ...(study.mode === 'pilot' ? gradesAgain(study) : []),
    ...flagged(study),
  ];
}
