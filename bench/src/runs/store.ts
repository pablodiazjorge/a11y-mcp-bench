// The results file of a study: one run record per line (JSONL, a JSON object on each line),
// appended after each run and never rewritten. A new attempt or a new grade appends a record with
// the same key, and a read keeps the last record of each key, so the file also keeps every
// earlier attempt. A file holds the records of one study, in one mode, so that the runs of a pilot
// never mix with those of a study (ADR 0002, rule 5).
//
// Adapted from rea-lab, by the same author, under the MIT license: its `bench/run.ts` appends each
// record, and `readRecords`, in its `bench/report.ts`, keeps the last record of each key:
// https://github.com/pablodiazjorge/rea-lab/blob/dc8459f10183e306bc04a0aae2bcbb418e9ede55/bench/report.ts
// What changed:
// - every record is checked against the schema when it is written and when it is read;
// - a line that is empty, is not JSON or is not a record is an error that names the line, where
//   rea-lab skipped empty lines and stopped at a line that was not JSON without naming it;
// - a file whose last line has no newline is refused, for reading and for appending, since its
//   write may have stopped halfway and the next record would join it;
// - the key comes from the record's study, task, condition and repetition, not from a field of
//   its own;
// - a file with two studies or two modes is refused, for reading and for appending, and so is a
//   record that would replace a later attempt or a record of the other mode;
// - the records come back in the order in which their keys first appear, not sorted by key.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import type * as z from 'zod';
import { runKey, runRecordSchema, type RunRecord } from './record.ts';

/** Why a file with an unfinished last line is refused, and what to do. */
const UNFINISHED =
  'the last line has no newline, so its write may have stopped halfway: remove that line, then read or append again';

function listIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'the record'}: ${issue.message}`)
    .join('; ');
}

/** The record on `line`, which `where` names in an error. */
function parseLine(line: string, where: string): RunRecord {
  if (line.trim() === '') throw new Error(`${where}: an empty line`);
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (error) {
    throw new Error(`${where}: not JSON: ${String(error)}`, { cause: error });
  }
  const parsed = runRecordSchema.safeParse(value);
  if (!parsed.success) throw new Error(`${where}: not a run record: ${listIssues(parsed.error)}`);
  return parsed.data;
}

/** Throws if `record` belongs to another study or mode than `first`, the file's first record. */
function requireSameStudy(first: RunRecord, record: RunRecord, where: string): void {
  if (record.study !== first.study || record.mode !== first.mode) {
    throw new Error(
      `${where}: a record of ${record.study} in ${record.mode} mode, in a file of ${first.study} in ${first.mode} mode`,
    );
  }
}

/**
 * Appends `record` to the results file `file`, which it creates if it is missing. It throws, and
 * writes nothing, if the record does not match the schema, if the file's last line is unfinished,
 * or if its first record belongs to another study or mode, since the file could not be read after.
 */
export function appendRun(file: string, record: RunRecord): void {
  const parsed = runRecordSchema.safeParse(record);
  if (!parsed.success) throw new Error(`not a run record: ${listIssues(parsed.error)}`);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (text !== '') {
    if (!text.endsWith('\n')) throw new Error(`${file}: ${UNFINISHED}`);
    requireSameStudy(parseLine(text.slice(0, text.indexOf('\n')), `${file}:1`), parsed.data, file);
  }
  appendFileSync(file, `${JSON.stringify(parsed.data)}\n`);
}

/**
 * Every record of the results file `file`, in the order of its lines, with earlier attempts and
 * grades. It throws on the first line that is empty, is not JSON, is not a record, or belongs to
 * another study or mode than the first line, and when the last line has no newline.
 */
export function readRuns(file: string): RunRecord[] {
  const text = readFileSync(file, 'utf8');
  if (text === '') return [];
  if (!text.endsWith('\n')) throw new Error(`${file}: ${UNFINISHED}`);
  const records: RunRecord[] = [];
  for (const [index, line] of text.slice(0, -1).split('\n').entries()) {
    const where = `${file}:${String(index + 1)}`;
    const record = parseLine(line, where);
    const [first] = records;
    if (first !== undefined) requireSameStudy(first, record, where);
    records.push(record);
  }
  return records;
}

/**
 * The last record of each key (`runKey`), in the order in which the keys first appear. It throws
 * if a record would replace a later attempt, or a record of the other mode, since a pilot run
 * never enters an analysis (ADR 0002, rule 5).
 */
export function latestRuns(records: readonly RunRecord[]): RunRecord[] {
  const latest = new Map<string, RunRecord>();
  for (const record of records) {
    const key = runKey(record);
    const earlier = latest.get(key);
    if (earlier !== undefined && earlier.mode !== record.mode) {
      throw new Error(`${key}: a ${record.mode} record cannot replace a ${earlier.mode} record`);
    }
    if (earlier !== undefined && record.attempt < earlier.attempt) {
      throw new Error(
        `${key}: attempt ${String(record.attempt)} cannot replace attempt ${String(earlier.attempt)}`,
      );
    }
    latest.set(key, record);
  }
  return [...latest.values()];
}

/** The last record of each key in the results file `file`, which is what an analysis reads. */
export function readLatestRuns(file: string): RunRecord[] {
  return latestRuns(readRuns(file));
}
