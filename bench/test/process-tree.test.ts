// Tests of the ending of a process tree, which the agent's adapter and the served app share.

import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { ended, killTree } from '../src/process-tree.ts';

describe('ended', () => {
  it('destroys the pipes, and waits for the process only for its grace time', async () => {
    const pipes = [new PassThrough(), new PassThrough()];
    vi.useFakeTimers();
    try {
      let done = false;
      const waiting = ended(pipes, new Promise<void>(() => undefined), 5_000).then(
        () => (done = true),
      );
      expect(pipes.every((pipe) => pipe.destroyed)).toBe(true);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await waiting;
    } finally {
      vi.useRealTimers();
    }
    await ended([new PassThrough()], Promise.resolve(), 60 * 60_000);
  });
});

describe('killTree', () => {
  it('ends a process tree with taskkill on Windows, and by its process group elsewhere', () => {
    const spawnSync = vi.fn();
    const kill = vi.fn();
    killTree(42, 'win32', { kill, spawnSync });
    expect(spawnSync).toHaveBeenCalledWith('taskkill', ['/PID', '42', '/T', '/F'], {
      stdio: 'ignore',
    });
    killTree(42, 'linux', { kill, spawnSync });
    expect(kill).toHaveBeenCalledWith(-42, 'SIGKILL');
    expect(spawnSync).toHaveBeenCalledTimes(1);
  });

  it('takes a group that already ended as ended, and refuses an id that is not a process', () => {
    const gone = Object.assign(new Error('gone'), { code: 'ESRCH' });
    const denied = Object.assign(new Error('denied'), { code: 'EPERM' });
    const spawnSync = vi.fn();
    const throwing = (error: Error) =>
      vi.fn().mockImplementation(() => {
        throw error;
      });
    expect(() => {
      killTree(42, 'linux', { kill: throwing(gone), spawnSync });
    }).not.toThrow();
    expect(() => {
      killTree(42, 'linux', { kill: throwing(denied), spawnSync });
    }).toThrow('denied');
    for (const pid of [0, -1, 1.5]) {
      expect(() => {
        killTree(pid, 'linux', { kill: vi.fn(), spawnSync });
      }).toThrow(RangeError);
    }
  });

  it('does nothing without a process, or for one that is already gone', () => {
    expect(() => {
      killTree(undefined);
      killTree(2_147_483_000, 'linux');
      killTree(2_147_483_000, 'win32');
    }).not.toThrow();
  });
});
