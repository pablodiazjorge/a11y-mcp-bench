// Tests of the runner's real tools, made without starting them: no install, no lock written, no
// build, no grader and no Claude Code.

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { realProbeTools, realTools } from '../../scripts/study.ts';
import { runFiles } from '../../src/agent/files.ts';
import { layout } from '../../src/runner/layout.ts';
import { localDayStart } from '../../src/runner/runner.ts';
import { lockConfig } from '../../src/study/inputs.ts';
import { ROOT } from '../defects/fixtures.ts';
import { cleanUp, temporary } from './support.ts';

afterEach(cleanUp);

const CLAUDE_CODE = { executable: '/clone/node_modules/claude', version: '2.1.332' };

describe('the real tools', () => {
  it('read the catalog, refuse a missing lock, and make the loop and the harness without starting them', async () => {
    const real = realTools(ROOT);
    expect(real.defects().some((found) => found.metadata.kind === 'pilot')).toBe(true);
    expect(real.head()).toMatch(/^[0-9a-f]{40}$/);
    const missing = real.checkLock(lockConfig([]), 'pilot', join(temporary(), 'none.lock.json'));
    expect(missing.ok).toBe(false);
    const results = join(temporary(), 'results.jsonl');
    const loop = real.loop(results);
    await loop.sleep(0);
    const made = real.harness({} as never, 1_000, layout(temporary()), CLAUDE_CODE);
    expect(made.now()).toBeGreaterThan(0);
    expect(typeof made.agent.run).toBe('function');
    made.log('a line of the real log');
  });

  it("start the day at local midnight, and know and end an attempt's agent", async () => {
    const made = realTools(ROOT).harness({} as never, 1_000, layout(temporary()), CLAUDE_CODE);
    expect(made.dayStart).toBe(localDayStart);
    const folder = temporary();
    const files = runFiles(folder);
    // A process of its own group outside Windows, as the adapter starts the agent, with what the
    // check reads: the attempt's configuration folder, and Claude Code and the settings file.
    const child = spawn(
      process.execPath,
      [
        '-e',
        "process.stdout.write('running'); setInterval(() => undefined, 1_000)",
        CLAUDE_CODE.executable,
        files.settings,
      ],
      {
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, CLAUDE_CONFIG_DIR: files.configDir },
      },
    );
    const exited = new Promise((done) => child.once('exit', done));
    // The id comes before the system shows the process's environment and command line, and the
    // runner checks an agent long after it started, so the checks wait until the process runs.
    const running = new Promise<void>((done, fail) => {
      child.stdout.once('data', () => done());
      child.once('exit', () => fail(new Error('the process ended before it ran')));
    });
    try {
      const pid = child.pid ?? 0;
      expect(pid).toBeGreaterThan(0);
      await running;
      // macOS has no `/proc`, so no process passes there.
      expect(made.isAgent(pid, folder)).toBe(process.platform !== 'darwin');
      // Checked once the process runs, so that its own folder is there to tell apart.
      expect(made.isAgent(pid, temporary())).toBe(false);
      made.endAgent(pid);
      await exited;
    } finally {
      // A run where the harness ended nothing leaves no process behind.
      child.kill('SIGKILL');
    }
  }, 30_000);

  it("make the probe's harness without starting it: the clean app, /proc on Linux alone", async () => {
    const made = realProbeTools(ROOT).harness(layout(temporary()), CLAUDE_CODE);
    // `/proc` on Linux, PowerShell's list on Windows, which is slow and looked at less often.
    expect(made.processes === null).toBe(!['linux', 'win32'].includes(process.platform));
    if (process.platform === 'win32') expect(made.processes?.everyMs).toBe(3_000);
    expect(made.env).toBe(process.env);
    expect(made.nonce()).not.toBe(made.nonce());
    expect(typeof made.agent(made.env).run).toBe('function');
    expect(made.now()).toBeGreaterThan(0);
    await made.sleep(0);
    made.log('a line of the probe');
  });
});
