// Tests of `npm run report`: the reference report of the study made by hand, written from a real
// results file; the same file giving the same report; and the arguments that the command refuses.
// The numbers of the reference report are checked by hand in `paired.test.ts` and
// `tables.test.ts`. After a change to the report's text, rewrite it with
// `npx vitest run bench/test/report/report.test.ts --update` and read its diff before keeping it.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  main,
  parseArguments,
  REAL,
  reportOptionsOf,
  resolveOptions,
  ROOT,
  settingsOptions,
  type Context,
} from '../../scripts/report.ts';
import type { StudySettings } from '../../src/runner/settings.ts';
import { settings } from '../runner/support.ts';
import type { RunRecord } from '../../src/runs/record.ts';
import { appendRun } from '../../src/runs/store.ts';
import { record } from '../runs/fixtures.ts';
import { GROUND_TRUTH as GROUND_TRUTH_PATH } from '../../src/defects/ground-truth.ts';
import { parseGroundTruth, PILOT_OPTIONS, type ReportOptions } from '../../src/report/outcomes.ts';
import { GROUND_TRUTH_TEXT, run, STUDY_FLAGS, STUDY_OPTIONS, studyRecords } from './fixtures.ts';

/** The reference report of the study made by hand, next to this file. */
const EXPECTED = './expected-report.md';

let folder: string;

beforeEach(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'report-')));
  writeFileSync(join(folder, 'ground-truth.json'), GROUND_TRUTH_TEXT);
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A context in the test's folder that records what the command prints. */
function context(preregistered: Partial<ReportOptions> | null = null): {
  value: Context;
  printed: string[];
} {
  const printed: string[] = [];
  return {
    value: {
      root: ROOT,
      cwd: folder,
      print: (text) => printed.push(text),
      preregistered: () => preregistered,
    },
    printed,
  };
}

/** Writes `records` to `results.jsonl` in the test's folder, one append at a time. */
function results(records: readonly RunRecord[] = studyRecords()): void {
  writeFileSync(join(folder, 'results.jsonl'), '');
  for (const value of records) appendRun(join(folder, 'results.jsonl'), value);
}

const GROUND = ['--ground-truth', 'ground-truth.json'];

/** The ground truth of the tests and the options of the reference report. */
const STUDY = [...GROUND, ...STUDY_FLAGS];

describe('npm run report', () => {
  it('writes the reference report of the study made by hand', async () => {
    results();
    const { value, printed } = context();
    await expect(main(['results.jsonl', ...STUDY, '--out', 'report.md'], value)).resolves.toBe(0);
    await expect(readFileSync(join(folder, 'report.md'), 'utf8')).toMatchFileSnapshot(EXPECTED);
    expect(printed).toEqual(['wrote report.md, from 36 runs']);
  });

  it('gives the same report from the same file, and prints it with no --out', async () => {
    results();
    const first = context();
    const second = context();
    await main(['results.jsonl', ...STUDY], first.value);
    await main([join(folder, 'results.jsonl'), ...STUDY], second.value);
    expect(first.printed).toEqual(second.printed);
    const expected = readFileSync(fileURLToPath(new URL(EXPECTED, import.meta.url)), 'utf8');
    expect(first.printed).toEqual([expected.trimEnd()]);
  });

  it("reads the repository's ground truth by default", async () => {
    // A study task of the repository, which the ground truth of the tests does not hold.
    const tasks = parseGroundTruth(readFileSync(join(ROOT, GROUND_TRUTH_PATH), 'utf8'));
    const task = tasks.find(({ kind }) => kind === 'study');
    if (task === undefined) throw new Error('the repository has no study task');
    results([record({ task: task.id, stratum: task.stratum })]);
    const { value, printed } = context();
    await main(['results.jsonl', ...STUDY_FLAGS], value);
    expect(printed[0]).toContain(`\`${task.id}\``);
    expect(printed[0]).not.toContain('`alt-text`');
  });

  it('passes the options to the report', async () => {
    results();
    const { value, printed } = context();
    const options = [
      '--repetitions',
      '3',
      '--strata',
      'axe-core,angular-context',
      '--other-model',
      'leave-out',
      '--cost-cap',
      '7.5',
    ];
    await main(['results.jsonl', ...GROUND, ...options], value);
    expect(printed[0]).toContain('- **Runs planned per task and condition:** 3.');
    expect(printed[0]).toContain(
      '- **Strata in the paired analyses:** `axe-core`, `angular-context`.',
    );
    expect(printed[0]).toContain('they do not count.');
    expect(printed[0]).toContain('- **Cost cap of a run:** 7.50 USD');
  });

  it("prints through the console, and reads the repository's settings files", () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      REAL.print('a line');
      expect(log).toHaveBeenCalledWith('a line');
    } finally {
      log.mockRestore();
    }
    // It reads the repository's `bench/study/`: the pilot's file is named `pilot.json`, not after
    // its study, `pilot-1`, which a pilot's report never needs.
    expect(REAL.preregistered('pilot-1')).toBeNull();
    expect(() => REAL.preregistered('pilot')).toThrow('holds the settings of pilot-1');
  });
});

describe("the options in a study's settings file", () => {
  /** Writes the settings of `study` to `bench/study/<name>.json` under the test's folder. */
  function settingsFile(name: string, changes: Partial<StudySettings> = {}): void {
    mkdirSync(join(folder, 'bench', 'study'), { recursive: true });
    const value = settings({ mode: 'study', study: name, maxBudgetUsd: 10, ...changes });
    writeFileSync(join(folder, 'bench', 'study', `${name}.json`), JSON.stringify(value));
  }

  it("are a study's runs planned, strata, choice for another model and cost cap", () => {
    settingsFile('study-9');
    expect(settingsOptions(folder, 'study-9')).toEqual({
      repetitions: 1,
      pairedStrata: ['axe-core', 'keyboard-and-focus', 'angular-context'],
      otherModel: 'count',
      costCapUsd: 10,
    });
    expect(settingsOptions(folder, 'study-8')).toBeNull();
  });

  it("are none in a pilot's settings", () => {
    expect(reportOptionsOf(settings())).toBeNull();
    expect(reportOptionsOf(settings({ mode: 'study', study: 'study-1' }))).toMatchObject({
      otherModel: 'count',
      costCapUsd: 5,
    });
  });

  it('refuse a file that holds another study, and a name that is not one', () => {
    settingsFile('study-9', { study: 'study-7' });
    expect(() => settingsOptions(folder, 'study-9')).toThrow(
      'bench/study/study-9.json holds the settings of study-7',
    );
    expect(() => settingsOptions(folder, '../study-9')).toThrow("not a study's name: ../study-9");
  });

  it('give a study its report with no flag, and refuse a flag that contradicts them', async () => {
    results();
    settingsFile('study-1', {
      repetitions: 3,
      pairedStrata: ['angular-context', 'keyboard-and-focus', 'axe-core'],
      maxBudgetUsd: 5,
    });
    const fromFile: Context = {
      ...context().value,
      preregistered: (study) => settingsOptions(folder, study),
    };
    const printed: string[] = [];
    await main(['results.jsonl', ...GROUND], { ...fromFile, print: (text) => printed.push(text) });
    const flags = context();
    await main(['results.jsonl', ...STUDY], flags.value);
    expect(printed).toEqual(flags.printed);
    await expect(main(['results.jsonl', ...GROUND, '--cost-cap', '6'], fromFile)).rejects.toThrow(
      '--cost-cap 6 contradicts the preregistration, which fixes 5',
    );
  });
});

describe("the options of a study's report", () => {
  it.each([
    ['--repetitions', 0],
    ['--strata', 2],
    ['--other-model', 4],
    ['--cost-cap', 6],
  ])('fail with no %s and no preregistration that fixes it', async (flag, index) => {
    results();
    const given = STUDY_FLAGS.filter((_, at) => at !== index && at !== index + 1);
    await expect(main(['results.jsonl', ...GROUND, ...given], context().value)).rejects.toThrow(
      `a study's report takes no default for what its preregistration fixes: give ${flag}, or a preregistration that fixes it`,
    );
  });

  it('names every option missing', async () => {
    results();
    await expect(main(['results.jsonl', ...GROUND], context().value)).rejects.toThrow(
      'give --repetitions, --strata, --other-model, --cost-cap, or a preregistration that fixes them',
    );
  });

  it('come from the preregistration, which a flag may repeat in any order', async () => {
    results();
    const fixed = context(STUDY_OPTIONS);
    await main(['results.jsonl', ...GROUND], fixed.value);
    const flags = context();
    await main(['results.jsonl', ...STUDY], flags.value);
    expect(fixed.printed).toEqual(flags.printed);
    const strata = [...STUDY_OPTIONS.pairedStrata].reverse().join(',');
    const repeated = context(STUDY_OPTIONS);
    await main(['results.jsonl', ...GROUND, '--strata', strata], repeated.value);
    expect(repeated.printed).toEqual(flags.printed);
  });

  it('fail when a flag contradicts the preregistration', async () => {
    results();
    const { value } = context(STUDY_OPTIONS);
    await expect(
      main(['results.jsonl', ...GROUND, '--other-model', 'leave-out'], value),
    ).rejects.toThrow('--other-model leave-out contradicts the preregistration, which fixes count');
  });

  it("take the pilot's options for those not given in a pilot, and in an empty file", () => {
    expect(resolveOptions('pilot', {}, null)).toEqual(PILOT_OPTIONS);
    expect(resolveOptions('pilot', { repetitions: 5 }, null)).toEqual({
      ...PILOT_OPTIONS,
      repetitions: 5,
    });
    expect(resolveOptions(null, {}, null)).toEqual(PILOT_OPTIONS);
  });

  it('let a pilot report with no flag, and never look for its preregistration', async () => {
    const pilot = { mode: 'pilot', study: 'pilot-1' } as const;
    results([run('pilot-heading', 'A', 1, { record: pilot })]);
    const { value, printed } = context(STUDY_OPTIONS);
    await main(['results.jsonl', ...GROUND], value);
    expect(printed[0]).toContain('none given, so the outcome of a task reads the runs that count');
  });
});

describe('the arguments of npm run report', () => {
  it('reads the file and the flags, and fills in no option', () => {
    expect(parseArguments(['results.jsonl'])).toEqual({
      results: 'results.jsonl',
      out: null,
      groundTruth: null,
      options: {},
    });
    expect(
      parseArguments(['--out', 'r.md', 'f.jsonl', '--repetitions', '5', '--other-model', 'count']),
    ).toMatchObject({ results: 'f.jsonl', out: 'r.md', options: { repetitions: 5 } });
  });

  it.each([
    ['no file', []],
    ['two files', ['a.jsonl', 'b.jsonl']],
    ['a flag with no value', ['a.jsonl', '--out']],
    ['an unknown flag', ['a.jsonl', '--publish', 'x']],
    ['a flag twice', ['a.jsonl', '--out', 'x', '--out', 'y']],
  ])('refuses %s', (_, args) => {
    expect(() => parseArguments(args)).toThrow('usage: npm run report -- <results file>');
  });

  it.each([
    [['--repetitions', '0'], '--repetitions takes a positive whole number, not "0"'],
    [['--repetitions', '2.5'], 'not "2.5"'],
    [['--strata', 'axe-core,axe'], '--strata takes strata among control, angular-context'],
    [['--other-model', 'drop'], '--other-model takes count or leave-out, not "drop"'],
    [['--cost-cap', '0'], '--cost-cap takes a positive number of USD, not "0"'],
    [['--cost-cap', '-1'], 'not "-1"'],
    [['--cost-cap', 'five'], 'not "five"'],
  ])('refuses %j', (flag, message) => {
    expect(() => parseArguments(['a.jsonl', ...flag])).toThrow(message);
  });
});
