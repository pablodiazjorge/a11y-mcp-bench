// Tests of the time limit of a command that the grader runs: past it, the command's process tree
// ends and the command fails with `timedOut`. The timers are the test's, which fire when the test
// says, so that no test waits for the limit. A command that the test ends also ends on its own
// after 20 s, so that a broken limit fails a test instead of leaving a process behind.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { copyTools, GRACE_MS, run, type Limit } from '../../src/defects/copy.ts';
import { killTree } from '../../src/process-tree.ts';
import { ROOT, tree } from './fixtures.ts';

/** What a command runs to last until it is ended, or for 20 s. */
const FOR_20_S = 'setTimeout(() => undefined, 20_000);';
const LONG = ['-e', FOR_20_S];

/**
 * A limit whose own timer fires as soon as it starts, and the grace period too with `grace`, so
 * that without it only the kill ends the command; it records the timers that it stops.
 */
function firing(changes: Partial<Limit> = {}, grace = false): { limit: Limit; stopped: number[] } {
  const stopped: number[] = [];
  return {
    stopped,
    limit: {
      ms: 600_000,
      start: (ms, fire) => {
        if (ms === 600_000 || grace) setImmediate(fire);
        return () => stopped.push(ms);
      },
      ...changes,
    },
  };
}

/** Waits for `file` to exist, and reads it. */
async function whenWritten(file: string): Promise<string> {
  for (let attempt = 0; attempt < 100 && !existsSync(file); attempt++) {
    await new Promise((done) => setTimeout(done, 50));
  }
  return readFileSync(file, 'utf8');
}

/** Whether the process `pid` runs. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Whether the process `pid` ends within a few seconds. */
async function gone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50 && running(pid); attempt++) {
    await new Promise((done) => setTimeout(done, 100));
  }
  return !running(pid);
}

/**
 * A command that starts a child, which shares its output and lasts 20 s, writes the child's id to
 * `pidFile`, and then runs `then`.
 */
function parent(pidFile: string, then: string): string[] {
  const child = `
    const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(FOR_20_S)}], { stdio: 'inherit' });
    require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`;
  return ['-e', `${child}\n${then}`];
}

describe('run with a limit', () => {
  it('ends a command that runs past it, and says so', async () => {
    const { limit, stopped } = firing();
    const result = await run(process.execPath, LONG, ROOT, {}, limit);

    expect(result).toMatchObject({ ok: false, timedOut: true });
    expect(result.output).toContain('the step ran past its limit of 600 s');
    // The limit's timer and the grace period that the kill started.
    expect(stopped).toStrictEqual([600_000, GRACE_MS]);
  });

  it('ends the processes that the command started, past it', { timeout: 15_000 }, async () => {
    const folder = tree({});
    const pidFile = join(folder.root, 'child.pid');
    // The limit runs out once the child has started.
    const limit: Limit = {
      ms: 600_000,
      start: (ms, fire) => {
        if (ms === 600_000) void whenWritten(pidFile).then(fire);
        return () => undefined;
      },
    };
    try {
      const result = await run(process.execPath, parent(pidFile, FOR_20_S), ROOT, {}, limit);

      expect(result).toMatchObject({ ok: false, timedOut: true });
      expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true);
    } finally {
      folder.remove();
    }
  });

  it('fails a command that the kill missed, once the grace period ends', async () => {
    const pids: (number | undefined)[] = [];
    // A kill that misses, as of a process that escaped it: without the grace period, the step
    // would wait for the command's own end, 20 s later.
    const { limit } = firing({ kill: (pid) => pids.push(pid) }, true);
    try {
      const result = await run(process.execPath, LONG, ROOT, {}, limit);

      expect(result).toMatchObject({ ok: false, timedOut: true });
    } finally {
      killTree(pids[0]);
    }
  });

  it('stops its timer when the command ends first', async () => {
    const stopped: number[] = [];
    const limit: Limit = { ms: 600_000, start: (ms) => () => stopped.push(ms) };
    const result = await run(process.execPath, ['-e', ''], ROOT, {}, limit);

    expect(result).toStrictEqual({ ok: true, output: '', stdout: '' });
    expect(stopped).toStrictEqual([600_000]);
  });

  // Windows has no process group: `taskkill /T` walks the tree while its root lives, and a child
  // whose parent ended escapes it.
  it(
    'ends what the command left running after a normal end, though it keeps the output open',
    { timeout: 15_000 },
    async ({ skip }) => {
      skip(process.platform === 'win32', 'no process group on Windows');
      const folder = tree({});
      const pidFile = join(folder.root, 'child.pid');
      const limit: Limit = { ms: 600_000, start: () => () => undefined };
      try {
        // The command exits at once: Node would otherwise wait for its child, and the command
        // would not end before the child did.
        const ends = parent(pidFile, 'process.exit(0);');
        const result = await run(process.execPath, ends, ROOT, {}, limit);

        expect(result).toMatchObject({ ok: true });
        expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true);
      } finally {
        folder.remove();
      }
    },
  );

  // A step in a group of its own no longer gets the terminal's Ctrl+C, which Windows sends to
  // every process of the console.
  it(
    'ends its command when this process gets SIGINT, and then lets the signal end it',
    { timeout: 15_000 },
    async ({ skip }) => {
      skip(process.platform === 'win32', 'no process group on Windows');
      const folder = tree({});
      const pidFile = join(folder.root, 'step.pid');
      const step = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${FOR_20_S}`;
      const copyModule = pathToFileURL(join(ROOT, 'bench', 'src', 'defects', 'copy.ts')).href;
      // A grader that runs one step with a limit.
      const grader = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import { run } from ${JSON.stringify(copyModule)};
           await run(process.execPath, ['-e', ${JSON.stringify(step)}], ${JSON.stringify(folder.root)}, {}, { ms: 600000 });`,
        ],
        { stdio: 'ignore' },
      );
      const ended = new Promise<NodeJS.Signals | null>((done) => {
        grader.on('exit', (_, signal) => {
          done(signal);
        });
      });
      try {
        const stepPid = Number(await whenWritten(pidFile));
        grader.kill('SIGINT');

        expect(await ended).toBe('SIGINT');
        expect(await gone(stepPid)).toBe(true);
      } finally {
        grader.kill('SIGKILL');
        folder.remove();
      }
    },
  );
});

describe('copyTools with a limit', () => {
  it('reports a hidden suite that ran past it as timed out, not as a run with no report', async () => {
    const copy = tree({});
    try {
      const suite = await copyTools(ROOT, copy.root, '', firing().limit).hiddenSuite();

      expect(suite).toMatchObject({ ok: false, timedOut: true });
    } finally {
      copy.remove();
    }
  });
});
