// The diffs that `real-grading.test.ts` grades apply, with `git`, to a real copy of the app seeded
// with the example defect: no build and no browser, so that a wrong line of context shows here and
// not in a run that builds. The unit tests' copy is made the same way, with no build either.

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadCatalog } from '../../src/defects/catalog.ts';
import { makeCopy, removeCopy, type Limit } from '../../src/defects/copy.ts';
import { readDiffListing } from '../../src/grader/agent-diff.ts';
import {
  NO_ISOLATION,
  isolationCheckScript,
  isolationCheckSpec,
  thisMachine,
  type Isolated,
  type Isolation,
} from '../../src/grader/isolation.ts';
import {
  gradingCopies,
  gradingTools,
  isolatedCopy,
  STEP_LIMIT_MS,
  unitCopy,
} from '../../src/grader/tools.ts';
import { EXAMPLE_METADATA, ROOT, tree } from '../defects/fixtures.ts';
import { DIFFS } from './diffs.ts';

/** An isolation whose step runs until it is ended, or for 20 s, whatever the command. */
const LONG: Isolation = {
  isolates: true,
  wrap: () => ({ file: process.execPath, args: ['-e', 'setTimeout(() => undefined, 20_000);'] }),
};

/**
 * A limit whose own timer fires as soon as the step has started, so that no test waits for it, and
 * whose grace period never ends: only the kill ends the step.
 */
const FIRING: Limit = {
  ms: 600_000,
  start: (ms, fire) => {
    if (ms === 600_000) setImmediate(fire);
    return () => undefined;
  },
};

/** Where a step runs, for a recorded command that has none. */
const WHERE_UNKNOWN = { root: '', copy: '', tmp: '', cwd: '' };

const example = loadCatalog(ROOT).defects.find(
  ({ metadata }) => metadata.id === EXAMPLE_METADATA.id,
);

describe('the diffs of the real grading', () => {
  it.each(Object.entries(DIFFS))('apply to the seeded copy: %s', async (name, { diff, files }) => {
    if (example === undefined) throw new Error('the example defect is missing');
    const copy = makeCopy(ROOT);
    try {
      const diffFile = join(copy, `${name}.diff`);
      writeFileSync(diffFile, diff);
      const tools = gradingTools(ROOT, copy, example, diffFile);

      expect(await tools.applyPatch()).toMatchObject({ ok: true });
      const listed = await tools.listDiff();
      expect(readDiffListing(listed.stdout)).toStrictEqual({ ok: true, files: [...files].sort() });
      expect(await tools.applyDiff()).toMatchObject({ ok: true });
    } finally {
      removeCopy(copy);
    }
  });
});

describe("the unit tests' copy", () => {
  it('is a fresh copy, seeded and with the diff, whose isolated command starts in its app, and which goes away with its own folder', async () => {
    if (example === undefined) throw new Error('the example defect is missing');
    const folder = tree({ 'good.diff': DIFFS.good.diff });
    const seen: { command: readonly string[]; where: Isolated }[] = [];
    // Records each command, and runs an empty one instead: the real unit tests need a build, and
    // the isolation check a bubblewrap.
    const recording: Isolation = {
      isolates: true,
      wrap: (command, where) => {
        seen.push({ command, where });
        return NO_ISOLATION.wrap([process.execPath, '-e', ''], where);
      },
    };
    const unit = gradingTools(
      ROOT,
      folder.root,
      example,
      join(folder.root, 'good.diff'),
      recording,
    ).unitCopy();
    try {
      expect(await unit.applyPatch()).toMatchObject({ ok: true });
      expect(await unit.applyDiff()).toMatchObject({ ok: true });
      expect(await unit.checkIsolation()).toMatchObject({ ok: true });
      expect(await unit.unitTests()).toMatchObject({ ok: true });
      const [check, unitTests] = seen;
      // The isolation check, for the paths where the step runs.
      expect(check?.command).toStrictEqual([
        process.execPath,
        '-e',
        isolationCheckScript(isolationCheckSpec(check?.where ?? WHERE_UNKNOWN, thisMachine())),
      ]);
      expect(unitTests?.command).toStrictEqual([
        process.execPath,
        join(ROOT, 'node_modules', '@angular', 'cli', 'bin', 'ng.js'),
        'test',
        '--watch=false',
      ]);
      const where = check?.where;
      expect(where?.cwd).toBe(join(where?.copy ?? '', 'fixtures', 'shop'));
      expect(where?.copy).not.toBe(folder.root);
      expect(existsSync(where?.tmp ?? '')).toBe(true);
      expect(where?.root).toBe(ROOT);
    } finally {
      unit.remove();
      folder.remove();
    }
    const where = seen[0]?.where;
    expect(existsSync(where?.copy ?? 'x')).toBe(false);
    expect(existsSync(where?.tmp ?? 'x')).toBe(false);
  });

  it('does not start without its isolation, as without bubblewrap', async () => {
    if (example === undefined) throw new Error('the example defect is missing');
    const missing: Isolation = {
      isolates: true,
      wrap: (command) => ({ file: 'no-such-bwrap', args: command }),
    };
    const unit = unitCopy(ROOT, example, 'no.diff', missing);
    try {
      expect(await unit.checkIsolation()).toMatchObject({ ok: false });
    } finally {
      unit.remove();
    }
  });

  it('runs an isolated command with the environment that its isolation gives, and none of the grader', async () => {
    // As a token in the grader's environment. Windows adds a few variables of its own to any
    // process that it starts (libuv's required ones); Linux, where bubblewrap runs, none.
    vi.stubEnv('A11Y_GRADER_TOKEN', 'not for the agent');
    const clean = isolatedCopy(ROOT, {
      isolates: true,
      wrap: () => ({
        file: process.execPath,
        args: ['-e', "console.log(Object.keys(process.env).join(','))"],
        env: { ONLY: 'this one' },
      }),
    });
    try {
      const names = (await clean.checkIsolation()).output.trim().split(',');

      expect(names).toContain('ONLY');
      expect(names).not.toContain('A11Y_GRADER_TOKEN');
    } finally {
      clean.remove();
      vi.unstubAllEnvs();
    }
  });

  it('ends an isolated step that runs past its limit', async () => {
    const clean = isolatedCopy(ROOT, LONG, FIRING);
    try {
      expect(await clean.unitTests()).toMatchObject({ ok: false, timedOut: true });
    } finally {
      clean.remove();
    }
  });

  it('gives every step of grading its limit, 10 minutes unless the caller says', async () => {
    if (example === undefined) throw new Error('the example defect is missing');
    // A copy's app folder, where the build and the lint start.
    const folder = tree({ 'fixtures/shop/.keep': '' });
    const copies = gradingCopies(FIRING, LONG);
    const units = copies.tools(ROOT, folder.root, example, 'agent.diff').unitCopy();
    const clean = copies.cleanUnits(ROOT);
    const timedOut = { ok: false, timedOut: true };
    try {
      expect(await copies.cleanTools(ROOT, folder.root).build()).toMatchObject(timedOut);
      const tools = copies.tools(ROOT, folder.root, example, 'agent.diff');
      expect(await tools.lint()).toMatchObject(timedOut);
      // The clean app's rerun, whose build runs past the limit.
      expect(await tools.cleanSuite()).toMatchObject({
        ok: false,
        problem: expect.stringContaining('ran past its limit') as string,
      });
      expect(await units.unitTests()).toMatchObject(timedOut);
      expect(await clean.unitTests()).toMatchObject(timedOut);
      expect(STEP_LIMIT_MS).toBe(600_000);
    } finally {
      units.remove();
      clean.remove();
      folder.remove();
    }
  });

  it('runs no isolation check where there is no isolation, as on Windows', async () => {
    const clean = isolatedCopy(ROOT, {
      isolates: false,
      wrap: () => {
        throw new Error('no command runs');
      },
    });
    try {
      expect(await clean.checkIsolation()).toStrictEqual({ ok: true, output: '' });
    } finally {
      clean.remove();
    }
  });
});
