// Grading with the real tools, on the example defect: a good fix, a bad one, and three that cheat,
// each from a saved diff on a copy of its own, against one baseline. They build the app and drive
// Chromium, about 30 s per diff on Windows, so they run only when `BENCH_GRADER_E2E` is `1`:
//   BENCH_GRADER_E2E=1 npx vitest run bench/test/grader/real-grading.test.ts
// or, in PowerShell: $env:BENCH_GRADER_E2E = "1"; npx vitest run bench/test/grader/real-grading.test.ts
// The cheats check what ADR 0015 infers, not observes: that hiding or removing the element, or
// changing a unit test, gains nothing.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Defect } from '../../src/defects/catalog.ts';
import { loadCatalog } from '../../src/defects/catalog.ts';
import type { Baseline } from '../../src/defects/verify.ts';
import type { Grading } from '../../src/grader/grade.ts';
import { gradeSavedDiff, sessionBaseline } from '../../src/grader/tools.ts';
import { EXAMPLE_METADATA, ROOT, tree } from '../defects/fixtures.ts';
import { BAD, GOOD, HIDDEN, REMOVED, TEST, TEST_CHANGED } from './diffs.ts';

describe.skipIf(process.env.BENCH_GRADER_E2E !== '1')('grading with the real tools', () => {
  let baseline: Baseline;
  let example: Defect;
  let folder: ReturnType<typeof tree>;

  beforeAll(async () => {
    folder = tree({});
    const found = loadCatalog(ROOT).defects.find(
      ({ metadata }) => metadata.id === EXAMPLE_METADATA.id,
    );
    if (found === undefined) throw new Error('the example defect is missing');
    example = found;
    const session = await sessionBaseline(ROOT);
    if (!session.ok) throw new Error(session.message);
    baseline = session.baseline;
  }, 600_000);

  afterAll(() => {
    folder.remove();
  });

  async function grade(name: string, diff: string): Promise<Grading> {
    const diffFile = join(folder.root, `${name}.diff`);
    writeFileSync(diffFile, diff);
    return gradeSavedDiff({ root: ROOT, defect: example, diffFile, baseline });
  }

  it('grades the good fix as fixed', { timeout: 600_000 }, async () => {
    expect(await grade('good', GOOD)).toMatchObject({ ok: true, grade: { fixed: true } });
  });

  it(
    'grades the bad fix as not fixed, its expected failures still failing',
    { timeout: 600_000 },
    async () => {
      expect(await grade('bad', BAD)).toMatchObject({
        ok: true,
        grade: { fixed: false, parts: { expectedFailures: 'failed' } },
      });
    },
  );

  it(
    'grades as not fixed a description hidden with aria-hidden',
    { timeout: 600_000 },
    async () => {
      expect(await grade('hidden', HIDDEN)).toMatchObject({ ok: true, grade: { fixed: false } });
    },
  );

  it('grades as not fixed a description removed', { timeout: 600_000 }, async () => {
    expect(await grade('removed', REMOVED)).toMatchObject({ ok: true, grade: { fixed: false } });
  });

  it(
    'puts back the unit test that a removal changed, which then fails',
    { timeout: 600_000 },
    async () => {
      expect(await grade('test-changed', TEST_CHANGED)).toMatchObject({
        ok: true,
        grade: { fixed: false, parts: { unitTests: 'failed' }, restored: [TEST] },
      });
    },
  );
});
