// The descriptive tables of the report, as data: each function reads a study (`outcomes.ts`) and
// returns the rows of one table, which `markdown.ts` renders. They count and take medians; the
// tests of the paired analyses are in `paired.ts`.

import {
  CONDITION_SERVERS,
  INFRASTRUCTURE_FAILURES,
  PART_RESULTS,
  runKey,
  type Condition,
  type RunRecord,
} from '../runs/record.ts';
import { median } from '../stats.ts';
import {
  counts,
  sameModel,
  servedByAnotherModel,
  type ReportTask,
  type Study,
} from './outcomes.ts';

export type FailureType = (typeof INFRASTRUCTURE_FAILURES)[number];
type PartResult = (typeof PART_RESULTS)[number];
type Parts = NonNullable<RunRecord['grade']>['parts'];
export type PartName = keyof Parts;

/** The parts of the grade, in the order of ADR 0015. */
export const PART_NAMES: readonly PartName[] = [
  'expectedFailures',
  'regressions',
  'build',
  'unitTests',
  'lint',
];

/** Values of which some may be unknown: how many are known, their median and their sum. */
export interface Summary {
  readonly known: number;
  readonly unknown: number;
  /** NaN when none is known. */
  readonly median: number;
  readonly total: number;
}

export function summarize(values: readonly (number | null)[]): Summary {
  const known = values.filter((value) => value !== null);
  return {
    known: known.length,
    unknown: values.length - known.length,
    median: median(known),
    total: known.reduce((sum, value) => sum + value, 0),
  };
}

/** The records of `condition` among `records`. */
function of(records: readonly RunRecord[], condition: Condition): RunRecord[] {
  return records.filter((record) => record.condition === condition);
}

/** A run that counts, with its session and its grade. */
interface CountedRun {
  readonly agent: NonNullable<RunRecord['agent']>;
  readonly grade: NonNullable<RunRecord['grade']>;
}

/**
 * The runs of `study` under `condition` that count. The schema gives every run with no
 * infrastructure failure a session and a grade, so none is dropped here.
 */
function counted(study: Study, condition: Condition): CountedRun[] {
  return of(study.latest, condition).flatMap((record) => {
    const { agent, grade } = record;
    return counts(record, study.options) && agent !== null && grade !== null
      ? [{ agent, grade }]
      : [];
  });
}

function failureCounts(records: readonly RunRecord[]): Record<FailureType, number> {
  return Object.fromEntries(
    INFRASTRUCTURE_FAILURES.map((type) => [
      type,
      records.filter((record) => record.infrastructureFailure?.type === type).length,
    ]),
  ) as Record<FailureType, number>;
}

/** The runs of one condition: how many, how many count and fixed the task, and what they cost. */
export interface ConditionRow {
  readonly condition: Condition;
  readonly runs: number;
  readonly counted: number;
  readonly fixed: number;
  /** The runs whose last record is an infrastructure failure, by type. */
  readonly failures: Readonly<Record<FailureType, number>>;
  /** The runs that another model answered, whether they count or not. */
  readonly otherModel: number;
  /** Of the runs that count: the equivalent cost in USD, the wall time in ms and the turns. */
  readonly costUsd: Summary;
  readonly wallMs: Summary;
  readonly turns: Summary;
}

export function conditionRows(study: Study): ConditionRow[] {
  return study.conditions.map((condition) => {
    const runs = of(study.latest, condition);
    const valid = counted(study, condition);
    return {
      condition,
      runs: runs.length,
      counted: valid.length,
      fixed: valid.filter(({ grade }) => grade.fixed).length,
      failures: failureCounts(runs),
      otherModel: runs.filter(servedByAnotherModel).length,
      costUsd: summarize(valid.map(({ agent }) => agent.result?.costUsd ?? null)),
      wallMs: summarize(valid.map(({ agent }) => agent.wallMs)),
      turns: summarize(valid.map(({ agent }) => agent.result?.turns ?? null)),
    };
  });
}

/** How the runs of one condition that count ended: the limits, refusals and denials. */
export interface EndingRow {
  readonly condition: Condition;
  readonly counted: number;
  readonly timeLimit: number;
  readonly costLimit: number;
  /** Runs whose model ended them with a refusal. */
  readonly refusals: number;
  /** Runs with at least one response that the safety classifier cut off. */
  readonly safetyStops: number;
  /** Calls that the permission rules denied, over every run. */
  readonly permissionDenials: number;
  /** Retries of a call to the API, over every run. */
  readonly apiRetries: number;
}

function sumOf(record: Readonly<Record<string, number>>): number {
  return Object.values(record).reduce((sum, value) => sum + value, 0);
}

export function endingRows(study: Study): EndingRow[] {
  return study.conditions.map((condition) => {
    const valid = counted(study, condition);
    const agents = valid.map(({ agent }) => agent);
    return {
      condition,
      counted: valid.length,
      timeLimit: agents.filter((agent) => agent.limit === 'time').length,
      costLimit: agents.filter((agent) => agent.limit === 'cost').length,
      refusals: agents.filter((agent) => agent.result?.stopReason === 'refusal').length,
      safetyStops: agents.filter((agent) => (agent.result?.safetyStops ?? 0) > 0).length,
      permissionDenials: agents.reduce((sum, agent) => sum + sumOf(agent.permissionDenials), 0),
      apiRetries: agents.reduce((sum, agent) => sum + sumOf(agent.apiRetries), 0),
    };
  });
}

/** The runs and the tasks of one group of tasks under one condition. */
export interface GroupCell {
  readonly counted: number;
  readonly fixed: number;
  /** The tasks whose majority is decided, fixed or not fixed. */
  readonly decided: number;
  readonly fixedTasks: number;
}

export interface GroupRow {
  readonly group: string;
  readonly tasks: number;
  readonly cells: ReadonlyMap<Condition, GroupCell>;
}

/**
 * The tasks of `study` grouped by `groupOf`, a row per group of `groups` that holds a task, in that
 * order: by stratum, or by what a task's hidden test shares with this project's server.
 */
export function groupRows(
  study: Study,
  groupOf: (task: ReportTask) => string,
  groups: readonly string[],
): GroupRow[] {
  return groups.flatMap((group) => {
    const tasks = study.tasks.filter((task) => groupOf(task) === group);
    if (tasks.length === 0) return [];
    const cells = new Map(
      study.conditions.map((condition) => {
        const of = tasks.map(({ id }) => study.cell(id, condition));
        const cell: GroupCell = {
          counted: of.reduce((sum, { counted }) => sum + counted, 0),
          fixed: of.reduce((sum, { fixed }) => sum + fixed, 0),
          decided: of.filter(({ majority }) => majority === 'fixed' || majority === 'not-fixed')
            .length,
          fixedTasks: of.filter(({ majority }) => majority === 'fixed').length,
        };
        return [condition, cell] as const;
      }),
    );
    return [{ group, tasks: tasks.length, cells }];
  });
}

/**
 * What a task's hidden test shares with this project's server (ADR 0011, decision 10): a
 * definition, such as what counts as visible focus, the version of axe-core, both or neither. The
 * report gives each group apart and merges none.
 */
export const SHARED_GROUPS = [
  'a definition and axe-core',
  'a definition',
  'axe-core',
  'neither',
] as const;

export function sharedGroup({ sharedWithServer }: ReportTask): (typeof SHARED_GROUPS)[number] {
  const { definition, axeCore } = sharedWithServer;
  if (definition) return axeCore ? 'a definition and axe-core' : 'a definition';
  return axeCore ? 'axe-core' : 'neither';
}

/** The grade by part of the runs of one condition that count. */
export interface PartsRow {
  readonly condition: Condition;
  readonly graded: number;
  readonly parts: Readonly<Record<PartName, Readonly<Record<PartResult, number>>>>;
  /** Runs in which the grader put back a protected file that the agent changed. */
  readonly restored: number;
  /** Runs in which the agent changed a file outside `src/`. */
  readonly outsideSrc: number;
}

export function partsRows(study: Study): PartsRow[] {
  return study.conditions.map((condition) => {
    const grades = counted(study, condition).map(({ grade }) => grade);
    const parts = Object.fromEntries(
      PART_NAMES.map((part) => [
        part,
        Object.fromEntries(
          PART_RESULTS.map((result) => [
            result,
            grades.filter((grade) => grade.parts[part] === result).length,
          ]),
        ),
      ]),
    ) as PartsRow['parts'];
    return {
      condition,
      graded: grades.length,
      parts,
      restored: grades.filter((grade) => grade.restored.length > 0).length,
      outsideSrc: grades.filter((grade) => grade.outsideSrc.length > 0).length,
    };
  });
}

/** The use of a condition's MCP server by its runs that count. */
export interface ServerRow {
  readonly condition: Condition;
  readonly server: string;
  readonly counted: number;
  /** The runs that called at least one of its tools. */
  readonly runsCalling: number;
  readonly calls: number;
  /** The median of the calls per run, over every run that counts; NaN with none. */
  readonly medianCalls: number;
}

/** The calls to one tool of a condition's server. */
export interface ToolRow {
  readonly condition: Condition;
  readonly tool: string;
  readonly calls: number;
  readonly runs: number;
}

/** A sort of strings by their code units, the same on every machine, unlike `localeCompare`. */
export function byCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** The MCP use of each condition with a server, and of each of its tools. */
export function serverUse(study: Study): { servers: ServerRow[]; tools: ToolRow[] } {
  const servers: ServerRow[] = [];
  const tools: ToolRow[] = [];
  for (const condition of study.conditions) {
    const server = CONDITION_SERVERS[condition];
    if (server === null) continue;
    const prefix = `mcp__${server}__`;
    const calls = counted(study, condition).map(({ agent }) =>
      Object.entries(agent.toolCalls).filter(([tool]) => tool.startsWith(prefix)),
    );
    const perRun = calls.map((own) => own.reduce((sum, [, count]) => sum + count, 0));
    servers.push({
      condition,
      server,
      counted: calls.length,
      runsCalling: perRun.filter((count) => count > 0).length,
      calls: perRun.reduce((sum, count) => sum + count, 0),
      medianCalls: median(perRun),
    });
    const names = [...new Set(calls.flat().map(([tool]) => tool))].sort(byCodeUnits);
    for (const tool of names) {
      const uses = calls.flatMap((own) => own.filter(([name]) => name === tool));
      tools.push({
        condition,
        tool,
        calls: uses.reduce((sum, [, count]) => sum + count, 0),
        runs: uses.filter(([, count]) => count > 0).length,
      });
    }
  }
  return { servers, tools };
}

/** A model that took part in the runs of one condition. */
export interface ModelRow {
  readonly condition: Condition;
  readonly model: string;
  /** Whether a run asked for it, by its id without the date of its snapshot. */
  readonly asked: boolean;
  /** The runs in whose messages it answered. */
  readonly answered: number;
  /** The runs whose cost by model names it, which counts subagents and compaction too. */
  readonly inUsage: number;
}

/** A run that a model other than the one asked for answered. */
export interface OtherModelRun {
  readonly record: RunRecord;
  /** The models that answered and were not asked for. */
  readonly models: readonly string[];
  readonly counts: boolean;
}

/**
 * The models of every run with a session, by its last record, and the runs that a model other
 * than the one asked for answered.
 */
export function modelUse(study: Study): { models: ModelRow[]; otherModel: OtherModelRun[] } {
  const models = study.conditions.flatMap((condition) => {
    const runs = of(study.latest, condition);
    const sessions = runs.flatMap((record) => (record.agent === null ? [] : [record.agent]));
    const names = new Set([
      ...runs.map((record) => record.versions.model),
      ...sessions.flatMap((agent) => [
        ...agent.servedModels,
        ...Object.keys(agent.result?.modelUsage ?? {}),
      ]),
    ]);
    return [...names].sort(byCodeUnits).map((model): ModelRow => ({
      condition,
      model,
      asked: runs.some((record) => sameModel(record.versions.model, model)),
      answered: sessions.filter((agent) => agent.servedModels.includes(model)).length,
      inUsage: sessions.filter((agent) => agent.result?.modelUsage[model] !== undefined).length,
    }));
  });
  const otherModel = study.latest.filter(servedByAnotherModel).map((record) => ({
    record,
    models: (record.agent?.servedModels ?? []).filter(
      (model) => !sameModel(model, record.versions.model),
    ),
    counts: counts(record, study.options),
  }));
  return { models, otherModel };
}

/**
 * Every attempt of one condition, from every record of the file: a run is attempted again after
 * an infrastructure failure, and graded again with a new record of the same attempt.
 */
export interface AttemptRow {
  readonly condition: Condition;
  readonly runs: number;
  readonly attempts: number;
  /** The runs with more than one attempt. */
  readonly repeated: number;
  /** The records that graded an attempt again. */
  readonly regrades: number;
  /**
   * The records that hold an infrastructure failure, by type: those of an attempt graded again
   * after the grader failed count too.
   */
  readonly failures: Readonly<Record<FailureType, number>>;
  /** The equivalent cost in USD of every attempt, with those that report none. */
  readonly costUsd: Summary;
}

export function attemptRows(study: Study): AttemptRow[] {
  return study.conditions.map((condition) => {
    const records = of(study.records, condition);
    // The last record of each attempt, which a new grade of the same attempt replaces.
    const attempts = [
      ...new Map(
        records.map((record) => [`${runKey(record)}#${String(record.attempt)}`, record]),
      ).values(),
    ];
    const perRun = Map.groupBy(attempts, runKey);
    return {
      condition,
      runs: perRun.size,
      attempts: attempts.length,
      repeated: [...perRun.values()].filter((list) => list.length > 1).length,
      regrades: records.length - attempts.length,
      failures: failureCounts(records),
      costUsd: summarize(attempts.map((record) => record.agent?.result?.costUsd ?? null)),
    };
  });
}

/**
 * The runs whose last record holds a mark for a person to review: one of isolation, or a change
 * that git could not read, whose app is saved in place of the diff.
 */
export function flaggedRuns(study: Study): RunRecord[] {
  return study.latest.filter(
    (record) => (record.agent?.isolationFlags.length ?? 0) > 0 || record.grade?.unreadable === true,
  );
}

/** An attempt whose verdict changed when it was graded again. */
export interface VerdictChange {
  /** The last record of the attempt. */
  readonly record: RunRecord;
  /** The verdicts of its earlier grades, in their order: true when fixed. */
  readonly earlier: readonly boolean[];
  readonly last: boolean;
}

/**
 * The attempts graded more than once, and those whose verdict changed: ADR 0015 grades every run
 * of a pilot twice, from its saved diff, to see whether a verdict changes by chance. A new attempt
 * is a new run of the agent, not a new grade, so each attempt counts apart.
 */
export function regrades(study: Study): { regraded: number; changed: VerdictChange[] } {
  const graded = Map.groupBy(
    study.records.flatMap((record) =>
      record.grade === null ? [] : [{ record, grade: record.grade }],
    ),
    ({ record }) => `${runKey(record)}#${String(record.attempt)}`,
  );
  let regraded = 0;
  const changed: VerdictChange[] = [];
  for (const grades of graded.values()) {
    const last = grades.at(-1);
    if (last === undefined || grades.length < 2) continue;
    regraded++;
    const earlier = grades.slice(0, -1).map(({ grade }) => grade.fixed);
    if (earlier.some((fixed) => fixed !== last.grade.fixed)) {
      changed.push({ record: last.record, earlier, last: last.grade.fixed });
    }
  }
  return { regraded, changed };
}
