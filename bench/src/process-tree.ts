// How the harness ends a process that it started, with every process that it started in turn: the
// agent (`agent/claude-code.ts`) and the app's build in watch mode (`workspace/serve.ts`). Outside
// Windows each runs as the leader of a process group of its own (`detached`), and the group
// outlives its leader, so ending the group also ends what the process left running, after a
// normal end too. On Windows `taskkill /T` walks the tree while its root lives: a child whose
// parent already ended escapes it, a limit of the fallback to Windows (ADR 0014, section 1).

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
