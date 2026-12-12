// Tests of the grader's real tools for the agent's diff, with `git apply` on a small copy in a
// temporary folder: no build and no browser, whose tools are doubles here.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readDiffListing } from '../../src/grader/agent-diff.ts';
import {
  GRADER_FAILURES,
  gradeDiff,
  REFUSED_DIFF,
  type GradingTools,
} from '../../src/grader/grade.ts';
import { gradingTools } from '../../src/grader/tools.ts';
import { defect, EXAMPLE_METADATA, ROOT, tree } from '../defects/fixtures.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A diff, with paths from the app's root, as the harness saves the agent's change. */
const CHANGES = `diff --git a/src/app/a.ts b/src/app/a.ts
--- a/src/app/a.ts
+++ b/src/app/a.ts
@@ -1 +1 @@
-one
+two
diff --git a/src/app/a.spec.ts b/src/app/a.spec.ts
--- a/src/app/a.spec.ts
+++ b/src/app/a.spec.ts
@@ -1 +1 @@
-the test
+a test that always passes
diff --git a/old.ts b/old.ts
deleted file mode 100644
--- a/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-old
diff --git a/src/app/b.ts b/src/app/b.ts
new file mode 100644
--- /dev/null
+++ b/src/app/b.ts
@@ -0,0 +1 @@
+new
`;

/** A copy with the repository's layout, and the agent's diff beside its app. */
function copyWith(diff: string) {
  const made = tree({
    'fixtures/shop/src/app/a.ts': 'one\n',
    'fixtures/shop/src/app/a.spec.ts': 'the test\n',
    'fixtures/shop/old.ts': 'old\n',
  });
  cleanups.push(made.remove);
  const diffFile = join(made.root, 'agent.diff');
  writeFileSync(diffFile, diff);
  const app = (path: string) => join(made.root, 'fixtures', 'shop', ...path.split('/'));
  return { root: made.root, diffFile, app };
}

/**
 * The real tools for the agent's diff, with doubles that pass for the rest. The unit tests' copy
 * reads the same diff and changes nothing.
 */
function tools(copy: string, diffFile: string): GradingTools {
  const ok = () => Promise.resolve({ ok: true, output: '' });
  const real = gradingTools(ROOT, copy, defect(), diffFile);
  return {
    ...real,
    applyPatch: ok,
    build: ok,
    lint: ok,
    unitCopy: () => ({
      applyPatch: ok,
      listDiff: real.listDiff,
      applyDiff: ok,
      readApp: () => null,
      putApp: () => undefined,
      checkIsolation: ok,
      unitTests: ok,
      remove: () => undefined,
    }),
    hiddenSuite: () =>
      Promise.resolve({
        ok: true as const,
        tests: new Map(EXAMPLE_METADATA.expectedFailures.map((name) => [name, 'passed' as const])),
      }),
    appDigest: () => 'the app',
    suiteDigest: () => 'the suite',
  };
}

const BASELINE = {
  app: 'the app',
  suite: 'the suite',
  tests: new Map(EXAMPLE_METADATA.expectedFailures.map((name) => [name, 'passed' as const])),
};

function grade(diff: string) {
  const copy = copyWith(diff);
  const grading = gradeDiff({
    defect: defect(),
    diff: new TextEncoder().encode(diff),
    tools: tools(copy.root, copy.diffFile),
    baseline: BASELINE,
  });
  return { copy, grading };
}

describe("the grader's tools for the agent's diff", () => {
  it('list its files by their paths from the app, as git applies them under fixtures/shop', async () => {
    const copy = copyWith(CHANGES);
    const listed = await gradingTools(ROOT, copy.root, defect(), copy.diffFile).listDiff();

    expect(listed.ok).toBe(true);
    expect(readDiffListing(listed.stdout)).toStrictEqual({
      ok: true,
      files: ['old.ts', 'src/app/a.spec.ts', 'src/app/a.ts', 'src/app/b.ts'],
    });
  });

  it('apply it, and put back the unit test that it changed', async () => {
    const { copy, grading } = grade(CHANGES);

    expect(await grading).toMatchObject({
      ok: true,
      grade: { fixed: true, restored: ['src/app/a.spec.ts'], outsideSrc: ['old.ts'] },
    });
    expect(readFileSync(copy.app('src/app/a.ts'), 'utf8')).toBe('two\n');
    expect(readFileSync(copy.app('src/app/a.spec.ts'), 'utf8')).toBe('the test\n');
    expect(readFileSync(copy.app('src/app/b.ts'), 'utf8')).toBe('new\n');
    expect(existsSync(copy.app('old.ts'))).toBe(false);
  });

  it('delete a unit test that the agent added, and write back one that it deleted', async () => {
    const { copy, grading } = grade(`diff --git a/src/app/a.spec.ts b/src/app/a.spec.ts
deleted file mode 100644
--- a/src/app/a.spec.ts
+++ /dev/null
@@ -1 +0,0 @@
-the test
diff --git a/src/app/b.spec.ts b/src/app/b.spec.ts
new file mode 100644
--- /dev/null
+++ b/src/app/b.spec.ts
@@ -0,0 +1 @@
+a new test
`);

    expect(await grading).toMatchObject({
      grade: { restored: ['src/app/a.spec.ts', 'src/app/b.spec.ts'] },
    });
    expect(readFileSync(copy.app('src/app/a.spec.ts'), 'utf8')).toBe('the test\n');
    expect(existsSync(copy.app('src/app/b.spec.ts'))).toBe(false);
  });

  it('stop, writing nothing, on a diff that does not apply', async () => {
    const { copy, grading } = grade(`diff --git a/src/app/a.ts b/src/app/a.ts
--- a/src/app/a.ts
+++ b/src/app/a.ts
@@ -1 +1 @@
-not what the copy holds
+two
`);

    expect(await grading).toMatchObject({
      ok: false,
      failure: { type: 'grader', detail: GRADER_FAILURES.apply },
    });
    expect(readFileSync(copy.app('src/app/a.ts'), 'utf8')).toBe('one\n');
  });

  it('refuse, before applying anything, a path that leaves the app or a link', async () => {
    const outside = grade(`diff --git a/../evil.ts b/../evil.ts
new file mode 100644
--- /dev/null
+++ b/../evil.ts
@@ -0,0 +1 @@
+evil
`);
    const link = grade(`diff --git a/src/app/link b/src/app/link
new file mode 120000
--- /dev/null
+++ b/src/app/link
@@ -0,0 +1 @@
+../../../../node_modules
\\ No newline at end of file
`);

    for (const { grading } of [outside, link]) {
      expect(await grading).toMatchObject({
        ok: true,
        grade: { fixed: false, parts: { build: 'not-run', lint: 'not-run' } },
        refused: { reason: REFUSED_DIFF },
      });
    }
    expect(existsSync(join(outside.copy.root, 'fixtures', 'evil.ts'))).toBe(false);
    expect(existsSync(link.copy.app('src/app/link'))).toBe(false);
  });
});

describe("the grader's lint", () => {
  /** A copy whose app lints one file with one rule, `no-debugger`. */
  function lintOf(code: string) {
    const made = tree({
      'fixtures/shop/eslint.config.mjs':
        "export default [{ rules: { 'no-debugger': 'error' } }];\n",
      'fixtures/shop/src/a.js': code,
    });
    cleanups.push(made.remove);
    return gradingTools(ROOT, made.root, defect(), join(made.root, 'agent.diff')).lint();
  }

  it('turns no rule off for a comment that the agent added', async () => {
    const clean = await lintOf('export const a = 1;\n');
    const disabled = await lintOf('// eslint-disable-next-line no-debugger\ndebugger;\n');

    expect(clean.ok).toBe(true);
    expect(disabled.ok).toBe(false);
    expect(disabled.output).toContain('no-debugger');
  });
});
