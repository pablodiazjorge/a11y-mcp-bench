// Tests of the runner's stops and its recovery: a leak, a fault of the harness, the day's share of
// failures, a crash while grading, and folders that are not its own.

import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runFiles, toolResultsFolder } from '../../src/agent/files.ts';
import { dropMountPoints, PENDING_ROW, RunnerStop } from '../../src/runner/attempt.ts';
import { UnreadableChange } from '../../src/runner/change.ts';
import { RUN_MARKER } from '../../src/runner/layout.ts';
import { BEFORE_AGENT } from '../../src/runner/outcome.ts';
import { runSession } from '../../src/runner/runner.ts';
import { runKey } from '../../src/runs/record.ts';
import { planOf, session } from './session.ts';
import {
  appender,
  cleanUp,
  fakeAgent,
  grading,
  harness,
  study,
  temporary,
  TOKEN,
} from './support.ts';

afterEach(cleanUp);

describe('runSession', () => {
  it('stops after a run fails before the agent three times in a row', async () => {
    const { end, rows } = await session(() => ({}), {
      serveApp: () => Promise.reject(new Error('no port')),
    });
    expect(end.stopped).toMatch(/3 attempts in a row of .* failed before the agent/);
    expect(rows).toHaveLength(3);
  });

  it('stops at once when the credential shows in the output, the change, a saved tool result or a saved app, and keeps neither diff nor app', async () => {
    for (const leak of ['output', 'change', 'tool result', 'saved app'] as const) {
      const {
        end,
        rows,
        study: made,
      } = await session(
        (request) => {
          if (leak === 'output') return { result: { credentialLeaked: true } };
          if (leak === 'saved app') {
            mkdirSync(join(request.workDir, 'src'), { recursive: true });
            writeFileSync(
              join(request.workDir, 'src', 'key.ts'),
              `export const key = '${TOKEN}';\n`,
            );
          }
          if (leak === 'tool result') {
            // Where Claude Code saves a tool result too large to return inline.
            const saved = join(
              toolResultsFolder(runFiles(request.runDir).configDir),
              'p',
              'tool-results',
            );
            mkdirSync(saved, { recursive: true });
            writeFileSync(join(saved, 'r.txt'), `env: ${TOKEN}\n`);
          }
          return {};
        },
        leak === 'change'
          ? { change: () => Promise.resolve(Buffer.from(`+const t = '${TOKEN}';\n`)) }
          : leak === 'saved app'
            ? { change: () => Promise.reject(new UnreadableChange('git add failed')) }
            : {},
      );
      expect(end.stopped).toContain(BEFORE_AGENT.credential);
      expect(rows.map((row) => row.infrastructureFailure?.detail)).toEqual([
        BEFORE_AGENT.credential,
      ]);
      expect(existsSync(made.layout.diff(rows[0]!))).toBe(false);
      expect(existsSync(made.layout.app(rows[0]!))).toBe(false);
    }
  });

  it('grades a row that waits for its grade from a crash, before any run', async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const planned = plan[0]!;
    const folder = made.layout.attempt(planned.position, 1);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, RUN_MARKER), '');
    const done = await session();
    const pending = { ...done.rows[0]!, study: made.settings.study, grade: null };
    writeFileSync(join(folder, PENDING_ROW), JSON.stringify(pending));
    const diff = made.layout.diff(pending);
    mkdirSync(join(diff, '..'), { recursive: true });
    writeFileSync(diff, 'diff');
    const agent = fakeAgent();
    const { harness: tools, seen } = harness(agent);
    const written = appender();
    await runSession(
      made,
      tools,
      { append: written.append, sleep: () => Promise.resolve() },
      plan,
      [],
    );
    expect(written.rows[0]).toMatchObject({ task: planned.task, attempt: 1 });
    expect(seen.graded[0]).toBe(planned.task);
    // The paid session is graded, not run again.
    expect(agent.requests.some((request) => request.runDir === folder)).toBe(false);
    expect(existsSync(join(folder, PENDING_ROW))).toBe(false);
  });

  it('goes on after a stop when it starts again on the same rows', async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const { harness: failing } = harness(fakeAgent(), {
      serveApp: () => Promise.reject(new Error('no port')),
    });
    const rows: Parameters<typeof runSession>[4] = [];
    const loop = { append: () => undefined, sleep: () => Promise.resolve() };
    const first = await runSession(made, failing, loop, plan, rows);
    expect(first.stopped).toMatch(/3 attempts in a row/);
    const { harness: working } = harness(fakeAgent());
    const second = await runSession(made, working, loop, plan, rows);
    expect(second.stopped).toBeNull();
    expect(rows.filter((row) => row.order.position === 1).at(-1)?.attempt).toBe(4);
  });

  it('says at its start how many attempts of earlier sessions leaked the credential', async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const rows: Parameters<typeof runSession>[4] = [];
    const loop = { append: () => undefined, sleep: () => Promise.resolve() };
    const { harness: leaking } = harness(fakeAgent(() => ({ result: { credentialLeaked: true } })));
    expect((await runSession(made, leaking, loop, plan, rows)).stopped).toContain(
      BEFORE_AGENT.credential,
    );
    const { harness: next, seen } = harness(fakeAgent());
    await runSession(made, next, loop, plan, rows);
    expect(seen.log[0]).toBe(
      `earlier sessions leaked the credential in 1 attempt: pilot-1/${plan[0]!.task}/${plan[0]!.condition}/1`,
    );
  });

  it('stops with no row when Claude Code does not start or git cannot run on the change', async () => {
    const start = await session(() => ({ result: { startError: 'spawn ENOENT' } }));
    expect(start.end.stopped).toContain('Claude Code did not start: spawn ENOENT');
    expect(start.rows).toEqual([]);
    const change = await session(() => ({}), {
      change: () => Promise.reject(new Error('git is missing')),
    });
    expect(change.end.stopped).toContain('git is missing');
    expect(change.rows).toEqual([]);
  });

  it('counts a change that git cannot read as not fixed, saves its app for review, and goes on', async () => {
    const outside = temporary();
    writeFileSync(join(outside, 'elsewhere.txt'), 'not the app\n');
    const {
      end,
      rows,
      seen,
      study: made,
    } = await session(
      (request) => {
        const write = (path: string, content: string) => {
          mkdirSync(dirname(join(request.workDir, path)), { recursive: true });
          writeFileSync(join(request.workDir, path), content);
        };
        write('src/fix.ts', 'export const fix = 1;\n');
        write('src/lib/.git/HEAD', 'ref: refs/heads/main\n');
        write('node_modules/pkg/index.js', 'module.exports = 1;\n');
        write('src/Node_Modules/pkg/index.js', 'module.exports = 2;\n');
        symlinkSync(outside, join(request.workDir, 'linked'), 'junction');
        return {};
      },
      { change: () => Promise.reject(new UnreadableChange('git add failed')) },
    );
    expect(end.stopped).toBeNull();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.infrastructureFailure).toBeNull();
      expect(row.grade).toMatchObject({ fixed: false, unreadable: true });
      expect(Object.values(row.grade?.parts ?? {})).toEqual(Array(5).fill('not-run'));
      // Its app is saved where the diff would be, without what a copy leaves out and with no link.
      const saved = made.layout.app(row);
      expect(existsSync(made.layout.diff(row))).toBe(false);
      expect(readFileSync(join(saved, 'src', 'fix.ts'), 'utf8')).toBe('export const fix = 1;\n');
      expect(existsSync(join(saved, 'src', 'app.ts'))).toBe(true);
      for (const left of ['node_modules', 'linked', 'src/lib/.git', 'src/Node_Modules']) {
        expect(existsSync(join(saved, left)), left).toBe(false);
      }
    }
    expect(seen.graded).toEqual([]);
    expect(end.unreadable).toHaveLength(new Set(rows.map((row) => runKey(row))).size);
    expect(
      seen.log.filter((line) => line.includes('its app is saved for review by hand')),
    ).toHaveLength(end.unreadable.length);
  });

  it('stops for the day when failures of kinds 1 and 2 pass their share', async () => {
    const { end, rows } = await session(
      () => ({ script: { init: null } }),
      {},
      { settings: { dayMinimum: 1, dayShare: 0.5, sessionAttempts: 9 } },
    );
    expect(end.stopped).toMatch(/attempts since the start of the day failed/);
    expect(rows).toHaveLength(1);
  });

  it('says so when it cannot clean a folder, and logs a diff that the grader refused', async () => {
    const { seen, end } = await session(() => ({}), {
      buildWorkspace: (_defect, work) => {
        mkdirSync(work, { recursive: true });
        rmSync(join(dirname(work), RUN_MARKER));
        return Promise.resolve({ folder: work, digest: 'd', cleanDigest: 'c', packagesMs: 1 });
      },
      grade: () => Promise.resolve(grading(false, { refused: { reason: 'a link', lines: 'l' } })),
    });
    expect(end.stopped).toBeNull();
    expect(seen.log.join('\n')).toMatch(/was not cleaned: .* is not a folder of the runner/);
    expect(seen.log.join('\n')).toContain(': a link');
  });

  it("stops when the sandbox's mount points cannot be removed, and leaves them with no sandbox", () => {
    const made = study();
    const { harness: tools, seen } = harness(fakeAgent());
    const [planned] = planOf(made.settings.seed);
    const work = temporary();
    const copy = {
      folder: dirname(work),
      work,
      digest: 'd',
      snapshot: { gitDir: 'g', globalConfig: 'c', tree: 't' },
      seededMountPoints: [],
    };
    if (planned === undefined) throw new Error('no run planned');
    const busy = () => {
      throw new Error('EBUSY: .env');
    };
    expect(() => dropMountPoints(made, tools, planned, copy, busy)).toThrow(RunnerStop);
    expect(() => dropMountPoints(made, tools, planned, copy, busy)).toThrow(
      `the sandbox's mount points in ${work} could not be removed: EBUSY: .env`,
    );
    // Without the sandbox, as in the Windows fallback, nothing mounted them.
    writeFileSync(join(work, '.env'), '');
    dropMountPoints({ ...made, sandbox: null }, tools, planned, copy);
    expect(existsSync(join(work, '.env'))).toBe(true);
    expect(seen.log).toEqual([]);
    dropMountPoints(made, tools, planned, copy);
    expect(existsSync(join(work, '.env'))).toBe(false);
    expect(seen.log).toEqual([
      `${planned.task} ${planned.condition}: before the diff, removed the empty files that the sandbox left as mount points: .env`,
    ]);
  });

  it('stops before writing a row that the file would not take', async () => {
    const broken = await session(
      () => ({}),
      {
        buildWorkspace: () => Promise.reject(new Error('no copy')),
      },
      { settings: { seed: 7, study: 'pilot-1', beforeAgentInARow: 9 }, broken: true },
    );
    expect(broken.end.stopped).toContain('the runner made a row that is not valid');
  });

  it('lets an error of its own tools through, once the copy made ahead has ended', async () => {
    const made = study();
    const { harness: tools } = harness(fakeAgent());
    await expect(
      runSession(
        made,
        tools,
        {
          append: () => {
            throw new Error('the disk is full');
          },
          sleep: () => Promise.resolve(),
        },
        planOf(made.settings.seed),
        [],
      ),
    ).rejects.toThrow('the disk is full');
  });
});
