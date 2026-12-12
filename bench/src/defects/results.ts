// Reads the report that Vitest writes with `--reporter=json` after a run of the hidden suite. A
// run that did not happen must not read as a green one, so anything but a list of tests that each
// passed or failed is a failure of the tool, not of the defect.

import { relative } from 'node:path';
import * as z from 'zod';

/** The outcome of each hidden test, by its name (`schema.ts`, `hiddenTest`). */
export type SuiteRun =
  | { readonly ok: true; readonly tests: ReadonlyMap<string, 'passed' | 'failed'> }
  /** A run that failed; `timedOut` when it ran past the limit that the grader gives it. */
  | { readonly ok: false; readonly problem: string; readonly timedOut?: true };

/** The parts of Vitest's JSON report that this reads; it ignores the rest. */
const reportSchema = z.object({
  testResults: z
    .array(
      z.object({
        name: z.string(),
        status: z.string().optional(),
        message: z.string().optional(),
        assertionResults: z
          .array(
            z.object({
              ancestorTitles: z.array(z.string()),
              title: z.string(),
              status: z.string(),
            }),
          )
          .optional(),
      }),
    )
    .min(1),
});

/**
 * The outcome of every hidden test in a Vitest report, named from the root of the repository at
 * `root` with `/`, so that a name is the same on every machine.
 */
export function readSuiteReport(report: unknown, root: string): SuiteRun {
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success) return { ok: false, problem: 'the report lists no test file' };
  const tests = new Map<string, 'passed' | 'failed'>();
  for (const file of parsed.data.testResults) {
    const path = relative(root, file.name).replaceAll('\\', '/');
    // Vitest leaves `message` empty when only tests fail, and fills it when the file itself
    // failed, such as a hook that could not start the browser.
    if (file.message !== undefined && file.message !== '') {
      return { ok: false, problem: `${path} failed outside its tests: ${file.message}` };
    }
    const assertions = file.assertionResults ?? [];
    if (assertions.length === 0) {
      return { ok: false, problem: `${path} ran no test: ${file.status ?? 'no reason given'}` };
    }
    for (const { ancestorTitles, title, status } of assertions) {
      const name = [path, ...ancestorTitles, title].join(' > ');
      if (status !== 'passed' && status !== 'failed') {
        return { ok: false, problem: `${name} did not run: ${status}` };
      }
      if (tests.has(name)) return { ok: false, problem: `two hidden tests share the name ${name}` };
      tests.set(name, status);
    }
  }
  return { ok: true, tests };
}

/** The names of the tests of a run that failed. */
export function failedTests(tests: ReadonlyMap<string, 'passed' | 'failed'>): string[] {
  return [...tests]
    .filter(([, status]) => status === 'failed')
    .map(([name]) => name)
    .sort();
}
