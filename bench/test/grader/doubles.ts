// The doubles of the grader's tests: tools that only record what they are asked, a clean app's
// run of the hidden suite, and the grading of a diff with them.

import type { Baseline, StepResult } from '../../src/defects/verify.ts';
import {
  gradeDiff,
  type Grading,
  type GradingTools,
  type UnitCopy,
} from '../../src/grader/grade.ts';
import { defect, EXAMPLE_METADATA } from '../defects/fixtures.ts';

export const EXPECTED = EXAMPLE_METADATA.expectedFailures;
export const REGRESSION = 'fixtures/shop-e2e/tests/cart.test.ts > desktop > cart';
export const DIFF = new TextEncoder().encode('the diff\n');
export const OK: StepResult = { ok: true, output: '' };
/** Where the doubles say that their copy lies, which a log must not show. */
export const COPY = ['C:', 'grading', 'copy'].join('/');

/** The clean app's run: every hidden test passes. */
export const BASELINE: Baseline = {
  app: 'the app',
  suite: 'the suite',
  tests: new Map([...EXPECTED, REGRESSION].map((name) => [name, 'passed' as const])),
};

/** The hidden suite after the change: `failing` fail, the rest pass. */
export function suite(...failing: string[]) {
  return () =>
    Promise.resolve({
      ok: true as const,
      tests: new Map(
        [...BASELINE.tests.keys()].map((name) => [
          name,
          failing.includes(name) ? ('failed' as const) : ('passed' as const),
        ]),
      ),
    });
}

/** The listing of `git apply --numstat --summary` for a diff that changes `paths` of the app. */
export function listing(...paths: string[]): string {
  return paths.map((path) => `1\t1\tfixtures/shop/${path}\n`).join('');
}

/** What a test changes in the tools: those of the grading copy, and two of the unit tests' copy. */
export type Changes = Partial<GradingTools> &
  Partial<Pick<UnitCopy, 'checkIsolation' | 'unitTests'>>;

/**
 * Tools of a copy whose app holds `files`, by their paths from its root, and that answer as
 * `changes` say. The unit tests' copy answers as the grading copy does, `changes` included. They
 * record the calls, and the files that the grader puts back in each copy.
 */
export function tools(changes: Changes = {}, files: Record<string, string> = {}) {
  const { checkIsolation, unitTests, ...own } = changes;
  const calls: string[] = [];
  const app = new Map(Object.entries(files).map(([path, text]) => [path, text]));
  const put: [string, string | null][] = [];
  const unitPut: [string, string | null][] = [];
  const step = (name: string) => () => {
    calls.push(name);
    return Promise.resolve(OK);
  };
  const recorded =
    <T>(name: string, then: () => Promise<T>) =>
    () => {
      calls.push(name);
      return then();
    };
  const list =
    own.listDiff ??
    (() => Promise.resolve({ ok: true, output: '', stdout: listing('src/app/app.ts') }));
  const readApp = (path: string) => {
    const text = app.get(path);
    return text === undefined ? null : new TextEncoder().encode(text);
  };
  const putIn = (into: [string, string | null][]) => (path: string, bytes: Uint8Array | null) => {
    into.push([path, bytes === null ? null : new TextDecoder().decode(bytes)]);
  };
  const unitCopy = (): UnitCopy => {
    calls.push('unit copy');
    return {
      applyPatch: own.applyPatch ?? step('unit patch'),
      listDiff: recorded('unit list', list),
      applyDiff: own.applyDiff ?? step('unit apply'),
      readApp: own.readApp ?? readApp,
      putApp: own.putApp ?? putIn(unitPut),
      checkIsolation: checkIsolation ?? step('checkIsolation'),
      unitTests: unitTests ?? step('unit tests'),
      remove: () => calls.push('unit removed'),
    };
  };
  const value: GradingTools = {
    applyPatch: step('patch'),
    build: step('build'),
    lint: step('lint'),
    hiddenSuite: recorded('hidden suite', suite()),
    readFile: () => '',
    appDigest: () => 'the app',
    suiteDigest: () => 'the suite',
    places: { copy: COPY },
    listDiff: recorded('list', list),
    applyDiff: step('apply'),
    readApp,
    putApp: putIn(put),
    unitCopy,
    cleanSuite: recorded('clean suite', suite()),
    ...own,
  };
  return { value, calls, put, unitPut };
}

export function grade(value: GradingTools, diff = DIFF, metadata = {}): Promise<Grading> {
  return gradeDiff({ defect: defect(metadata), diff, tools: value, baseline: BASELINE });
}

/** The grade of a grading that reached one. */
export function graded(grading: Grading) {
  if (!grading.ok) throw new Error(`the grader stopped: ${grading.message}`);
  return grading.grade;
}
