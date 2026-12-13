// Tests of the descriptive tables, on the study made by hand: each expected number is counted in
// the comment above it from `fixtures.ts`.

import { describe, expect, it } from 'vitest';
import { STRATUM_ORDER, parseGroundTruth, readStudy } from '../../src/report/outcomes.ts';
import {
  attemptRows,
  byCodeUnits,
  conditionRows,
  endingRows,
  flaggedRuns,
  groupRows,
  modelUse,
  partsRows,
  regrades,
  serverUse,
  SHARED_GROUPS,
  sharedGroup,
  summarize,
} from '../../src/report/tables.ts';
import { EVERY_RUN, GROUND_TRUTH_TEXT, run, studyRecords, unreadableRun } from './fixtures.ts';

const study = readStudy(studyRecords(), parseGroundTruth(GROUND_TRUTH_TEXT), EVERY_RUN);

describe('the runs by condition', () => {
  const [a, b, c] = conditionRows(study);

  it('counts the runs, those that count and those that fixed the task', () => {
    // A: 1 + 0 + 2 + 3 fixed of 12. B: 3 + 2 + 2 + 2 of 11, its third tab-order run a failed
    // session. C: 2 + 1 + 1 + 3 of 11, its third tab-order run a failed grader.
    expect([a, b, c].map((row) => [row?.runs, row?.counted, row?.fixed])).toEqual([
      [12, 12, 6],
      [12, 11, 9],
      [12, 11, 7],
    ]);
    expect(b?.failures).toEqual({ 'before-agent': 0, session: 1, 'usage-limit': 0, grader: 0 });
    expect(c?.failures.grader).toBe(1);
    // The earlier failures of A were attempted or graded again.
    expect(Object.values(a?.failures ?? {})).toEqual([0, 0, 0, 0]);
    expect(b?.otherModel).toBe(1);
  });

  it('takes the medians and the total over the runs that count, with those unknown', () => {
    // B's run cut by the time limit has no result: 10 costs of 0.40 USD, and 10 · 183 s and one
    // of 1,800 s.
    expect(b?.costUsd).toMatchObject({ known: 10, unknown: 1, median: 0.4 });
    expect(b?.costUsd.total).toBeCloseTo(4, 12);
    expect(b?.wallMs).toMatchObject({ known: 11, median: 183_000 });
    expect(c?.costUsd.total).toBeCloseTo(3.3, 12);
  });

  it('summarizes values that are all unknown', () => {
    expect(summarize([null, null])).toEqual({
      known: 0,
      unknown: 2,
      median: Number.NaN,
      total: 0,
    });
  });
});

describe('how the runs ended', () => {
  it('counts the limits, refusals, denials and retries of the runs that count', () => {
    const [, b] = endingRows(study);
    // Each run of the fixtures has one denied call.
    expect(b).toEqual({
      condition: 'B',
      counted: 11,
      timeLimit: 1,
      costLimit: 0,
      refusals: 1,
      safetyStops: 0,
      permissionDenials: 11,
      apiRetries: 0,
    });
  });
});

describe('the groups of tasks', () => {
  it('counts the runs and the tasks by stratum, with no row for an empty stratum', () => {
    const rows = groupRows(study, (task) => task.stratum, STRATUM_ORDER);
    expect(rows.map((row) => [row.group, row.tasks])).toEqual([
      ['axe-core', 1],
      ['keyboard-and-focus', 2],
      ['control', 1],
    ]);
    // focus-ring and tab-order under C: 1 of 3 and 1 of 2 runs; the first not fixed, the second
    // a tie, so one task decided.
    expect(rows[1]?.cells.get('C')).toEqual({ counted: 5, fixed: 2, decided: 1, fixedTasks: 0 });
  });

  it('groups the tasks by what their hidden test shares with the server', () => {
    const groups = parseGroundTruth(GROUND_TRUTH_TEXT).map(sharedGroup);
    expect(groups).toEqual(['axe-core', 'a definition', 'neither', 'neither', 'neither']);
    const both = { definition: true, axeCore: true };
    expect(
      sharedGroup({ ...parseGroundTruth(GROUND_TRUTH_TEXT)[0]!, sharedWithServer: both }),
    ).toBe(SHARED_GROUPS[0]);
    const rows = groupRows(study, sharedGroup, SHARED_GROUPS);
    // tab-order and label-control under A: 2 of 3 and 3 of 3.
    expect(rows.at(-1)?.cells.get('A')).toEqual({
      counted: 6,
      fixed: 5,
      decided: 2,
      fixedTasks: 2,
    });
  });
});

describe('the grade by part', () => {
  it('counts each part of the runs that count, and the files put back or outside src/', () => {
    const [a, b] = partsRows(study);
    // A: 6 fixed, 5 that failed the defect's tests, and focus-ring 1, whose build failed.
    expect(a?.parts.expectedFailures).toEqual({ passed: 6, failed: 5, 'not-run': 1 });
    expect(a?.parts.build).toEqual({ passed: 11, failed: 1, 'not-run': 0 });
    expect([a?.restored, a?.outsideSrc, b?.restored, b?.outsideSrc]).toEqual([0, 1, 1, 0]);
  });
});

describe('the MCP servers', () => {
  it('counts the calls to the server of each condition, and to each of its tools', () => {
    const { servers, tools } = serverUse(study);
    // B: focus-ring 1 called nothing, alt-text 1 called 3 + 2 times and the other 9 runs 3 times.
    expect(servers).toEqual([
      {
        condition: 'B',
        server: 'wcag-evidence-mcp',
        counted: 11,
        runsCalling: 10,
        calls: 32,
        medianCalls: 3,
      },
      {
        condition: 'C',
        server: 'mcp-accessibility-scanner',
        counted: 11,
        runsCalling: 11,
        calls: 33,
        medianCalls: 3,
      },
    ]);
    expect(tools.map((row) => [row.tool, row.calls, row.runs])).toEqual([
      ['mcp__wcag-evidence-mcp__audit_route', 30, 10],
      ['mcp__wcag-evidence-mcp__explain_criterion', 2, 1],
      ['mcp__mcp-accessibility-scanner__scan_page', 33, 11],
    ]);
  });
});

describe('the models', () => {
  it('counts each model by condition and marks the runs that another model answered', () => {
    const { models, otherModel } = modelUse(study);
    // B: the failed session answered nothing, and two runs of B have no result.
    expect(models.filter((row) => row.condition === 'B')).toEqual([
      { condition: 'B', model: 'claude-haiku-5-5', asked: false, answered: 1, inUsage: 1 },
      { condition: 'B', model: 'claude-sonnet-5-5', asked: true, answered: 11, inUsage: 10 },
    ]);
    expect(otherModel).toHaveLength(1);
    expect(otherModel[0]).toMatchObject({ models: ['claude-haiku-5-5'], counts: true });
  });

  it('sorts by code units, the same on every machine', () => {
    expect(['b', 'B', 'a', 'a'].sort(byCodeUnits)).toEqual(['B', 'a', 'a', 'b']);
  });
});

describe('the attempts', () => {
  it('counts every attempt from every record, and the cost of each', () => {
    const [a, b] = attemptRows(study);
    // A: tab-order 3 took two attempts, the first cut by the usage limit, and alt-text 1 was
    // graded twice in one attempt: 14 records, 13 attempts of 0.20 USD.
    expect(a).toMatchObject({ runs: 12, attempts: 13, repeated: 1, regrades: 1 });
    // Both failures count, the grader's too, though a new grade of its attempt fixed the task.
    expect(a?.failures).toEqual({ 'before-agent': 0, session: 0, 'usage-limit': 1, grader: 1 });
    expect(a?.costUsd.total).toBeCloseTo(2.6, 12);
    expect(b?.costUsd).toMatchObject({ known: 10, unknown: 2 });
  });
});

describe('the runs flagged for review', () => {
  it('lists the runs whose last record marks a path, a command or the network', () => {
    expect(flaggedRuns(study).map((record) => [record.task, record.condition])).toEqual([
      ['alt-text', 'C'],
    ]);
  });

  it('lists a run whose change git could not read', () => {
    const records = [run('alt-text', 'A', 1), unreadableRun('alt-text', 'B', 1)];
    const both = readStudy(records, parseGroundTruth(GROUND_TRUTH_TEXT), EVERY_RUN);
    expect(flaggedRuns(both).map((record) => [record.task, record.condition])).toEqual([
      ['alt-text', 'B'],
    ]);
  });
});

describe('a run that failed before the agent', () => {
  it('has no session, so it enters no table of the models or of review', () => {
    const failed = run('alt-text', 'A', 2, {
      record: {
        agent: null,
        infrastructureFailure: { type: 'before-agent', detail: 'the app does not answer' },
        grade: null,
      },
    });
    const one = readStudy(
      [run('alt-text', 'A', 1), failed],
      parseGroundTruth(GROUND_TRUTH_TEXT),
      EVERY_RUN,
    );
    expect(conditionRows(one)[0]?.failures['before-agent']).toBe(1);
    expect(modelUse(one).models).toEqual([
      { condition: 'A', model: 'claude-sonnet-5-5', asked: true, answered: 1, inUsage: 1 },
    ]);
    expect(flaggedRuns(one)).toEqual([]);
  });

  it('gives no median of calls to a server with no run that counts', () => {
    const failed = run('alt-text', 'B', 1, {
      record: {
        agent: null,
        infrastructureFailure: { type: 'before-agent', detail: 'the server did not connect' },
        grade: null,
      },
    });
    const { servers, tools } = serverUse(
      readStudy([failed], parseGroundTruth(GROUND_TRUTH_TEXT), EVERY_RUN),
    );
    expect(servers).toMatchObject([{ condition: 'B', counted: 0, calls: 0 }]);
    expect(servers[0]?.medianCalls).toBeNaN();
    expect(tools).toEqual([]);
  });
});

describe('a dated id of the model asked for', () => {
  it('is the model asked for, and marks no run', () => {
    const dated = run('alt-text', 'A', 1, {
      session: { servedModels: ['claude-sonnet-5-5-20261101'] },
    });
    const { models, otherModel } = modelUse(
      readStudy([dated], parseGroundTruth(GROUND_TRUTH_TEXT), EVERY_RUN),
    );
    expect(models.map((row) => [row.model, row.asked, row.answered])).toEqual([
      ['claude-sonnet-5-5', true, 0],
      ['claude-sonnet-5-5-20261101', true, 1],
    ]);
    expect(otherModel).toEqual([]);
  });
});

describe('the grades of one attempt', () => {
  const pilot = { mode: 'pilot', study: 'pilot-1' } as const;

  it('counts the attempts graded more than once, and those whose verdict changed', () => {
    const records = [
      // Fixed, then not fixed, then a failure of the grader, which gives no verdict.
      run('pilot-heading', 'A', 1, { record: pilot }),
      run('pilot-heading', 'A', 1, { fixed: false, record: pilot }),
      run('pilot-heading', 'A', 1, {
        record: {
          ...pilot,
          infrastructureFailure: { type: 'grader', detail: 'Chromium did not start' },
          grade: null,
        },
      }),
      // The same verdict twice.
      run('pilot-heading', 'B', 1, { record: pilot }),
      run('pilot-heading', 'B', 1, { record: pilot }),
      // A new attempt is a new run, not a new grade, though its verdict differs.
      run('pilot-heading', 'C', 1, { fixed: false, record: pilot }),
      run('pilot-heading', 'C', 1, { record: { ...pilot, attempt: 2 } }),
    ];
    const { regraded, changed } = regrades(
      readStudy(records, parseGroundTruth(GROUND_TRUTH_TEXT), EVERY_RUN),
    );
    expect(regraded).toBe(2);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ earlier: [true], last: false });
    expect(changed[0]?.record).toMatchObject({ condition: 'A', repetition: 1, attempt: 1 });
  });

  it('lists every earlier verdict, and catches one that changed and came back', () => {
    const records = [true, false, true].map((fixed) =>
      run('pilot-heading', 'A', 1, { fixed, record: pilot }),
    );
    const { changed } = regrades(
      readStudy(records, parseGroundTruth(GROUND_TRUTH_TEXT), EVERY_RUN),
    );
    expect(changed.map(({ earlier, last }) => [earlier, last])).toEqual([[[true, false], true]]);
  });
});
