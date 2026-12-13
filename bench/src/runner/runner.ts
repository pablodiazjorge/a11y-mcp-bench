// The runner's loop over a study or a pilot (ADR 0015, section 3): one attempt at a time, graded
// before the next starts, in the plan's shuffled order, with the next run's copy made while the
// current one works (ADR 0014, section 6). It writes each row as soon as it has it, so that an
// interrupted study goes on where it stopped; `resume.ts` decides each step from the rows.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { runFiles } from '../agent/files.ts';
import { runKey, type RunRecord } from '../runs/record.ts';
import {
  AGENT_PID,
  grade,
  PENDING_ROW,
  prepare,
  runAttempt,
  RunnerStop,
  settled,
  type Harness,
  type Outcome,
  type Prepared,
  type Study,
} from './attempt.ts';
import { attemptFoldersWith, cleanAttemptFolder, setAside } from './layout.ts';
import { BEFORE_AGENT } from './outcome.ts';
import type { PlannedRun } from './plan.ts';
import { nextStep } from './resume.ts';

/** What the loop needs beyond an attempt's tools. */
export interface Loop {
  readonly append: (row: RunRecord) => void;
  readonly sleep: (ms: number) => Promise<void>;
}

/** How a session of the runner ended. */
export interface SessionEnd {
  /** Why the runner stopped before the end, for the author to decide; null when it finished. */
  readonly stopped: string | null;
  /** The runs that used up their session attempts, whose pairs stay incomplete. */
  readonly incomplete: readonly string[];
  /** The attempts whose hidden suite ran past its limit, to look at by hand. */
  readonly overruns: readonly string[];
  /** The pilot's attempts whose verdict changed when they were graded again. */
  readonly changedVerdicts: readonly string[];
  /** The attempts whose change git could not read, whose app is saved in place of the diff. */
  readonly unreadable: readonly string[];
}

/**
 * The start of the day of `now`: midnight in the machine's time zone, or in `TZ` when it is set,
 * so that the day's share follows the author's day.
 */
export function localDayStart(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** A copy made ahead, whose failure waits for its own attempt. */
type Ahead = Promise<
  { readonly ok: true; readonly value: Prepared } | { readonly ok: false; readonly error: unknown }
>;

/** An attempt by its run's key and its number. */
const attemptOf = (row: RunRecord): string => `${runKey(row)}#${String(row.attempt)}`;

/**
 * The rows that wait for their grade in attempt folders, with no row in the file yet. A pending row
 * whose row is written, left by a crash between the two, is removed.
 */
function pendingRows(study: Study, rows: readonly RunRecord[]): RunRecord[] {
  const written = new Set(rows.map(attemptOf));
  return attemptFoldersWith(study.layout.outputs, PENDING_ROW).flatMap((folder) => {
    const row = JSON.parse(readFileSync(join(folder, PENDING_ROW), 'utf8')) as RunRecord;
    if (!written.has(attemptOf(row))) return [row];
    settled(folder);
    return [];
  });
}

/**
 * Tidies what a crash of the runner during a run left, before the session's first step: it ends
 * the agent's process tree, which outlived the runner, and sets aside the events of an attempt with
 * no row and no pending row, which the attempt's new folder would remove. The id may name another
 * process by then, after a restart of the machine, so a process that is not the attempt's agent is
 * left running, and the log says so.
 */
function recover(study: Study, harness: Harness, rows: readonly RunRecord[]): void {
  const { outputs, orphans } = study.layout;
  for (const folder of attemptFoldersWith(outputs, AGENT_PID)) {
    const pid = Number(readFileSync(join(folder, AGENT_PID), 'utf8').trim());
    if (!Number.isSafeInteger(pid) || pid <= 0 || !harness.isAgent(pid, folder)) {
      harness.log(
        `${folder}: process ${String(pid)} is not the agent of this attempt, or no longer runs, so nothing is ended`,
      );
    } else {
      try {
        harness.endAgent(pid);
        harness.log(
          `${folder}: ended process ${String(pid)}, the agent of a run that the runner left`,
        );
      } catch (error) {
        harness.log(
          `${folder}: process ${String(pid)}, the agent of a run that the runner left, could not be ended: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    rmSync(join(folder, AGENT_PID), { force: true });
  }
  const written = new Set(rows.map((row) => study.layout.attempt(row.order.position, row.attempt)));
  for (const folder of attemptFoldersWith(outputs, basename(runFiles(outputs).events))) {
    if (written.has(folder) || existsSync(join(folder, PENDING_ROW))) continue;
    const files = runFiles(folder);
    const kept = setAside(folder, [files.events, files.stderr], orphans);
    harness.log(`${folder} holds the events of an attempt with no row: they are kept in ${kept}`);
  }
}

/** The first run of the plan after `current`, in its order, with no row and no copy made ahead. */
function nextFresh(
  study: Study,
  plan: readonly PlannedRun[],
  rows: readonly RunRecord[],
  current: PlannedRun,
  ahead: ReadonlyMap<string, Ahead>,
): PlannedRun | undefined {
  const name = (run: Pick<RunRecord, 'task' | 'condition' | 'repetition'>) =>
    `${run.task}/${run.condition}/${String(run.repetition)}`;
  const started = new Set(rows.map(name));
  return [...plan]
    .sort((one, other) => one.position - other.position)
    .find(
      (planned) =>
        planned.position > current.position &&
        !started.has(name(planned)) &&
        !ahead.has(study.layout.attempt(planned.position, 1)),
    );
}

/** Whether a grading again gave another verdict than the first. */
const verdictChanged = (first: RunRecord['grade'], again: RunRecord['grade']): boolean =>
  JSON.stringify([first?.fixed, first?.parts]) !== JSON.stringify([again?.fixed, again?.parts]);

/**
 * Runs the plan's attempts until every run is finished or a stop rule says to stop, from the rows
 * already written, `rows`, which it extends. A fault of the harness stops it with no row.
 */
export async function runSession(
  study: Study,
  harness: Harness,
  loop: Loop,
  plan: readonly PlannedRun[],
  rows: RunRecord[],
): Promise<SessionEnd> {
  const start = harness.now();
  // The rows from here on are this session's, which the stops for the author count.
  const fresh = rows.length;
  // A leak stops only the session where it happened, so the start says how many came before.
  const leaks = rows.filter((row) => row.infrastructureFailure?.detail === BEFORE_AGENT.credential);
  if (leaks.length > 0) {
    harness.log(
      `earlier sessions leaked the credential in ${String(leaks.length)} attempt${leaks.length === 1 ? '' : 's'}: ${leaks.map(runKey).join(', ')}`,
    );
  }
  const overruns: string[] = [];
  const changedVerdicts: string[] = [];
  const unreadable: string[] = [];
  const ahead = new Map<string, Ahead>();
  const write = (outcome: Outcome, folder: string | null): void => {
    loop.append(outcome.row);
    rows.push(outcome.row);
    if (folder !== null) settled(folder);
    const attempt = attemptOf(outcome.row);
    if (outcome.row.grade?.unreadable === true && !unreadable.includes(attempt)) {
      unreadable.push(attempt);
    }
    if (outcome.overrun) {
      const key = runKey(outcome.row);
      overruns.push(key);
      harness.log(`${key}: the hidden suite ran past its limit; look at this run by hand`);
    }
  };
  const end = async (stopped: string | null, incomplete: readonly string[] = []) => {
    // A copy still being made would write into its folder after the runner returns.
    await Promise.all(ahead.values());
    if (stopped !== null) harness.log(`the runner stops: ${stopped}`);
    return { stopped, incomplete, overruns, changedVerdicts, unreadable };
  };
  try {
    recover(study, harness, rows);
    // A crash while grading leaves a row that waits for its grade: it is graded, not run again.
    for (const pending of pendingRows(study, rows)) {
      const folder = study.layout.attempt(pending.order.position, pending.attempt);
      write(await grade(study, harness, pending), folder);
    }
    for (;;) {
      const now = harness.now();
      const since = Math.max(start, harness.dayStart(now));
      const step = nextStep(plan, rows, study.settings, since, fresh);
      if (step.kind === 'done') return await end(null, step.incomplete);
      if (step.kind === 'stop') return await end(step.reason);
      if (step.kind === 'grade') {
        const outcome = await grade(study, harness, step.row);
        const again = outcome.row.grade;
        if (step.row.grade !== null && again !== null && verdictChanged(step.row.grade, again)) {
          changedVerdicts.push(runKey(step.row));
          harness.log(`${runKey(step.row)}: the verdict changed when graded again`);
        }
        write(outcome, null);
        continue;
      }
      const { planned, attempt, notBefore } = step;
      if (notBefore !== null && notBefore > harness.now()) {
        harness.log(`the usage limit is spent: waiting until ${new Date(notBefore).toISOString()}`);
        await loop.sleep(notBefore - harness.now());
      }
      const folder = study.layout.attempt(planned.position, attempt);
      // This attempt's copy first, made ahead or now; then the next run's, while this one works.
      const mine = ahead.get(folder);
      ahead.delete(folder);
      const copy =
        mine?.then((made) => {
          if (made.ok) return made.value;
          throw made.error;
        }) ?? prepare(study, harness, planned, attempt);
      // One copy ahead at most: a repeat must not start another each time.
      const next = ahead.size === 0 ? nextFresh(study, plan, rows, planned, ahead) : undefined;
      if (next !== undefined) {
        const making: Ahead = prepare(study, harness, next, 1).then(
          (value) => ({ ok: true, value }),
          (error: unknown) => ({ ok: false, error }),
        );
        ahead.set(study.layout.attempt(next.position, 1), making);
      }
      write(await runAttempt(study, harness, planned, attempt, copy), folder);
      try {
        cleanAttemptFolder(folder);
      } catch (error) {
        harness.log(
          `${folder} was not cleaned: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  } catch (error) {
    if (error instanceof RunnerStop) return await end(error.message);
    await Promise.all(ahead.values());
    throw error;
  }
}
