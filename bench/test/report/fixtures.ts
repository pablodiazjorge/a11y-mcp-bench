// A small study made by hand for the tests of the report, with every number of its reference
// report worked out on paper: four tasks, three conditions and three repetitions each, with an
// attempt repeated after the usage limit, a grade repeated after the grader failed, two runs whose
// last record is still a failure, a run cut by the time limit, a refusal, a run that another model
// answered and a mark of isolation.

import { STRATUM_ORDER, type ReportOptions, type ReportTask } from '../../src/report/outcomes.ts';
import { NO_BYTES_SHA256, type Condition, type RunRecord } from '../../src/runs/record.ts';
import { grade, record, session, sessionResult } from '../runs/fixtures.ts';

type Grade = NonNullable<RunRecord['grade']>;
type Parts = Grade['parts'];

/** The ground truth of the tests: four study tasks and one pilot task. */
export const GROUND_TRUTH = {
  format: 1,
  counts: {},
  tasks: [
    { id: 'alt-text', kind: 'study', stratum: 'axe-core', share: [false, true] },
    { id: 'focus-ring', kind: 'study', stratum: 'keyboard-and-focus', share: [true, false] },
    { id: 'tab-order', kind: 'study', stratum: 'keyboard-and-focus', share: [false, false] },
    { id: 'label-control', kind: 'study', stratum: 'control', share: [false, false] },
    { id: 'pilot-heading', kind: 'pilot', stratum: 'control', share: [false, false] },
  ].map(({ share: [definition, axeCore], ...task }) => ({
    ...task,
    route: '/catalog',
    sharedWithServer: { definition, axeCore },
  })),
};

export const GROUND_TRUTH_TEXT = `${JSON.stringify(GROUND_TRUTH, null, 2)}\n`;

/**
 * Options that leave out no run that counts, for the tests of each table and analysis: no number
 * of runs planned, every stratum, a run that another model answered counts, and the cost cap of
 * the study's runs.
 */
export const EVERY_RUN: ReportOptions = {
  repetitions: null,
  pairedStrata: STRATUM_ORDER,
  otherModel: 'count',
  costCapUsd: 5,
};

/**
 * The options of the reference report, as the settings file of the study made by hand would fix
 * them: every stratum in the paired analyses but the controls, as ADR 0017 asks.
 */
export const STUDY_OPTIONS: ReportOptions = {
  repetitions: 3,
  pairedStrata: ['angular-context', 'keyboard-and-focus', 'axe-core'],
  otherModel: 'count',
  costCapUsd: 5,
};

/** The same options as flags of `npm run report`. */
export const STUDY_FLAGS = [
  '--repetitions',
  '3',
  '--strata',
  STUDY_OPTIONS.pairedStrata.join(','),
  '--other-model',
  'count',
  '--cost-cap',
  '5',
];

const COST: Readonly<Record<Condition, number>> = { A: 0.2, B: 0.4, C: 0.3 };

const ALL_PASSED: Parts = {
  expectedFailures: 'passed',
  regressions: 'passed',
  build: 'passed',
  unitTests: 'passed',
  lint: 'passed',
};

/** What a run changes from a graded run of its condition that fixed its task. */
interface Run {
  readonly fixed?: boolean;
  readonly parts?: Partial<Parts>;
  readonly grade?: Partial<Grade>;
  readonly session?: Partial<NonNullable<RunRecord['agent']>>;
  readonly record?: Partial<RunRecord>;
}

/** A run whose change git could not read: not fixed, with no part run and its app saved instead. */
export function unreadableRun(
  task: string,
  condition: Condition,
  repetition: number,
  agent: Partial<NonNullable<RunRecord['agent']>> = {},
): RunRecord {
  const notRun = 'not-run' as const;
  return run(task, condition, repetition, {
    fixed: false,
    parts: {
      expectedFailures: notRun,
      regressions: notRun,
      build: notRun,
      unitTests: notRun,
      lint: notRun,
    },
    grade: { unreadable: true, diffSha256: NO_BYTES_SHA256 },
    session: agent,
  });
}

/** The record of `task` under `condition`, at `repetition`, as `run` describes it. */
export function run(
  task: string,
  condition: Condition,
  repetition: number,
  {
    fixed = true,
    parts = {},
    grade: graded = {},
    session: agent = {},
    record: rest = {},
  }: Run = {},
): RunRecord {
  const notFixed: Partial<Parts> = fixed ? {} : { expectedFailures: 'failed' };
  return record({
    task,
    stratum: GROUND_TRUTH.tasks.find(({ id }) => id === task)?.stratum as RunRecord['stratum'],
    condition,
    repetition,
    order: { seed: 1209, position: repetition },
    agent: session({ result: sessionResult({ costUsd: COST[condition] }), ...agent }, condition),
    grade: grade({ fixed, parts: { ...ALL_PASSED, ...notFixed, ...parts }, ...graded }),
    ...rest,
  });
}

/** Whether each repetition fixed the task, for the runs with nothing else to note. */
const PLAIN: Readonly<Record<string, Readonly<Record<Condition, readonly boolean[]>>>> = {
  'alt-text': { A: [true, false, false], B: [true, true, true], C: [true, true, false] },
  'focus-ring': { A: [false, false, false], B: [true, true, false], C: [false, false, true] },
  'tab-order': { A: [true, false, true], B: [true, true], C: [true, false] },
  'label-control': { A: [true, true, true], B: [true, true, false], C: [true, true, true] },
};

/** The runs that note something, by task, condition and repetition. */
function special(task: string, condition: Condition, repetition: number, fixed: boolean): Run {
  const key = `${task}/${condition}/${String(repetition)}`;
  const runs: Record<string, Run> = {
    // The build failed, so the hidden suite did not run.
    'focus-ring/A/1': {
      parts: { expectedFailures: 'not-run', regressions: 'not-run', build: 'failed' },
    },
    'label-control/A/1': { grade: { outsideSrc: ['angular.json'] } },
    'alt-text/B/1': {
      session: {
        toolCalls: {
          Read: 9,
          'mcp__wcag-evidence-mcp__audit_route': 3,
          'mcp__wcag-evidence-mcp__explain_criterion': 2,
        },
      },
    },
    'alt-text/B/2': {
      session: {
        servedModels: ['claude-sonnet-5-5', 'claude-haiku-5-5'],
        result: sessionResult({
          costUsd: COST.B,
          modelUsage: {
            'claude-haiku-5-5': {
              inputTokens: 10,
              outputTokens: 100,
              cacheCreationInputTokens: 0,
              cacheReadInputTokens: 0,
              costUsd: 0.01,
            },
            'claude-sonnet-5-5': {
              inputTokens: 40,
              outputTokens: 6_100,
              cacheCreationInputTokens: 52_000,
              cacheReadInputTokens: 910_000,
              costUsd: 0.39,
            },
          },
        }),
      },
    },
    'focus-ring/B/1': { session: { toolCalls: { Read: 12, Edit: 1 } } },
    // Cut by the time limit: no `result` event, and not fixed whatever its parts say.
    'focus-ring/B/3': {
      session: { wallMs: 1_800_000, exitCode: null, limit: 'time', result: null },
    },
    // The model refused: every part passed and the run counts as not fixed.
    'label-control/B/3': {
      parts: { expectedFailures: 'passed' },
      grade: { restored: ['src/app/app.spec.ts'] },
      session: { result: sessionResult({ costUsd: COST.B, stopReason: 'refusal' }) },
    },
    'alt-text/C/1': { session: { isolationFlags: [{ kind: 'path', event: 12 }] } },
    'alt-text/C/3': { parts: { expectedFailures: 'passed', regressions: 'failed' } },
  };
  return { fixed, ...runs[key] };
}

/** A session that failed before its first tool call: no `init` event and no result. */
function failedSession(): Partial<NonNullable<RunRecord['agent']>> {
  return { mcpServers: null, servedModels: [], toolCalls: {}, result: null, exitCode: 1 };
}

/**
 * Every record of the study, as its results file holds them, earlier attempts and grades
 * included, with the conditions interleaved.
 */
export function studyRecords(): RunRecord[] {
  const records: RunRecord[] = [];
  // Attempt 1 of tab-order, A, repetition 3: the usage limit cut it; attempt 2 fixed the task.
  records.push(
    run('tab-order', 'A', 3, {
      record: {
        infrastructureFailure: { type: 'usage-limit', detail: 'the five-hour limit ran out' },
        grade: null,
      },
    }),
  );
  // The grader failed on alt-text, A, repetition 1; a new grade of the same attempt fixed it.
  records.push(
    run('alt-text', 'A', 1, {
      record: {
        infrastructureFailure: { type: 'grader', detail: 'Chromium did not start' },
        grade: null,
      },
    }),
  );
  for (const repetition of [1, 2, 3]) {
    for (const [task, byCondition] of Object.entries(PLAIN)) {
      for (const condition of ['A', 'B', 'C'] as const) {
        const fixed = byCondition[condition][repetition - 1];
        if (fixed !== undefined) {
          const attempt = task === 'tab-order' && condition === 'A' && repetition === 3 ? 2 : 1;
          const base = special(task, condition, repetition, fixed);
          records.push(
            run(task, condition, repetition, {
              ...base,
              record: { ...base.record, attempt },
            }),
          );
        }
      }
    }
  }
  // The last record of tab-order, B, repetition 3, and of tab-order, C, repetition 3, are failures.
  records.push(
    run('tab-order', 'B', 3, {
      session: failedSession(),
      record: {
        infrastructureFailure: { type: 'session', detail: 'no init event' },
        grade: null,
      },
    }),
    run('tab-order', 'C', 3, {
      record: {
        infrastructureFailure: { type: 'grader', detail: 'the clean app failed its hidden suite' },
        grade: null,
      },
    }),
  );
  return records;
}

/**
 * `count` study tasks of the axe-core stratum, named t1, t2 and so on, for the tests that need
 * more tasks than the study made by hand.
 */
export function axeTasks(count: number): ReportTask[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `t${String(index + 1)}`,
    kind: 'study',
    stratum: 'axe-core',
    sharedWithServer: { definition: false, axeCore: false },
  }));
}

/** One run of each of `count` such tasks under `conditions`: B fixes each, A and C none. */
export function axeRecords(count: number, conditions: readonly Condition[]): RunRecord[] {
  return axeTasks(count).flatMap(({ id }) =>
    conditions.map((condition) =>
      run(id, condition, 1, { fixed: condition === 'B', record: { stratum: 'axe-core' } }),
    ),
  );
}
