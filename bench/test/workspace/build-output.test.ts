// Tests of when a build has finished writing, with a `sleep` that changes the files between two
// looks instead of waiting, and of the gate that holds requests, with Vitest's fake clock.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gate, outputSnapshot, waitForOutput } from '../../src/workspace/build-output.ts';
import { tree } from '../defects/fixtures.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A build folder with `files`. */
function browser(files: Readonly<Record<string, string>>): string {
  const made = tree(files);
  cleanups.push(made.remove);
  return made.root;
}

/** A `sleep` that runs `steps` in turn, one per call, and then nothing, and counts its calls. */
function steps(...actions: (() => void)[]) {
  let calls = 0;
  const sleep = () => {
    actions[calls]?.();
    calls++;
    return Promise.resolve();
  };
  return { sleep, calls: () => calls };
}

describe('waitForOutput', () => {
  it('returns once two looks in a row find the same files, while a file still grows', async () => {
    const folder = browser({
      'index.html': '<script src="main.js"></script><link href="//cdn.example"><base href="/">',
      'main.js': 'main',
      'chunk.js': 'x',
    });
    const grow = () => {
      appendFileSync(join(folder, 'chunk.js'), 'x');
    };
    const { sleep, calls } = steps(grow, grow, grow);
    await waitForOutput(folder, { timeoutMs: 60_000, sleep });
    expect(readFileSync(join(folder, 'chunk.js'), 'utf8')).toBe('xxxx');
    expect(calls()).toBe(4);
  });

  it('waits for index.html and for every file that it names', async () => {
    const folder = browser({ 'other.txt': '' });
    // Two looks with index.html alone, which would pass for a finished build if it named nothing.
    const { sleep, calls } = steps(
      () => {
        writeFileSync(join(folder, 'index.html'), '<script src="main.js"></script>');
      },
      () => undefined,
      () => {
        writeFileSync(join(folder, 'main.js'), 'main');
      },
    );
    expect(outputSnapshot(folder)).toBeUndefined();
    await waitForOutput(folder, { timeoutMs: 60_000, sleep });
    expect(calls()).toBe(4);
    expect(outputSnapshot(folder)).toContain('main.js 4');
  });

  it('fails when the build stops, or when the time runs out', async () => {
    const folder = browser({ 'other.txt': '' });
    await expect(waitForOutput(folder, { timeoutMs: 60_000, stopped: () => true })).rejects.toThrow(
      'the build of the app stopped before it finished',
    );
    await expect(waitForOutput(folder, { timeoutMs: -1 })).rejects.toThrow(
      'the build of the app took more than -1 ms',
    );
  });
});

describe('gate', () => {
  it('holds a request while closed, until it opens or the request has waited its limit', async () => {
    vi.useFakeTimers();
    const served = gate();
    let released = false;
    const held = served.wait(10_000).then(() => (released = true));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(released).toBe(false);
    served.open();
    await held;
    await served.wait(10_000);

    served.close();
    let timedOut = false;
    const limited = served.wait(500).then(() => (timedOut = true));
    await vi.advanceTimersByTimeAsync(499);
    expect(timedOut).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await limited;
    expect(timedOut).toBe(true);
  });
});
