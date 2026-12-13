// What the runner does next, from the plan, every row of the results file and the settings: a pure
// function, so that a first start, a resume after a crash and a resume after a stop all take the
// same path (ADR 0015, sections 2 and 3). It reads every row, not only the last of each key, since
// its caps count attempts and gradings.

import { runKey, type RunRecord } from '../runs/record.ts';
import { BEFORE_AGENT } from './outcome.ts';
import type { PlannedRun } from './plan.ts';
import type { StudySettings } from './settings.ts';

/** The settings that the next step depends on. */
export type PaceSettings = Pick<
  StudySettings,
  | 'mode'
  | 'seed'
  | 'sessionAttempts'
  | 'gradingAttempts'
  | 'beforeAgentInARow'
  | 'dayShare'
  | 'dayMinimum'
  | 'usageWaitMs'
>;

/** The next thing to do. */
export type Step =
  /** A new attempt, not before `notBefore` (ms since the epoch) when the usage limit cut the last. */
  | {
      readonly kind: 'run';
      readonly planned: PlannedRun;
      readonly attempt: number;
      readonly notBefore: number | null;
    }
  /** A grading again of `row`'s attempt, from its saved diff. */
  | { readonly kind: 'grade'; readonly planned: PlannedRun; readonly row: RunRecord }
  | { readonly kind: 'stop'; readonly reason: string }
  /** Every run is finished; `incomplete` names those that used up their session attempts. */
  | { readonly kind: 'done'; readonly incomplete: readonly string[] };

/** The key of a run without its study, which the plan does not hold. */
const keyOf = (run: Pick<RunRecord, 'task' | 'condition' | 'repetition'>): string =>
  runKey({ ...run, study: '' });

/** Throws when a row does not belong to this plan: another seed, place or mode. */
function checkRows(
  plan: readonly PlannedRun[],
  rows: readonly RunRecord[],
  settings: PaceSettings,
): void {
  const byKey = new Map(plan.map((planned) => [keyOf(planned), planned]));
  for (const row of rows) {
    const planned = byKey.get(keyOf(row));
    if (planned === undefined) throw new Error(`${runKey(row)} is not in the plan`);
    if (row.mode !== settings.mode) throw new Error(`${runKey(row)} is a ${row.mode} run`);
    if (row.order.seed !== settings.seed || row.order.position !== planned.position) {
      throw new Error(`${runKey(row)} was planned with another seed or in another place`);
    }
  }
}

/** The attempts of `rows`, not their gradings: the last row of each attempt, in order. */
export function attempts(rows: readonly RunRecord[]): RunRecord[] {
  const last = new Map<string, RunRecord>();
  for (const row of rows) last.set(`${runKey(row)}#${String(row.attempt)}`, row);
  return [...last.values()];
}

/**
 * Why the runner stops for the day, or null: the failures of kinds 1 and 2 passed the day's share
 * (ADR 0015, section 2), counting the attempts that started since `since`, the later of this
 * session's start and the day's, and only once there are enough of them.
 */
export function dayStop(
  rows: readonly RunRecord[],
  since: number,
  settings: PaceSettings,
): string | null {
  const recent = attempts(rows).filter((row) => Date.parse(row.startedAt) >= since);
  const failed = recent.filter((row) => {
    const type = row.infrastructureFailure?.type;
    return type === 'before-agent' || type === 'session';
  });
  if (recent.length < settings.dayMinimum || failed.length <= settings.dayShare * recent.length) {
    return null;
  }
  return `${String(failed.length)} of the ${String(recent.length)} attempts since the start of the day failed before the agent or in the session`;
}

/** When the usage limit that cut `row` renews, in ms since the epoch. */
function renewal(row: RunRecord, settings: PaceSettings): number {
  const limits = row.agent?.usageLimits;
  const spent = [limits?.fiveHour, limits?.weekly].flatMap((window) =>
    window !== null && window !== undefined && window.utilization >= 1
      ? [Date.parse(window.resetsAt)]
      : [],
  );
  return spent.length > 0 ? Math.max(...spent) : Date.parse(row.startedAt) + settings.usageWaitMs;
}

/**
 * The next step: the first run of the plan, in its order, that is not finished. A run is finished
 * when its last attempt was graded (twice in a pilot), or when it used up its session attempts,
 * which leaves its pair incomplete. A repeat comes at once, in the run's own place in the order.
 *
 * The stops for the author (a leak, failures before the agent in a row, the grader's failures)
 * count the rows from `fresh` on, those of this session of the runner, so that a restart after
 * the author has looked goes on rather than stopping again on the same rows.
 */
export function nextStep(
  plan: readonly PlannedRun[],
  rows: readonly RunRecord[],
  settings: PaceSettings,
  since: number,
  fresh = 0,
): Step {
  checkRows(plan, rows, settings);
  const byKey = new Map<string, RunRecord[]>();
  for (const row of rows) byKey.set(keyOf(row), [...(byKey.get(keyOf(row)) ?? []), row]);
  const recent = new Set(rows.slice(fresh));
  const stop = dayStop(rows, since, settings);
  const run = (planned: PlannedRun, attempt: number, notBefore: number | null): Step =>
    stop === null ? { kind: 'run', planned, attempt, notBefore } : { kind: 'stop', reason: stop };
  const incomplete: string[] = [];
  for (const planned of [...plan].sort((one, other) => one.position - other.position)) {
    const own = byKey.get(keyOf(planned)) ?? [];
    const last = own.at(-1);
    if (last === undefined) return run(planned, 1, null);
    const failure = last.infrastructureFailure;
    if (failure === null) {
      const gradings = own.filter(
        (row) => row.attempt === last.attempt && row.grade !== null,
      ).length;
      if (settings.mode === 'pilot' && gradings < 2) return { kind: 'grade', planned, row: last };
      continue;
    }
    if (failure.type === 'grader') {
      const failed = own.filter(
        (row) =>
          recent.has(row) &&
          row.attempt === last.attempt &&
          row.infrastructureFailure?.type === 'grader',
      ).length;
      if (failed >= settings.gradingAttempts) {
        return {
          kind: 'stop',
          reason: `the grader failed ${String(failed)} times on ${runKey(last)}`,
        };
      }
      return { kind: 'grade', planned, row: last };
    }
    if (failure.type === 'usage-limit') {
      return run(planned, last.attempt + 1, renewal(last, settings));
    }
    if (failure.type === 'before-agent') {
      // A leak is a fault of the isolation for the author to see, never one to retry.
      if (failure.detail === BEFORE_AGENT.credential && recent.has(last)) {
        return { kind: 'stop', reason: `${runKey(last)}: ${BEFORE_AGENT.credential}` };
      }
      const tried = attempts(own.filter((row) => recent.has(row)));
      const after = tried.findLastIndex(
        (row) => row.infrastructureFailure?.type !== 'before-agent',
      );
      const inARow = tried.length - 1 - after;
      if (inARow >= settings.beforeAgentInARow) {
        return {
          kind: 'stop',
          reason: `${String(inARow)} attempts in a row of ${runKey(last)} failed before the agent`,
        };
      }
      return run(planned, last.attempt + 1, null);
    }
    // A session that failed is repeated up to the cap; then the run stays without a result.
    const sessions = attempts(own).filter(
      (row) => row.infrastructureFailure?.type === 'session',
    ).length;
    if (sessions < settings.sessionAttempts) return run(planned, last.attempt + 1, null);
    incomplete.push(runKey(last));
  }
  return { kind: 'done', incomplete };
}
