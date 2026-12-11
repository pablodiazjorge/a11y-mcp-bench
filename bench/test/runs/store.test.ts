// Tests of the results file: what an append writes, what a read refuses, and which record of a
// run a read keeps.

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '../../src/runs/record.ts';
import { appendRun, latestRuns, readLatestRuns, readRuns } from '../../src/runs/store.ts';
import { grade, record, session, sessionResult } from './fixtures.ts';

let folder: string;
let file: string;

beforeEach(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'run-store-')));
  file = join(folder, 'results.jsonl');
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** The lines of `records` as a results file holds them. */
function lines(...records: unknown[]): string {
  return records.map((value) => `${JSON.stringify(value)}\n`).join('');
}

/** A first attempt that failed before its first tool call, and was not graded. */
const failedAttempt = record({
  agent: session({
    mcpServers: null,
    servedModels: [],
    toolCalls: {},
    usageLimits: null,
    result: null,
  }),
  infrastructureFailure: { type: 'session', detail: 'no init event' },
  grade: null,
});

describe('appendRun', () => {
  it('creates the file and writes each record on a line of its own, which readRuns gives back', () => {
    const second = record({ condition: 'A', repetition: 3 });
    appendRun(file, record());
    appendRun(file, second);
    const text = readFileSync(file, 'utf8');
    expect(text.split('\n')).toHaveLength(3);
    expect(text.endsWith('\n')).toBe(true);
    expect(readRuns(file)).toEqual([record(), second]);
  });

  it('appends to an empty file', () => {
    writeFileSync(file, '');
    appendRun(file, record());
    expect(readRuns(file)).toEqual([record()]);
  });

  it('refuses a record that the schema refuses, and writes nothing', () => {
    const invalid = { ...record(), condition: 'D' } as unknown as RunRecord;
    expect(() => {
      appendRun(file, invalid);
    }).toThrow(/^not a run record: condition: /);
    expect(existsSync(file)).toBe(false);
    appendRun(file, record());
    const before = readFileSync(file, 'utf8');
    expect(() => {
      appendRun(file, record({ grade: null }));
    }).toThrow(/grade: a run with no infrastructure failure is graded/);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('refuses to append after a last line with no newline, which the record would join', () => {
    const unfinished = JSON.stringify(record()).slice(0, 80);
    writeFileSync(file, unfinished);
    expect(() => {
      appendRun(file, record());
    }).toThrow(/the last line has no newline, .*: remove that line, then read or append again$/);
    expect(readFileSync(file, 'utf8')).toBe(unfinished);
  });

  it('refuses to append a record of another study or mode than the first, and writes nothing', () => {
    appendRun(file, record());
    const before = readFileSync(file, 'utf8');
    expect(() => {
      appendRun(file, record({ study: 'study-2' }));
    }).toThrow(
      /results\.jsonl: a record of study-2 in study mode, in a file of study-1 in study mode$/,
    );
    expect(() => {
      appendRun(file, record({ mode: 'pilot', condition: 'C' }));
    }).toThrow(
      /results\.jsonl: a record of study-1 in pilot mode, in a file of study-1 in study mode$/,
    );
    expect(readFileSync(file, 'utf8')).toBe(before);
    appendRun(file, record({ condition: 'A' }));
    expect(readRuns(file)).toEqual([record(), record({ condition: 'A' })]);
  });
});

describe('readRuns', () => {
  it('gives no record for an empty file, and throws for a missing one', () => {
    writeFileSync(file, '');
    expect(readRuns(file)).toEqual([]);
    expect(() => readRuns(join(folder, 'missing.jsonl'))).toThrow(/ENOENT/);
  });

  it('names the line that is not JSON', () => {
    writeFileSync(file, `${lines(record())}{"format":1,\n${lines(record())}`);
    expect(() => readRuns(file)).toThrow(/results\.jsonl:2: not JSON: SyntaxError/);
  });

  it('names the line that is not a run record, and what is wrong with it', () => {
    writeFileSync(file, lines(record(), record(), { ...record(), repetition: 0 }));
    expect(() => readRuns(file)).toThrow(/results\.jsonl:3: not a run record: repetition: /);
    writeFileSync(file, lines(5));
    expect(() => readRuns(file)).toThrow(/results\.jsonl:1: not a run record: the record: /);
  });

  it('refuses an empty line, which no append writes', () => {
    writeFileSync(file, `${lines(record())}\n${lines(record())}`);
    expect(() => readRuns(file)).toThrow(/results\.jsonl:2: an empty line/);
  });

  it('refuses a last line with no newline, whose write may have stopped halfway', () => {
    writeFileSync(file, lines(record()) + JSON.stringify(record()));
    expect(() => readRuns(file)).toThrow(/the last line has no newline, .*: remove that line/);
  });

  it('refuses a file with the records of two studies, or of a study and a pilot', () => {
    writeFileSync(file, lines(record(), record({ condition: 'A' }), record({ study: 'study-2' })));
    expect(() => readRuns(file)).toThrow(
      /results\.jsonl:3: a record of study-2 in study mode, in a file of study-1 in study mode$/,
    );
    writeFileSync(file, lines(record(), record({ mode: 'pilot', condition: 'C' })));
    expect(() => readRuns(file)).toThrow(
      /results\.jsonl:2: a record of study-1 in pilot mode, in a file of study-1 in study mode$/,
    );
  });

  it('reads lines that end with a carriage return and a newline', () => {
    writeFileSync(file, lines(record(), record({ condition: 'C' })).replaceAll('\n', '\r\n'));
    expect(readRuns(file)).toEqual([record(), record({ condition: 'C' })]);
  });
});

describe('readLatestRuns', () => {
  it('keeps the last record of each run, in the order in which the runs first appear', () => {
    // The runs first appear as C, A, B: neither the order of their keys (A, B, C) nor that of
    // their last records (B, A, C).
    const agentC = session({ result: sessionResult({ costUsd: null }) }, 'C');
    const lintFailed = grade({ fixed: false, parts: { ...grade().parts, lint: 'failed' } });
    const firstC = record({ condition: 'C', agent: agentC, grade: lintFailed });
    const failedA = { ...failedAttempt, condition: 'A' as const };
    const onlyB = record();
    const retriedA = record({ condition: 'A', attempt: 2 });
    const regradedC = record({ condition: 'C', agent: agentC });
    for (const value of [firstC, failedA, onlyB, retriedA, regradedC]) appendRun(file, value);
    expect(readRuns(file)).toHaveLength(5);
    expect(readLatestRuns(file)).toEqual([regradedC, retriedA, onlyB]);
  });

  it('refuses an earlier attempt that would replace a later one, and keeps a new grade of the same', () => {
    const second = record({
      attempt: 2,
      grade: grade({ fixed: false, parts: { ...grade().parts, build: 'failed' } }),
    });
    expect(() => latestRuns([second, record({ attempt: 1 })])).toThrow(
      'study-1/example-description-contrast/B/1: attempt 1 cannot replace attempt 2',
    );
    const regraded = record({ attempt: 2 });
    expect(latestRuns([record(), second, regraded])).toEqual([regraded]);
  });

  it('keeps apart the runs of two studies with the same task, condition and repetition', () => {
    const first = record();
    const second = record({ study: 'study-2' });
    expect(latestRuns([first, second])).toEqual([first, second]);
  });

  it('refuses a pilot record that would replace a study record, and the reverse', () => {
    const pilot = record({ mode: 'pilot' });
    expect(() => latestRuns([record(), pilot])).toThrow(
      'study-1/example-description-contrast/B/1: a pilot record cannot replace a study record',
    );
    expect(() => latestRuns([pilot, record()])).toThrow(
      /a study record cannot replace a pilot record/,
    );
  });
});
