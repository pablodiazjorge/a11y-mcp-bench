// How the harness ends a process that it started, with every process that it started in turn: the
// agent (`agent/claude-code.ts`), the app's build in watch mode (`workspace/serve.ts`) and each
// step of grading, which has a time limit (`run` in `defects/copy.ts`). Outside Windows each runs
// as the leader of a process group of its own (`detached`), and the group outlives its leader, so
// ending the group also ends what the process left running, after a normal end too. On Windows
// `taskkill /T` walks the tree while its root lives: a child whose parent already ended escapes
// it, a limit of the fallback to Windows (ADR 0014, section 1). A process that a child starts as
// `detached`, as Playwright starts Chromium, leads a group of its own, out of reach of the kill.

import { spawnSync } from 'node:child_process';

/** What `killTree` uses to end processes; the tests give their own. */
export interface KillTools {
  readonly kill: typeof process.kill;
  readonly spawnSync: typeof spawnSync;
}

const SYSTEM: KillTools = { kill: process.kill.bind(process), spawnSync };

/**
 * Ends the process `pid` and every process that it started: on Windows with `taskkill`, elsewhere
 * by its process group. A process that could not start has no id, and nothing to end; a group
 * that already ended is no error.
 */
export function killTree(
  pid: number | undefined,
  platform: NodeJS.Platform = process.platform,
  tools: KillTools = SYSTEM,
): void {
  if (pid === undefined) return;
  // A group of 0 or less would be this process's own, or every process it may signal.
  if (!Number.isInteger(pid) || pid <= 0) throw new RangeError(`no process ${String(pid)}`);
  if (platform === 'win32') {
    tools.spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    tools.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/**
 * Waits for a process that was ended to report it, `exited`, for at most `graceMs` milliseconds,
 * after it destroys the process's `pipes`: a process that it started and that outlived it, such as
 * a worker that holds a copy of the pipes, would otherwise keep the wait open.
 */
export async function ended(
  pipes: readonly { destroy(): unknown }[],
  exited: Promise<void>,
  graceMs: number,
): Promise<void> {
  for (const pipe of pipes) pipe.destroy();
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    exited,
    new Promise<void>((done) => {
      timer = setTimeout(done, graceMs);
    }),
  ]);
  clearTimeout(timer);
}

/** What `groupGuard` uses to watch this process's signals and end a group; the tests give theirs. */
export interface SignalTools {
  readonly on: (signal: NodeJS.Signals, listener: () => void) => void;
  readonly off: (signal: NodeJS.Signals, listener: () => void) => void;
  /** Sends `signal` to this process again, once the guard no longer listens to it. */
  readonly raise: (signal: NodeJS.Signals) => void;
  readonly end: (pid: number) => void;
}

const PROCESS_SIGNALS: SignalTools = {
  on: (signal, listener) => process.on(signal, listener),
  off: (signal, listener) => process.off(signal, listener),
  raise: (signal) => process.kill(process.pid, signal),
  end: (pid) => {
    killTree(pid);
  },
};

/**
 * Keeps the process groups that this process leads, so that a SIGINT or a SIGTERM, as from Ctrl+C,
 * ends them before it ends this process: a group of its own no longer gets the terminal's signal.
 * Guarding a group returns what releases it once it ended; with no group left, the guard stops
 * listening, and the signals act as they did before.
 */
export function groupGuard(tools: SignalTools = PROCESS_SIGNALS): (pid: number) => () => void {
  const groups = new Set<number>();
  const listeners = new Map<NodeJS.Signals, () => void>();
  const stop = () => {
    for (const [signal, listener] of listeners) tools.off(signal, listener);
    listeners.clear();
  };
  return (pid) => {
    if (listeners.size === 0) {
      for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        const listener = () => {
          for (const group of groups) tools.end(group);
          groups.clear();
          stop();
          tools.raise(signal);
        };
        listeners.set(signal, listener);
        tools.on(signal, listener);
      }
    }
    groups.add(pid);
    return () => {
      groups.delete(pid);
      if (groups.size === 0) stop();
    };
  };
}

/** The guard of the groups that this process leads. */
export const guardGroup = groupGuard();
