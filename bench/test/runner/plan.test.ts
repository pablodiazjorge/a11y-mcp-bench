import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planRuns, randomBelow } from '../../src/runner/plan.ts';
import { readStudySettings, studySettingsSchema } from '../../src/runner/settings.ts';
import { ROOT } from '../defects/fixtures.ts';

const TASKS = [
  { id: 'gamma', stratum: 'axe-core' as const },
  { id: 'alpha', stratum: 'control' as const },
  { id: 'beta', stratum: 'keyboard-and-focus' as const },
];

describe('planRuns', () => {
  it('holds each task under each condition as many times as asked, each once, in places 1 to n', () => {
    const plan = planRuns(TASKS, 2, 1209);
    expect(plan).toHaveLength(18);
    const keys = plan.map((run) => `${run.task}/${run.condition}/${String(run.repetition)}`);
    expect(new Set(keys).size).toBe(18);
    expect(plan.map((run) => run.position)).toEqual(Array.from({ length: 18 }, (_, at) => at + 1));
    expect(plan.find((run) => run.task === 'gamma')?.stratum).toBe('axe-core');
  });

  it('gives the same order for a seed, whatever the order of the tasks, and another for another seed', () => {
    const order = (seed: number, tasks = TASKS) =>
      planRuns(tasks, 1, seed).map((run) => `${run.task}/${run.condition}`);
    expect(order(1209, [...TASKS].reverse())).toEqual(order(1209));
    expect(order(1210)).not.toEqual(order(1209));
    // The reference order for seed 1209, so that a change of the shuffle shows.
    expect(order(1209)).toMatchInlineSnapshot(`
      [
        "beta/B",
        "alpha/C",
        "alpha/A",
        "gamma/A",
        "gamma/C",
        "alpha/B",
        "gamma/B",
        "beta/C",
        "beta/A",
      ]
    `);
  });

  it('interleaves the conditions rather than keeping their runs together', () => {
    const conditions = planRuns(TASKS, 3, 7).map((run) => run.condition);
    const firstNine = new Set(conditions.slice(0, 9));
    expect(firstNine.size).toBe(3);
  });

  it('refuses a plan that it cannot make', () => {
    expect(() => planRuns(TASKS, 0, 1)).toThrow('repetitions must be a whole number from 1');
    expect(() => planRuns(TASKS, 1.5, 1)).toThrow(RangeError);
    expect(() => planRuns(TASKS, 1, -1)).toThrow('no seed -1');
    expect(() => planRuns([...TASKS, TASKS[0]!], 1, 1)).toThrow('a task appears twice');
  });
});

describe('randomBelow', () => {
  it('draws again past the last whole multiple, so that no number is favored', () => {
    const draws = [2 ** 32 - 1, 2 ** 32 - 2, 7];
    const source = () => draws.shift() ?? 0;
    // 2^32 is 1 more than a multiple of 3, so the last value, 2^32 - 1, is drawn again.
    expect(randomBelow(source, 3)).toBe((2 ** 32 - 2) % 3);
    expect(randomBelow(() => 5, 1)).toBe(0);
    for (const n of [0, 1.5, 2 ** 32 + 1])
      expect(() => randomBelow(() => 0, n)).toThrow(RangeError);
  });
});

describe('the settings of a study', () => {
  it("read the pilot's file in the repository", () => {
    const pilot = readStudySettings(join(ROOT, 'bench', 'study', 'pilot.json'));
    expect(pilot).toMatchObject({ mode: 'pilot', model: 'claude-sonnet-5-5', effort: 'medium' });
    // 8 pilot defects under 3 conditions, 5 times each: the 120 runs that measure sigma and tau.
    expect(pilot.repetitions).toBe(5);
    expect(pilot.timeoutMs).toBe(30 * 60_000);
    expect(pilot.maxBudgetUsd).toBe(5);
    expect(pilot.gradingStepMs).toBe(10 * 60_000);
    expect(pilot).toMatchObject({
      dayShare: 0.05,
      dayMinimum: 20,
      beforeAgentInARow: 3,
      sessionAttempts: 3,
    });
  });

  it('refuse an alias, a pilot that is not named as one, and anything they do not name', () => {
    const pilot: unknown = JSON.parse(
      readFileSync(join(ROOT, 'bench', 'study', 'pilot.json'), 'utf8'),
    );
    const issues = (changes: Record<string, unknown>) => {
      const parsed = studySettingsSchema.safeParse({ ...(pilot as object), ...changes });
      return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
    };
    expect(issues({})).toEqual([]);
    expect(issues({ model: 'sonnet' })).toEqual(['model']);
    expect(issues({ study: 'study-1' })).toEqual(['study']);
    expect(issues({ dayShare: 1 })).toEqual(['dayShare']);
    expect(issues({ seeds: 3 })).toEqual(['']);
  });

  it("hold the options of a study's report, and none in a pilot's", () => {
    const pilot: unknown = JSON.parse(
      readFileSync(join(ROOT, 'bench', 'study', 'pilot.json'), 'utf8'),
    );
    const report = {
      pairedStrata: ['axe-core', 'keyboard-and-focus', 'angular-context'],
      otherModel: 'count',
    };
    const issues = (changes: Record<string, unknown>) => {
      const parsed = studySettingsSchema.safeParse({ ...(pilot as object), ...changes });
      return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
    };
    const study = { mode: 'study', study: 'study-1' };
    expect(issues({ ...study, ...report })).toEqual([]);
    expect(issues(study)).toEqual(['pairedStrata', 'otherModel']);
    expect(issues({ ...study, ...report, otherModel: undefined })).toEqual(['otherModel']);
    expect(issues(report)).toEqual(['pairedStrata', 'otherModel']);
    expect(issues({ ...study, ...report, pairedStrata: [] })).toEqual(['pairedStrata']);
    expect(issues({ ...study, ...report, pairedStrata: ['axe-core', 'axe-core'] })).toEqual([
      'pairedStrata',
    ]);
    expect(issues({ ...study, ...report, pairedStrata: ['axe'] })).toEqual(['pairedStrata.0']);
    expect(issues({ ...study, ...report, pairedStrata: ['axe-core', 'control'] })).toEqual([
      'pairedStrata.1',
    ]);
    expect(issues({ ...study, ...report, otherModel: 'drop' })).toEqual(['otherModel']);
  });

  it('name each problem of a file that is not valid', () => {
    expect(() => readStudySettings(join(ROOT, 'package.json'))).toThrow(
      /is not a settings file: format:/,
    );
  });
});
