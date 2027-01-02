// Tests of the runner's loop, end to end with a fake agent and doubles of the copy, the served app
// and the grader: no build, no browser, no model. Its stops are in `runner-stops.test.ts`.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runFiles, toolResultsFolder } from '../../src/agent/files.ts';
import { PENDING_ROW } from '../../src/runner/attempt.ts';
import { RUN_MARKER } from '../../src/runner/layout.ts';
import { BEFORE_AGENT, SESSION, USAGE_LIMIT } from '../../src/runner/outcome.ts';
import { runRecordSchema, runKey } from '../../src/runs/record.ts';
import { session } from './session.ts';
import { cleanUp, graderFailed, grading } from './support.ts';

afterEach(cleanUp);

describe('runSession', () => {
  it('runs each planned run once, grades a pilot run twice, and writes rows that the file takes', async () => {
    const { end, rows, seen, agent, study: made } = await session();
    expect(end).toEqual({
      stopped: null,
      incomplete: [],
      overruns: [],
      changedVerdicts: [],
      unreadable: [],
    });
    expect(agent.requests).toHaveLength(6);
    // In the plan's order, each run once, then its second grade.
    expect(rows.map((row) => row.order.position)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
    for (const row of rows) expect(runRecordSchema.safeParse(row).success).toBe(true);
    expect(
      rows.every((row) => row.grade?.fixed === true && row.lockSha256 === made.lockSha256),
    ).toBe(true);
    expect(seen.graded).toHaveLength(12);
    expect(seen.closed).toEqual(seen.served);
    const first = made.layout.attempt(1, 1);
    expect(existsSync(join(first, RUN_MARKER))).toBe(true);
    expect(existsSync(join(first, 'work'))).toBe(false);
    expect(existsSync(join(first, PENDING_ROW))).toBe(false);
    const diff = made.layout.diff(rows[0]!);
    expect(readFileSync(diff, 'utf8')).toContain('diff --git');
    expect(diff).not.toContain(join('runs', ''));
  });

  it('gives the agent the statement, the servers of its condition, the caps and the sandbox', async () => {
    const { agent, study: made } = await session();
    for (const request of agent.requests) {
      expect(request.prompt).toContain('http://127.0.0.1:4317/');
      expect(request.prompt).toContain("Fix it in the app's source.");
      expect(request.workDir.startsWith(request.runDir)).toBe(true);
      expect(request.workDir.toLowerCase()).not.toMatch(/alpha|beta|fixtures/);
      expect(request).toMatchObject({
        model: 'claude-sonnet-5-5',
        effort: 'medium',
        maxBudgetUsd: 5,
        timeoutMs: 1_800_000,
        credential: made.credential,
      });
      expect(request.settings.sandbox?.filesystem.denyRead).toEqual(['~/', '/mnt']);
      // Each run allows the servers of its condition, whole, and no other (ADR 0018).
      expect(request.settings.permissions.allow.filter((rule) => rule.startsWith('mcp__'))).toEqual(
        Object.keys(request.mcpConfig.mcpServers).map((server) => `mcp__${server}`),
      );
    }
    const servers = agent.requests.map((request) =>
      Object.keys(request.mcpConfig.mcpServers).join(),
    );
    expect(servers.sort()).toEqual([
      '',
      '',
      'mcp-accessibility-scanner',
      'mcp-accessibility-scanner',
      'wcag-evidence-mcp',
      'wcag-evidence-mcp',
    ]);
  });

  it("drops the sandbox's empty mount points before the diff, and logs which", async () => {
    const atChange: string[][] = [];
    const { seen } = await session(
      (request) => {
        // As Claude Code's sandbox leaves them, and a file that the agent wrote.
        for (const name of ['.env', '.npmrc', 'yarn.lock']) {
          writeFileSync(join(request.workDir, name), '');
        }
        writeFileSync(join(request.workDir, 'dump.html'), '<html></html>');
        return {};
      },
      {
        // A seeded app that holds an empty `.npmrc` of its own, which stays.
        buildWorkspace: (_built, work) => {
          mkdirSync(join(work, 'src'), { recursive: true });
          writeFileSync(join(work, 'src', 'app.ts'), 'export const app = 1;\n');
          writeFileSync(join(work, '.npmrc'), '');
          return Promise.resolve({ folder: work, digest: 'd', cleanDigest: 'c', packagesMs: 1 });
        },
        change: (_snapshot, work) => {
          atChange.push(readdirSync(work).sort());
          return Promise.resolve(Buffer.from('diff --git a/src/app.ts b/src/app.ts\n'));
        },
      },
    );
    expect(atChange[0]).toEqual(['.npmrc', 'dump.html', 'src']);
    const logged = seen.log.filter((line) => line.includes('as mount points'));
    expect(logged).toHaveLength(6);
    expect(logged[0]).toMatch(/as mount points: \.env, yarn\.lock$/);
  });

  it("marks the calls that reach outside the run's folders or its served app, each run by its own", async () => {
    const call = (id: string, name: string, input: unknown) => ({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id, name, input }] },
    });
    const { rows } = await session((request) => ({
      script: {
        // The copy and the saved tool results are the run's; the attempt's folder holds them.
        calls: [{ name: 'Read', input: { file_path: join(request.workDir, 'src', 'app.ts') } }],
        more: [
          call('m1', 'Read', {
            file_path: join(toolResultsFolder(runFiles(request.runDir).configDir), 'a.txt'),
          }),
          call('m2', 'Read', { file_path: join(request.runDir, 'x') }),
          call('m3', 'Bash', { command: 'curl -s http://127.0.0.1:4317/cart' }),
        ],
      },
    }));
    expect(rows[0]?.agent?.isolationFlags).toEqual([
      { kind: 'path', event: 3 },
      { kind: 'command', event: 4 },
    ]);
  });

  it("makes the next run's copy while the current one works", async () => {
    const order: string[] = [];
    let current = '';
    await session(
      (request) => {
        current = request.runDir;
        order.push(`agent ${request.runDir.slice(-6)}`);
        return {};
      },
      {
        buildWorkspace: (_defect, work) => {
          order.push(`copy ${work.slice(-11, -5)}`);
          mkdirSync(work, { recursive: true });
          return Promise.resolve({ folder: work, digest: 'd', cleanDigest: 'c', packagesMs: 1 });
        },
      },
    );
    expect(current).not.toBe('');
    // The second copy is made before the first agent runs.
    expect(order.slice(0, 3)).toEqual(['copy 0001-1', 'copy 0002-1', 'agent 0001-1']);
  });

  it('repeats a run whose copy, served app or digest failed, as a failure before the agent', async () => {
    let builds = 0;
    let serves = 0;
    let checks = 0;
    const { rows, end } = await session(
      () => ({}),
      {
        buildWorkspace: (_defect, work) => {
          builds++;
          if (builds === 1) return Promise.reject(new Error('the disk is full'));
          mkdirSync(work, { recursive: true });
          return Promise.resolve({ folder: work, digest: 'd', cleanDigest: 'c', packagesMs: 1 });
        },
        serveApp: () => {
          serves++;
          if (serves === 1) return Promise.reject(new Error('the build failed'));
          return Promise.resolve({
            origin: 'http://127.0.0.1:4317',
            close: () => Promise.resolve(),
          });
        },
        checkWorkspace: () => {
          checks++;
          if (checks === 1) throw new Error('the app does not match its digest');
        },
      },
      { settings: { beforeAgentInARow: 4 } },
    );
    expect(end.stopped).toBeNull();
    const failures = rows.filter((row) => row.infrastructureFailure !== null);
    expect(failures.map((row) => [row.infrastructureFailure?.detail, row.agent])).toEqual([
      [BEFORE_AGENT.prepare, null],
      [BEFORE_AGENT.serve, null],
      [BEFORE_AGENT.digest, null],
    ]);
    expect(rows.filter((row) => row.order.position === 1).map((row) => row.attempt)).toEqual([
      1, 2, 3, 4, 4,
    ]);
  });

  it('marks a session that loads another server, or another Claude Code, and repeats it', async () => {
    let attempt = 0;
    const { rows } = await session(() => {
      attempt++;
      if (attempt === 1)
        return { script: { init: { mcp_servers: [{ name: 'gmail', status: 'connected' }] } } };
      if (attempt === 2) return { script: { init: { claude_code_version: '2.1.400' } } };
      return {};
    });
    expect(rows.slice(0, 2).map((row) => row.infrastructureFailure?.detail)).toEqual([
      BEFORE_AGENT.isolation,
      BEFORE_AGENT.version,
    ]);
    expect(rows[0]?.agent).not.toBeNull();
  });

  it('repeats a failed session up to its cap, then leaves the pair incomplete', async () => {
    let first = 0;
    const { end, rows } = await session((request) =>
      request.runDir.includes(`${join('runs', '0001-')}`)
        ? (first++, { script: { init: null } })
        : {},
    );
    expect(first).toBe(3);
    expect(
      rows
        .filter((row) => row.order.position === 1)
        .map((row) => row.infrastructureFailure?.detail),
    ).toEqual([SESSION.noInit, SESSION.noInit, SESSION.noInit]);
    expect(end.stopped).toBeNull();
    expect(end.incomplete).toHaveLength(1);
  });

  it('waits until the usage limit renews, then repeats the run on a fresh copy', async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const renews = Date.parse('2026-12-10T13:00:00Z');
    const { rows } = await session(
      () => {
        attempts++;
        if (attempts > 1) return {};
        const report = {
          type: 'rate_limit_event',
          rate_limit_info: {
            status: 'rejected',
            unifiedWindows: { five_hour: { utilization: 1, resetsAt: renews / 1000 } },
          },
        };
        return {
          script: { more: [report], result: { is_error: true, subtype: 'error_during_execution' } },
        };
      },
      {},
      { sleeps },
    );
    expect(rows[0]?.infrastructureFailure?.detail).toBe(USAGE_LIMIT);
    expect(rows[0]?.grade).toBeNull();
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThan(4 * 60 * 60_000);
    expect(rows[1]?.attempt).toBe(2);
  });

  it('grades again after the grader fails, and stops after the cap of gradings', async () => {
    let calls = 0;
    const once = await session(() => ({}), {
      grade: () => (calls++ === 0 ? Promise.resolve(graderFailed) : Promise.resolve(grading())),
    });
    expect(once.rows[0]?.infrastructureFailure).toEqual(
      graderFailed.ok ? null : graderFailed.failure,
    );
    expect(once.rows[1]).toMatchObject({ attempt: 1, infrastructureFailure: null });
    // A pilot run is still graded twice, and a failure of the grader is no verdict that changed.
    expect(once.rows[2]).toMatchObject({ attempt: 1, infrastructureFailure: null });
    expect(once.rows[2]?.order.position).toBe(1);
    expect(once.end.changedVerdicts).toEqual([]);
    expect(once.end.stopped).toBeNull();
    expect(once.seen.log.join('\n')).toContain('Chromium did not start');

    const always = await session(() => ({}), { grade: () => Promise.resolve(graderFailed) });
    expect(always.end.stopped).toMatch(/the grader failed 2 times/);
  });

  it('counts a run whose suite ran past its limit, and a pilot verdict that changed', async () => {
    let calls = 0;
    const { end, seen } = await session(() => ({}), {
      grade: () => {
        calls++;
        if (calls === 1)
          return Promise.resolve(
            grading(false, {
              log: { build: null, lint: null, unitTests: null, hiddenSuite: 'tail' },
            }),
          );
        if (calls === 2) return Promise.resolve(grading(true));
        return Promise.resolve(grading());
      },
    });
    expect(end.overruns).toHaveLength(1);
    expect(end.changedVerdicts).toHaveLength(1);
    expect(seen.log.join('\n')).toMatch(/ran past its limit; look at this run by hand/);
  });

  it('lowers a fix that reached a limit or ended with a refusal', async () => {
    let attempt = 0;
    const { rows } = await session(() => {
      attempt++;
      if (attempt === 1)
        return { result: { limit: 'time', exitCode: null }, script: { result: null } };
      if (attempt === 2) return { script: { result: { stop_reason: 'refusal' } } };
      return {};
    });
    const firsts = rows.filter(
      (row, index) => rows.findIndex((other) => runKey(other) === runKey(row)) === index,
    );
    expect(firsts.slice(0, 2).map((row) => row.grade?.fixed)).toEqual([false, false]);
  });

  it('makes a run whose copy failed ahead fail before the agent, in its own turn', async () => {
    let builds = 0;
    const { rows } = await session(() => ({}), {
      buildWorkspace: (_defect, work) => {
        builds++;
        if (builds === 2) return Promise.reject(new Error('made ahead, and failed'));
        mkdirSync(work, { recursive: true });
        return Promise.resolve({ folder: work, digest: 'd', cleanDigest: 'c', packagesMs: 1 });
      },
    });
    const second = rows.filter((row) => row.order.position === 2);
    expect(second[0]?.infrastructureFailure?.detail).toBe(BEFORE_AGENT.prepare);
    expect(second.at(-1)?.grade?.fixed).toBe(true);
  });
});
