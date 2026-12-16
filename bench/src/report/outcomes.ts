// What the report reads from a results file: the last record of each run, checked against the
// ground truth of the defects, and each task's outcome under each condition. The report adds no
// rule of its own (ADR 0015): what the preregistration fixes, such as the runs planned per task,
// comes in as an option, from the study's settings file or from flags (ADR 0017, decision 12),
// and the report prints the options that it used.

import * as z from 'zod';
import { FORMAT } from '../defects/ground-truth.ts';
import { defectId, PLAN, STRATA, type Stratum } from '../defects/schema.ts';
import { CONDITIONS, type Condition, type RunRecord } from '../runs/record.ts';
import { latestRuns } from '../runs/store.ts';

/** The strata in the order of the plan, as `ground-truth.json` counts them. */
export const STRATUM_ORDER = Object.keys(PLAN.target) as Stratum[];

/** What the report reads of each task of `ground-truth.json`; it ignores the other fields. */
const groundTruthSchema = z.object({
  format: z.literal(FORMAT),
  tasks: z.array(
    z.object({
      id: defectId,
      kind: z.enum(['study', 'pilot']),
      stratum: z.enum(STRATA),
      sharedWithServer: z.strictObject({ definition: z.boolean(), axeCore: z.boolean() }),
    }),
  ),
});

/** A task of the ground truth, as the report reads it. */
export type ReportTask = z.infer<typeof groundTruthSchema>['tasks'][number];

/** The tasks of the ground truth in `text`, the content of `ground-truth.json`. */
export function parseGroundTruth(text: string): ReportTask[] {
  const parsed = groundTruthSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`not a ground truth of format ${String(FORMAT)}: ${issues.join('; ')}`);
  }
  return parsed.data.tasks;
}

/** Whether a run that another model answered counts: the two choices of `otherModel`. */
export const OTHER_MODEL = ['count', 'leave-out'] as const;

/**
 * The choices that the preregistration makes and the report does not. Each analysis reads them,
 * and the report prints them.
 */
export interface ReportOptions {
  /**
   * The runs planned per task and condition. A task with fewer runs that count in a condition is
   * incomplete there and leaves the paired analyses, as ADR 0015 proposes. Null when no number is
   * given: a task's outcome then reads the runs that count, however many there are.
   */
  readonly repetitions: number | null;
  /**
   * The strata whose tasks enter the paired analyses: ADR 0011 keeps the controls out of the
   * primary one.
   */
  readonly pairedStrata: readonly Stratum[];
  /**
   * Whether a run that a model other than the one asked for answered still counts: ADR 0014 marks
   * such a run and leaves to the preregistration how it counts.
   */
  readonly otherModel: (typeof OTHER_MODEL)[number];
  /**
   * The cost cap of a run, in USD, the `maxBudgetUsd` of the settings file: the sensitivity
   * analysis of cost gives it to the runs that report no cost (ADR 0017, decision 8). Null in a
   * pilot's report, which has no analysis of cost.
   */
  readonly costCapUsd: number | null;
}

/**
 * The options of a pilot's report when none is given: no number of runs planned, every stratum,
 * a run that another model answered counts, and no cost cap. A pilot tests nothing (ADR 0002,
 * rule 5), so they decide no analysis. A study's report has no default: its options are its
 * preregistration's.
 */
export const PILOT_OPTIONS: ReportOptions = {
  repetitions: null,
  pairedStrata: STRATUM_ORDER,
  otherModel: 'count',
  costCapUsd: null,
};

/**
 * A model's id without the date of its snapshot: `claude-sonnet-5-5-20261101` and
 * `claude-sonnet-5-5` name the same model. `MODEL_ID` in `record.ts` checks that an id is full,
 * not an alias, and says nothing of its date, so it cannot strip one.
 */
export function baseModelId(id: string): string {
  return id.replace(/-\d{8}$/, '');
}

/** Whether two ids name the same model, with or without the date of its snapshot. */
export function sameModel(first: string, second: string): boolean {
  return baseModelId(first) === baseModelId(second);
}

/** Whether a model other than the one that the run asked for answered in its session. */
export function servedByAnotherModel(record: RunRecord): boolean {
  return (
    record.agent?.servedModels.some((model) => !sameModel(model, record.versions.model)) === true
  );
}

/**
 * Whether a run counts: its last record has no infrastructure failure, which is not a run of the
 * agent (ADR 0015), and, when the options leave them out, no other model answered.
 */
export function counts(record: RunRecord, options: ReportOptions): boolean {
  if (record.infrastructureFailure !== null) return false;
  return options.otherModel === 'count' || !servedByAnotherModel(record);
}

/**
 * The outcome of a task under a condition: `fixed` or `not-fixed` when a strict majority of its
 * runs that count fixed it or did not (ADR 0011, decision 3: at least 3 of 5); `tie` when exactly
 * half did; `incomplete` when fewer runs count than the options plan; `none` when no run counts.
 */
export type Majority = 'fixed' | 'not-fixed' | 'tie' | 'incomplete' | 'none';

/** The runs of one task under one condition, and its outcome. */
export interface TaskCell {
  /** The runs, by the last record of each. */
  readonly runs: number;
  readonly counted: number;
  /** The runs that count and fixed the task. */
  readonly fixed: number;
  /** The runs whose last record is an infrastructure failure. */
  readonly failures: number;
  /** The runs left out because another model answered. */
  readonly otherModel: number;
  readonly majority: Majority;
  /** Whether each run that counts fixed the task, by its repetition. */
  readonly byRepetition: ReadonlyMap<number, boolean>;
}

/** The outcome of `fixed` runs out of `counted`, with `repetitions` planned or null. */
export function majority(fixed: number, counted: number, repetitions: number | null): Majority {
  if (counted === 0) return 'none';
  if (repetitions !== null && counted < repetitions) return 'incomplete';
  if (2 * fixed > counted) return 'fixed';
  return 2 * fixed < counted ? 'not-fixed' : 'tie';
}

/** The runs of one study, ready for the tables of the report. */
export interface Study {
  /** The study's name, or null when the file holds no run. */
  readonly name: string | null;
  readonly mode: RunRecord['mode'] | null;
  /** Every record of the file, earlier attempts and grades included. */
  readonly records: readonly RunRecord[];
  /** The last record of each run. */
  readonly latest: readonly RunRecord[];
  /** The tasks of the ground truth of the file's mode, in their order there. */
  readonly tasks: readonly ReportTask[];
  /** The conditions with at least one run, in the order A, B, C. */
  readonly conditions: readonly Condition[];
  readonly options: ReportOptions;
  /** The cell of a task under a condition; a task with no run there has an empty cell. */
  readonly cell: (task: string, condition: Condition) => TaskCell;
}

function checkOptions(options: ReportOptions): void {
  const { repetitions, pairedStrata, costCapUsd } = options;
  if (repetitions !== null && (!Number.isInteger(repetitions) || repetitions < 1)) {
    throw new RangeError(
      `the runs planned per task must be a positive integer, not ${String(repetitions)}`,
    );
  }
  if (pairedStrata.length === 0 || new Set(pairedStrata).size !== pairedStrata.length) {
    throw new RangeError(
      `the paired strata must be one or more, each once: ${pairedStrata.join(', ')}`,
    );
  }
  if (costCapUsd !== null && !(Number.isFinite(costCapUsd) && costCapUsd > 0)) {
    throw new RangeError(
      `the cost cap must be a positive number of USD, not ${String(costCapUsd)}`,
    );
  }
}

/**
 * The study of `records`, every record of one results file, with the tasks of `groundTruth`. It
 * throws when a run names a task that the ground truth does not hold, holds as another kind, or
 * puts in another stratum, and when a run's repetition passes the runs planned: the report cannot
 * choose between the file and the ground truth.
 */
export function readStudy(
  records: readonly RunRecord[],
  groundTruth: readonly ReportTask[],
  options: ReportOptions,
): Study {
  checkOptions(options);
  const latest = latestRuns(records);
  const [first] = latest;
  const mode = first?.mode ?? null;
  const known = new Map(groundTruth.map((task) => [task.id, task]));
  for (const record of latest) {
    const task = known.get(record.task);
    const run = `${record.task} (${record.condition}, repetition ${String(record.repetition)})`;
    if (task === undefined) throw new Error(`${run}: the ground truth has no task ${record.task}`);
    if (task.kind !== record.mode) {
      throw new Error(`${run}: a ${task.kind} task in a file of ${record.mode} runs`);
    }
    if (task.stratum !== record.stratum) {
      throw new Error(
        `${run}: stratum ${record.stratum}, where the ground truth says ${task.stratum}`,
      );
    }
    if (options.repetitions !== null && record.repetition > options.repetitions) {
      throw new Error(`${run}: more than the ${String(options.repetitions)} runs planned`);
    }
  }
  const cells = new Map<string, TaskCell>();
  const empty = (): TaskCell => ({
    runs: 0,
    counted: 0,
    fixed: 0,
    failures: 0,
    otherModel: 0,
    majority: 'none',
    byRepetition: new Map(),
  });
  const grouped = Map.groupBy(latest, (record) => `${record.task}/${record.condition}`);
  for (const [key, runs] of grouped) {
    const byRepetition = new Map<number, boolean>();
    let failures = 0;
    let otherModel = 0;
    for (const record of runs) {
      if (record.infrastructureFailure !== null) failures++;
      else if (!counts(record, options)) otherModel++;
      else byRepetition.set(record.repetition, record.grade?.fixed === true);
    }
    const fixed = [...byRepetition.values()].filter(Boolean).length;
    cells.set(key, {
      runs: runs.length,
      counted: byRepetition.size,
      fixed,
      failures,
      otherModel,
      majority: majority(fixed, byRepetition.size, options.repetitions),
      byRepetition,
    });
  }
  return {
    name: first?.study ?? null,
    mode,
    records,
    latest,
    tasks: groundTruth.filter((task) => task.kind === mode),
    conditions: CONDITIONS.filter((condition) =>
      latest.some((record) => record.condition === condition),
    ),
    options,
    cell: (task, condition) => cells.get(`${task}/${condition}`) ?? empty(),
  };
}
