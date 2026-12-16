// Tests of what the report reads: the ground truth, the checks of the runs against it, and each
// task's outcome under each condition.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GROUND_TRUTH as GROUND_TRUTH_PATH } from '../../src/defects/ground-truth.ts';
import {
  baseModelId,
  counts,
  majority,
  parseGroundTruth,
  readStudy,
  sameModel,
  servedByAnotherModel,
  type ReportOptions,
} from '../../src/report/outcomes.ts';
import { record, session } from '../runs/fixtures.ts';
import { ROOT } from '../defects/fixtures.ts';
import { EVERY_RUN, GROUND_TRUTH, GROUND_TRUTH_TEXT, run, studyRecords } from './fixtures.ts';

const TASKS = parseGroundTruth(GROUND_TRUTH_TEXT);

describe('the ground truth', () => {
  it("reads the repository's tasks", () => {
    const text = readFileSync(join(ROOT, GROUND_TRUTH_PATH), 'utf8');
    const { counts: perKind } = JSON.parse(text) as {
      counts: Record<'study' | 'pilot', Record<string, number>>;
    };
    const total = (kind: 'study' | 'pilot') =>
      Object.values(perKind[kind]).reduce((sum, count) => sum + count, 0);
    const tasks = parseGroundTruth(text);
    expect(tasks.filter((task) => task.kind === 'study')).toHaveLength(total('study'));
    expect(tasks.filter((task) => task.kind === 'pilot')).toHaveLength(total('pilot'));
    expect(total('pilot')).toBeGreaterThan(0);
  });

  it('refuses another format, and a task that it cannot read', () => {
    expect(() => parseGroundTruth(JSON.stringify({ ...GROUND_TRUTH, format: 2 }))).toThrow(
      'not a ground truth of format 1: format',
    );
    const [first] = GROUND_TRUTH.tasks;
    const wrong = { ...GROUND_TRUTH, tasks: [{ ...first, stratum: 'axe' }] };
    expect(() => parseGroundTruth(JSON.stringify(wrong))).toThrow('tasks.0.stratum');
  });
});

describe('the outcome of a task', () => {
  it.each([
    [3, 5, null, 'fixed'],
    [2, 5, null, 'not-fixed'],
    [2, 4, null, 'tie'],
    [0, 0, null, 'none'],
    [3, 5, 5, 'fixed'],
    [3, 4, 5, 'incomplete'],
    [0, 0, 5, 'none'],
  ] as const)('%i fixed of %i, with %s planned, is %s', (fixed, counted, planned, outcome) => {
    expect(majority(fixed, counted, planned)).toBe(outcome);
  });
});

describe('a study', () => {
  it('has no name, mode, task or condition with no run', () => {
    const study = readStudy([], TASKS, EVERY_RUN);
    expect(study).toMatchObject({ name: null, mode: null, tasks: [], conditions: [] });
    expect(study.cell('alt-text', 'A')).toMatchObject({ runs: 0, counted: 0, majority: 'none' });
  });

  it("holds the tasks of the file's mode and the last record of each run", () => {
    const study = readStudy(studyRecords(), TASKS, EVERY_RUN);
    expect(study.name).toBe('study-1');
    expect(study.tasks.map((task) => task.id)).toEqual([
      'alt-text',
      'focus-ring',
      'tab-order',
      'label-control',
    ]);
    expect(study.conditions).toEqual(['A', 'B', 'C']);
    expect(study.records).toHaveLength(38);
    expect(study.latest).toHaveLength(36);
    // Its third run failed: two runs count, and both fixed the task.
    expect(study.cell('tab-order', 'B')).toMatchObject({
      runs: 3,
      counted: 2,
      fixed: 2,
      failures: 1,
      otherModel: 0,
      majority: 'fixed',
    });
    expect([...study.cell('tab-order', 'C').byRepetition]).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(study.cell('tab-order', 'C').majority).toBe('tie');
  });

  it('leaves out the runs that another model answered, when the options say so', () => {
    const options: ReportOptions = { ...EVERY_RUN, otherModel: 'leave-out' };
    const study = readStudy(studyRecords(), TASKS, options);
    expect(study.cell('alt-text', 'B')).toMatchObject({ counted: 2, fixed: 2, otherModel: 1 });
    const [served] = studyRecords().filter(servedByAnotherModel);
    expect(served).toMatchObject({ task: 'alt-text', condition: 'B', repetition: 2 });
    expect(counts(served!, EVERY_RUN)).toBe(true);
    expect(counts(served!, options)).toBe(false);
  });

  it('marks a task incomplete with fewer runs that count than planned', () => {
    const study = readStudy(studyRecords(), TASKS, { ...EVERY_RUN, repetitions: 3 });
    expect(study.cell('tab-order', 'B').majority).toBe('incomplete');
    expect(study.cell('alt-text', 'B').majority).toBe('fixed');
  });

  it('takes a snapshot of the model asked for, with its date, for the same model', () => {
    expect(baseModelId('claude-sonnet-5-5-20261101')).toBe('claude-sonnet-5-5');
    expect(baseModelId('claude-opus-4-5')).toBe('claude-opus-4-5');
    // Only a date of 8 digits at the end is a snapshot's.
    expect(baseModelId('claude-sonnet-5-5-1101')).toBe('claude-sonnet-5-5-1101');
    expect(sameModel('claude-opus-4-5-20251101', 'claude-opus-4-5')).toBe(true);
    expect(sameModel('claude-haiku-5-5-20261101', 'claude-sonnet-5-5')).toBe(false);
    const served = (models: string[]) =>
      servedByAnotherModel(record({ agent: session({ servedModels: models }) }));
    expect(served(['claude-sonnet-5-5-20261101', 'claude-sonnet-5-5'])).toBe(false);
    expect(served(['claude-sonnet-5-5', 'claude-haiku-5-5-20261101'])).toBe(true);
    const asked = record({
      versions: { ...record().versions, model: 'claude-sonnet-5-5-20261101' },
    });
    expect(servedByAnotherModel(asked)).toBe(false);
  });

  it('does not take a run with no session as one that another model answered', () => {
    const failed = record({
      agent: null,
      infrastructureFailure: { type: 'before-agent', detail: 'the app does not answer' },
      grade: null,
    });
    expect(servedByAnotherModel(failed)).toBe(false);
  });

  it('refuses a run that the ground truth contradicts, or that passes the runs planned', () => {
    expect(() => readStudy([run('missing', 'A', 1)], TASKS, EVERY_RUN)).toThrow(
      'missing (A, repetition 1): the ground truth has no task missing',
    );
    expect(() => readStudy([run('pilot-heading', 'A', 1)], TASKS, EVERY_RUN)).toThrow(
      'a pilot task in a file of study runs',
    );
    const pilot = run('alt-text', 'A', 1, { record: { mode: 'pilot', study: 'pilot-1' } });
    expect(() => readStudy([pilot], TASKS, EVERY_RUN)).toThrow(
      'a study task in a file of pilot runs',
    );
    const stratum = run('alt-text', 'A', 1, { record: { stratum: 'control' } });
    expect(() => readStudy([stratum], TASKS, EVERY_RUN)).toThrow(
      'stratum control, where the ground truth says axe-core',
    );
    expect(() => readStudy(studyRecords(), TASKS, { ...EVERY_RUN, repetitions: 2 })).toThrow(
      'more than the 2 runs planned',
    );
  });

  it.each([
    ['no runs planned', { repetitions: 0 }, 'must be a positive integer, not 0'],
    ['part of a run', { repetitions: 1.5 }, 'must be a positive integer, not 1.5'],
    ['no paired stratum', { pairedStrata: [] }, 'must be one or more'],
    ['a stratum twice', { pairedStrata: ['control', 'control'] }, 'each once: control, control'],
    ['no cost cap', { costCapUsd: 0 }, 'a positive number of USD, not 0'],
    ['an endless cost cap', { costCapUsd: Number.POSITIVE_INFINITY }, 'not Infinity'],
  ] as const)('refuses options with %s', (_, change, message) => {
    expect(() => readStudy([], TASKS, { ...EVERY_RUN, ...change })).toThrow(message);
  });
});
