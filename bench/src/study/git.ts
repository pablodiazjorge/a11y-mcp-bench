// Git as the study lock and the check of the preregistration run it: in one checkout, without the
// settings that would make git read something else than what the checkout's commits hold.

import { spawnSync } from 'node:child_process';
import { withoutLocalGit } from '../defects/git-env.ts';

/** What a git command gave. */
export interface GitResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs git with `args` in one checkout, with `env` added for this call alone. */
export type Git = (args: readonly string[], env?: NodeJS.ProcessEnv) => GitResult;

/**
 * The environment of git, with `env` added last:
 * - without the variables that a git hook may leave, such as `GIT_DIR`, which would make git read
 *   another repository;
 * - `GIT_NO_REPLACE_OBJECTS`: a replacement (`git replace`, or a graft) would show a commit with
 *   the content of another, so a checkout could pass as the tag's with other files;
 * - `GIT_OPTIONAL_LOCKS=0`, as `--no-optional-locks`: `git status` does not rewrite the index of
 *   the checkout that it checks;
 * - `GIT_TERMINAL_PROMPT=0`: `ls-remote` fails instead of waiting for a password;
 * - `GIT_LITERAL_PATHSPECS`: a path of the configuration is a path, never a pattern such as `*`
 *   that would match other files. A call that needs a pattern turns it off for itself.
 */
export function gitEnv(env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...withoutLocalGit(),
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_LITERAL_PATHSPECS: '1',
    ...env,
  };
}

/** Git in the checkout at `root`, in `gitEnv(env)`. The read of a remote stops after `timeoutMs`. */
export function gitAt(root: string, env: NodeJS.ProcessEnv = {}, timeoutMs = 60_000): Git {
  return (args, call = {}) => {
    const result = spawnSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: gitEnv({ ...env, ...call }),
      timeout: timeoutMs,
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr || (result.error?.message ?? ''),
    };
  };
}

/** The first lines of git's output, for a refusal. */
export function firstLines(text: string, count = 5): string {
  const lines = text.split('\n').filter((line) => line !== '');
  const more = lines.length > count ? `, and ${String(lines.length - count)} more` : '';
  return `${lines.slice(0, count).join('; ')}${more}`;
}
