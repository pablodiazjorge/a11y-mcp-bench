// Tests of the runner's next step, on rows made by hand.

import { describe, expect, it } from 'vitest';
import { BEFORE_AGENT, SESSION, USAGE_LIMIT } from '../../src/runner/outcome.ts';
import { planRuns, type PlannedRun } from '../../src/runner/plan.ts';
import { attempts, dayStop, nextStep } from '../../src/runner/resume.ts';
import type { RunRecord } from '../../src/runs/record.ts';
import { record, session } from '../runs/fixtures.ts';
import { settings } from './support.ts';

const PLAN = planRuns([{ id: 'alpha', stratum: 'control' }], 1, 7);
const first = PLAN[0]!;
const DAY = Date.parse('2026-12-10T00:00:00Z');

/** A row of `planned`'s attempt `attempt`, graded unless `changes` say otherwise. */
function row(planned: PlannedRun, attempt: number, changes: Partial<RunRecord> = {}): RunRecord {
  return record({
    study: 'pilot-1',
    mode: 'pilot',
    task: planned.task,
    stratum: planned.stratum,
    condition: planned.condition,
    repetition: planned.repetition,
    attempt,
    order: { seed: 7, position: planned.position },
    agent: session({}, planned.condition),
    startedAt: new Date(DAY + attempt * 60_000).toISOString(),
    ...changes,
  });
}

const failed = (type: NonNullable<RunRecord['infrastructureFailure']>['type'], detail: string) => ({
  infrastructureFailure: { type, detail },
  grade: null,
});

const step = (rows: RunRecord[], changes = {}) => nextStep(PLAN, rows, settings(changes), DAY);

describe('nextStep', () => {
  it('runs the first run of the plan, then the next, and finishes when every run is graded twice', () => {
    expect(step([])).toEqual({ kind: 'run', planned: first, attempt: 1, notBefore: null });
    const once = [row(first, 1)];
    expect(step(once)).toEqual({ kind: 'grade', planned: first, row: once[0] });
    const twice = [...once, row(first, 1)];
    expect(step(twice)).toMatchObject({ kind: 'run', planned: PLAN[1], attempt: 1 });
    const all = PLAN.flatMap((planned) => [row(planned, 1), row(planned, 1)]);
    expect(step(all)).toEqual({ kind: 'done', incomplete: [] });
  });

  it('grades a study run once', () => {
    const rows = PLAN.map((planned) => row(planned, 1, { study: 'study-1', mode: 'study' }));
    expect(nextStep(PLAN, rows, settings({ mode: 'study', study: 'study-1' }), DAY)).toEqual({
      kind: 'done',
      incomplete: [],
    });
  });

  it('grades again after the grader failed, and stops at the cap of gradings', () => {
    const grader = row(first, 1, failed('grader', 'the hidden suite did not run'));
    expect(step([grader])).toEqual({ kind: 'grade', planned: first, row: grader });
    expect(step([grader, grader])).toMatchObject({ kind: 'stop' });
    expect(step([grader, grader], { gradingAttempts: 3 })).toMatchObject({ kind: 'grade' });
  });

  it('waits for the usage limit to renew, from the report or from the settings', () => {
    const resetsAt = '2026-12-10T05:00:00.000Z';
    const cut = row(first, 1, {
      ...failed('usage-limit', USAGE_LIMIT),
      agent: session(
        {
          usageLimits: { status: 'rejected', fiveHour: { utilization: 1, resetsAt }, weekly: null },
        },
        first.condition,
      ),
    });
    expect(step([cut])).toEqual({
      kind: 'run',
      planned: first,
      attempt: 2,
      notBefore: Date.parse(resetsAt),
    });
    const unknown = row(first, 1, failed('usage-limit', USAGE_LIMIT));
    expect(step([unknown], { usageWaitMs: 1_000 })).toMatchObject({
      notBefore: Date.parse(unknown.startedAt) + 1_000,
    });
  });

  it('repeats a failure before the agent, and stops at the third in a row or at a leak', () => {
    const before = (attempt: number) =>
      row(first, attempt, failed('before-agent', BEFORE_AGENT.serve));
    expect(step([before(1)])).toMatchObject({ kind: 'run', attempt: 2 });
    expect(step([before(1), before(2)])).toMatchObject({ kind: 'run', attempt: 3 });
    expect(step([before(1), before(2), before(3)])).toMatchObject({ kind: 'stop' });
    const between = row(first, 2, failed('session', SESSION.noInit));
    expect(step([before(1), between, before(3), before(4)])).toMatchObject({
      kind: 'run',
      attempt: 5,
    });
    const leak = row(first, 1, failed('before-agent', BEFORE_AGENT.credential));
    expect(step([leak])).toEqual({
      kind: 'stop',
      reason: `${'pilot-1'}/${first.task}/${first.condition}/1: ${BEFORE_AGENT.credential}`,
    });
  });

  it('repeats a failed session up to its cap, then counts the run as incomplete', () => {
    const lost = (attempt: number) => row(first, attempt, failed('session', SESSION.noResult));
    expect(step([lost(1), lost(2)])).toMatchObject({ kind: 'run', attempt: 3 });
    const rows = [
      lost(1),
      lost(2),
      lost(3),
      ...PLAN.slice(1).flatMap((p) => [row(p, 1), row(p, 1)]),
    ];
    expect(step(rows)).toEqual({
      kind: 'done',
      incomplete: [`pilot-1/${first.task}/${first.condition}/1`],
    });
  });

  it('counts its stops from this session, so that a restart after a stop goes on', () => {
    const fresh = (rows: RunRecord[], from: number) => nextStep(PLAN, rows, settings(), DAY, from);
    const before = (attempt: number) =>
      row(first, attempt, failed('before-agent', BEFORE_AGENT.serve));
    const three = [before(1), before(2), before(3)];
    expect(fresh(three, 0)).toMatchObject({ kind: 'stop' });
    expect(fresh(three, 3)).toMatchObject({ kind: 'run', attempt: 4 });
    expect(fresh([...three, before(4), before(5), before(6)], 3)).toMatchObject({ kind: 'stop' });
    const leak = [row(first, 1, failed('before-agent', BEFORE_AGENT.credential))];
    expect(fresh(leak, 1)).toMatchObject({ kind: 'run', attempt: 2 });
    const grader = row(first, 1, failed('grader', 'the hidden suite did not run'));
    expect(fresh([grader, grader], 2)).toMatchObject({ kind: 'grade' });
  });

  it('grades a pilot run twice, whatever failures of the grader came between', () => {
    const grader = row(first, 1, failed('grader', 'the hidden suite did not run'));
    const graded = row(first, 1);
    expect(step([grader, graded])).toEqual({ kind: 'grade', planned: first, row: graded });
    expect(step([grader, graded, graded])).toMatchObject({ kind: 'run', planned: PLAN[1] });
  });

  it('refuses rows of another plan, mode or seed', () => {
    expect(() => step([row(first, 1, { task: 'omega' })])).toThrow('is not in the plan');
    expect(() => step([row(first, 1, { mode: 'study', study: 'study-1' })])).toThrow(
      'is a study run',
    );
    expect(() => step([row(first, 1, { order: { seed: 8, position: first.position } })])).toThrow(
      'another seed',
    );
  });

  it('stops for the day once enough attempts failed in kinds 1 and 2', () => {
    const lost = (planned: PlannedRun) => row(planned, 1, failed('session', SESSION.noInit));
    const rows = PLAN.map(lost);
    expect(step(rows, { dayMinimum: 3, dayShare: 0.5 })).toMatchObject({ kind: 'stop' });
    expect(step(rows, { dayMinimum: 4, dayShare: 0.5 })).toMatchObject({ kind: 'run' });
  });
});

describe('dayStop', () => {
  const many = (count: number, failures: number) =>
    planRuns(
      Array.from({ length: count }, (_, at) => ({
        id: `task-${String(at)}`,
        stratum: 'control' as const,
      })),
      1,
      1,
    )
      .slice(0, count)
      .map((planned, at) =>
        row(planned, 1, at < failures ? failed('before-agent', BEFORE_AGENT.prepare) : {}),
      );

  it('needs the day minimum, and a share above the limit', () => {
    const pace = settings();
    expect(dayStop(many(19, 19), DAY, pace)).toBeNull();
    expect(dayStop(many(20, 1), DAY, pace)).toBeNull();
    expect(dayStop(many(20, 2), DAY, pace)).toMatch(/^2 of the 20 attempts/);
  });

  it('counts only the attempts since the start, and each attempt once', () => {
    const rows = many(20, 2);
    expect(dayStop(rows, DAY + 10 * 60_000, settings())).toBeNull();
    const graded = rows[5]!;
    expect(attempts([...rows, graded])).toHaveLength(20);
  });
});
