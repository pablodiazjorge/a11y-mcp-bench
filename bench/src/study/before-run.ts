// What the runner calls before the first run of a study or a pilot, and whenever it resumes: in a
// study, the check of the preregistration and of the lock; in a pilot, the check of the pilot's
// lock alone. The pilot skips the preregistration, which comes after it, and nothing else.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { firstLines, gitAt, type Git } from './git.ts';
import {
  compareLocks,
  computeLock,
  describeDifference,
  parseLock,
  sha256,
  uncommitted,
  type Lock,
  type LockConfig,
  type Mode,
} from './lock.ts';
import {
  checkPreregistration,
  GITHUB_REPOSITORY,
  githubUrls,
  lsRemote,
  PREREGISTRATION_TAG,
  type ReadRemote,
  type Refusal,
} from './preregistration.ts';

/**
 * The lock file of each mode, from the root. The study's is committed with its preregistration; a
 * pilot has its own, so that a pilot never runs on the study's lock, nor a study on a pilot's.
 */
export const LOCK_FILES: Readonly<Record<Mode, string>> = {
  study: 'bench/study/study-1.lock.json',
  pilot: 'bench/study/pilot.lock.json',
};

/** What the check needs; tests give their own git, remote and lock file. */
export interface RunCheckOptions {
  /** The root of the checkout. */
  readonly root: string;
  readonly mode: Mode;
  /** The inputs that the lock freezes. */
  readonly config: LockConfig;
  /** The lock file, from the root or absolute: `LOCK_FILES` of the mode by default. */
  readonly lockFile?: string;
  readonly tag?: string;
  readonly git?: Git;
  readonly readRemote?: ReadRemote;
  /** The URLs that `origin` may have: the project's repository on GitHub by default. */
  readonly remoteUrls?: readonly string[];
}

/**
 * Whether the study or the pilot may start. When it may, the SHA-256 of the lock file, which each
 * run records, and the mode, which marks a pilot's runs; when not, every reason.
 */
export type RunCheck =
  | { readonly ok: true; readonly mode: Mode; readonly lockSha256: string }
  | { readonly ok: false; readonly mode: Mode; readonly refusals: readonly Refusal[] };

/**
 * Checks, before the first run of a study or a pilot and whenever it resumes, that the checkout is
 * the preregistration's (in a study) and that the inputs are those of the lock. Collects every
 * refusal, so that one start names all that differs.
 *
 * What the runner does around it:
 * - it writes its outputs, the copies of the app and the results, outside the checkout, which must
 *   stay clean, with no untracked file, from a study's first run to its last;
 * - it builds B after this check, since the build folder is ignored and the lock cannot see it;
 * - it launches Claude Code with the values that it puts in the configuration, such as the model
 *   and the effort;
 * - in a pilot, it writes the pilot's lock on the first start, when there is none, and accepts
 *   only the defects of kind `pilot`.
 */
export function checkBeforeRun(options: RunCheckOptions): RunCheck {
  const { root, mode, config } = options;
  const lockFile = options.lockFile ?? LOCK_FILES[mode];
  const git = options.git ?? gitAt(root);
  const refusals: Refusal[] = [];
  if (mode === 'study') {
    refusals.push(
      ...checkPreregistration({
        root,
        git,
        readRemote: options.readRemote ?? lsRemote,
        tag: options.tag ?? PREREGISTRATION_TAG,
        lockFile,
        remoteUrls: options.remoteUrls ?? githubUrls(GITHUB_REPOSITORY),
      }),
    );
  }
  const path = resolve(root, lockFile);
  if (!existsSync(path)) {
    refusals.push({ check: 'lock', message: `there is no lock file at ${lockFile}` });
    return { ok: false, mode, refusals };
  }
  // The hash is of the bytes that were compared.
  const bytes = readFileSync(path);
  let locked: Lock;
  try {
    locked = parseLock(bytes.toString('utf8'));
  } catch (error) {
    refusals.push({ check: 'lock', message: `${lockFile} is not a lock file: ${reason(error)}` });
    return { ok: false, mode, refusals };
  }
  try {
    // The lock reads the inputs in git from `HEAD`: a change that is not committed would run
    // without being in it. A study's check of the checkout sees it too; a pilot's needs this.
    const changes = uncommitted(config, git);
    if (changes.length > 0) {
      refusals.push({
        check: 'lock',
        message: `the inputs in git have changes that are not committed: ${firstLines(changes.join('\n'))}`,
      });
    }
    const { lock, absent } = computeLock(config, { root, git }, mode);
    for (const difference of compareLocks(locked, lock, absent)) {
      refusals.push({ check: 'lock', message: describeDifference(difference) });
    }
  } catch (error) {
    refusals.push({ check: 'lock', message: `cannot read the inputs: ${reason(error)}` });
  }
  return refusals.length === 0
    ? { ok: true, mode, lockSha256: sha256(bytes) }
    : { ok: false, mode, refusals };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
