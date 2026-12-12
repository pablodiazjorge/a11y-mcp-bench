// Tests of a grading session and of `npm run grade`, with copies and tools that only record what
// they are asked to do: one baseline, each saved diff on a copy of its own, every copy removed.

import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, REAL, ROOT as SCRIPT_ROOT, type Context } from '../../scripts/grade.ts';
import { ToolFailure, type StepResult } from '../../src/defects/verify.ts';
import { diffSha256, GRADER_FAILURES, type GradingTools } from '../../src/grader/grade.ts';
import { gradeSavedDiff, sessionBaseline, type GradingCopies } from '../../src/grader/tools.ts';
import { defect, EXAMPLE_METADATA, ROOT, tree } from '../defects/fixtures.ts';

const ID = EXAMPLE_METADATA.id;
const OK: StepResult = { ok: true, output: '' };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});

/** A folder with a saved diff of `text`, and its path. */
function savedDiff(text = 'a diff\n'): string {
  const folder = tree({ 'agent.diff': text });
  cleanups.push(folder.remove);
  return join(folder.root, 'agent.diff');
}

/**
 * Copies that record which are made and removed, whose tools pass everything: the hidden suite
 * passes in full, a diff changes one file of the source. `changes` replace any of them.
 */
function copies(changes: Partial<GradingCopies> = {}, failing: readonly string[] = []) {
  const made: string[] = [];
  const removed: string[] = [];
  const pass = () => Promise.resolve(OK);
  const ofApp = {
    applyPatch: pass,
    listDiff: () =>
      Promise.resolve({ ok: true, output: '', stdout: '1\t1\tfixtures/shop/src/a.ts\n' }),
    applyDiff: pass,
    readApp: () => null,
    putApp: () => undefined,
  };
  const tools = (): GradingTools & { unitTests: () => Promise<StepResult> } => ({
    ...ofApp,
    build: pass,
    lint: pass,
    unitTests: pass,
    unitCopy: () => ({ ...ofApp, checkIsolation: pass, unitTests: pass, remove: () => undefined }),
    hiddenSuite: () =>
      Promise.resolve({
        ok: true as const,
        tests: new Map(
          EXAMPLE_METADATA.expectedFailures.map((name) => [
            name,
            failing.includes(name) ? ('failed' as const) : ('passed' as const),
          ]),
        ),
      }),
    readFile: () => '',
    appDigest: () => 'the app',
    suiteDigest: () => 'the suite',
    places: {},
    // The session never runs past a limit here.
    cleanSuite: () => Promise.resolve({ ok: false, problem: 'not run' }),
  });
  const value: GradingCopies = {
    makeCopy: () => {
      const copy = `copy-${String(made.length + 1)}`;
      made.push(copy);
      return copy;
    },
    removeCopy: (copy) => removed.push(copy),
    cleanTools: tools,
    tools,
    cleanUnits: () => ({ checkIsolation: pass, unitTests: pass, remove: () => undefined }),
    ...changes,
  };
  return { value, made, removed };
}

const BASELINE = {
  app: 'the app',
  suite: 'the suite',
  tests: new Map(EXAMPLE_METADATA.expectedFailures.map((name) => [name, 'passed' as const])),
};

describe('sessionBaseline and gradeSavedDiff', () => {
  it('make the baseline and grade a saved diff, each on a copy that is removed afterwards', async () => {
    const { value, made, removed } = copies();
    const baseline = await sessionBaseline(ROOT, value);
    const diffFile = savedDiff();
    const grading = await gradeSavedDiff(
      { root: ROOT, defect: defect(), diffFile, baseline: BASELINE },
      value,
    );

    expect(baseline).toStrictEqual({ ok: true, baseline: BASELINE });
    expect(grading).toMatchObject({
      ok: true,
      grade: { fixed: true, diffSha256: diffSha256(new TextEncoder().encode('a diff\n')) },
    });
    expect(made).toStrictEqual(['copy-1', 'copy-2']);
    expect(removed).toStrictEqual(made);
  });

  it('stop as a failure of the grader when the defect tooling refuses a copy', async () => {
    const { value } = copies({
      makeCopy: () => {
        throw new ToolFailure("the app's files must have LF line endings");
      },
    });
    const stopped = { ok: false, failure: { type: 'grader', detail: GRADER_FAILURES.tools } };

    expect(await sessionBaseline(ROOT, value)).toMatchObject(stopped);
    expect(
      await gradeSavedDiff(
        { root: ROOT, defect: defect(), diffFile: savedDiff(), baseline: BASELINE },
        value,
      ),
    ).toMatchObject(stopped);
  });

  it('remove the copy after an error of the grader, which they let through', async () => {
    const bug = () => {
      throw new Error('a bug of the grader');
    };
    const { value, removed } = copies({ cleanTools: bug, tools: bug });

    await expect(sessionBaseline(ROOT, value)).rejects.toThrow('a bug of the grader');
    await expect(
      gradeSavedDiff(
        { root: ROOT, defect: defect(), diffFile: savedDiff(), baseline: BASELINE },
        value,
      ),
    ).rejects.toThrow('a bug of the grader');
    expect(removed).toStrictEqual(['copy-1', 'copy-2']);
  });
});

describe('npm run grade', () => {
  function context(value: GradingCopies) {
    const printed: string[] = [];
    const result: Context = { root: ROOT, print: (line) => printed.push(line), copies: value };
    return { value: result, printed };
  }

  it('grades each saved diff with one baseline, and prints one line of JSON for each', async () => {
    const good = savedDiff('a good diff\n');
    const bad = savedDiff('a bad diff\n');
    let graded = 0;
    const fixing = copies();
    const failing = copies({}, EXAMPLE_METADATA.expectedFailures);
    const { value, printed } = context({
      ...fixing.value,
      // The second diff leaves the defect.
      tools: (...args) =>
        graded++ === 0 ? fixing.value.tools(...args) : failing.value.tools(...args),
    });

    expect(await main([ID, good, ID, bad], value)).toBe(0);
    expect(printed.map((line) => JSON.parse(line) as unknown)).toMatchObject([
      { task: ID, grade: { fixed: true } },
      { task: ID, grade: { fixed: false, parts: { expectedFailures: 'failed' } } },
    ]);
  });

  it('exits with 1, and prints why, when the baseline or a grading stops', async () => {
    const baseline = context(
      copies({
        cleanTools: () => ({
          ...copies().value.cleanTools(ROOT, ''),
          hiddenSuite: () => Promise.resolve({ ok: false as const, problem: 'no browser' }),
        }),
      }).value,
    );
    const grading = context(
      copies({
        tools: () => ({
          ...copies().value.tools(ROOT, '', defect(), ''),
          applyDiff: () => Promise.resolve({ ok: false, output: 'it does not apply' }),
        }),
      }).value,
    );

    expect(await main([ID, savedDiff()], baseline.value)).toBe(1);
    expect(baseline.printed).toStrictEqual([
      JSON.stringify({ failure: { type: 'grader', detail: GRADER_FAILURES.baseline } }),
      'the hidden suite did not run on the clean app: no browser',
    ]);
    expect(await main([ID, savedDiff()], grading.value)).toBe(1);
    expect(grading.printed).toStrictEqual([
      JSON.stringify({ task: ID, failure: { type: 'grader', detail: GRADER_FAILURES.apply } }),
      'it does not apply',
    ]);
  });

  it('refuses arguments that are not pairs of a task and a diff, and a task it does not know', async () => {
    const { value } = context(copies().value);

    await expect(main([], value)).rejects.toThrow(/^usage: npm run grade/);
    await expect(main([ID], value)).rejects.toThrow(/^usage: npm run grade/);
    await expect(main(['no-such-defect', 'a.diff'], value)).rejects.toThrow(
      'no well-formed defect named no-such-defect',
    );
  });

  it('runs on the repository, with the real copies, and prints to the console', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    REAL.print('a line');

    expect(REAL.root).toBe(SCRIPT_ROOT);
    // The real tools of a grading copy, which the session gives each saved diff.
    expect(REAL.copies.tools(ROOT, 'copy', defect(), 'agent.diff').places).toMatchObject({
      copy: 'copy',
      repo: ROOT,
    });
    expect(SCRIPT_ROOT).toBe(ROOT);
    expect(log).toHaveBeenCalledWith('a line');
  });
});
