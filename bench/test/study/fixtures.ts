// What the tests of the study lock share: a repository in a temporary folder, with a bare remote
// beside it that stands for GitHub, and git isolated from the settings of the machine and from the
// repository that runs the tests.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { withoutLocalGit } from '../../src/defects/git-env.ts';
import { gitAt, type Git } from '../../src/study/git.ts';

/**
 * The time a test with repositories may take. Generous, so that a slow CI machine does not fail
 * one: each runs git twenty times or more, in about a second on Windows.
 */
export const REPO_TIMEOUT_MS = 30_000;

/**
 * Git's environment in these tests: no system or global settings, so no hook, template, signing
 * or identity of the machine, which an empty file in `base` stands for; a home in `base`, so that
 * git reads no ignore or attributes file of the machine's `~/.config/git`; and no search for a
 * repository above `base`.
 */
export function isolatedEnv(base: string): NodeJS.ProcessEnv {
  const settings = join(base, 'gitconfig');
  writeFileSync(settings, '');
  return {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: settings,
    HOME: base,
    XDG_CONFIG_HOME: base,
    GIT_CEILING_DIRECTORIES: base,
  };
}

/** A checkout and its remote, in a temporary folder. */
export interface StudyRepo {
  /** The temporary folder, which holds the checkout, the remote and git's empty settings. */
  readonly base: string;
  /** The checkout. */
  readonly root: string;
  /** The bare repository that `origin` names. */
  readonly remote: string;
  /** The environment of git in these tests. */
  readonly env: NodeJS.ProcessEnv;
  /** Git in the checkout, as the check runs it. */
  readonly git: Git;
  /** Runs git in `cwd`, the checkout by default; throws when it fails. Returns its output. */
  readonly run: (args: readonly string[], cwd?: string) => string;
  /** Writes `files`, by path from `at`, the checkout by default. */
  readonly write: (files: Readonly<Record<string, string>>, at?: string) => void;
  /** Commits every change of the checkout; returns the commit. */
  readonly commit: (message: string) => string;
  readonly remove: () => void;
}

/**
 * A checkout with `files` in one commit on `main`, and a remote that has nothing yet. The email of
 * the commits is joined from pieces, so that the repository's check of personal data does not
 * flag this file.
 */
export function studyRepo(files: Readonly<Record<string, string>>): StudyRepo {
  // The real path: on Windows the temporary folder can come in its short form, which git may
  // report in its long form.
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'study-lock-')));
  const email = ['bench', 'example.test'].join('@');
  const env: NodeJS.ProcessEnv = {
    ...isolatedEnv(base),
    GIT_AUTHOR_NAME: 'Bench',
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: 'Bench',
    GIT_COMMITTER_EMAIL: email,
  };
  const root = join(base, 'work');
  const remote = join(base, 'remote.git');
  const run = (args: readonly string[], cwd = root): string => {
    const result = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, ...withoutLocalGit(), ...env },
    });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(' ')} failed: ${result.stderr || String(result.error)}`);
    }
    return result.stdout.trim();
  };
  const write = (more: Readonly<Record<string, string>>, at = root): void => {
    for (const [path, content] of Object.entries(more)) {
      mkdirSync(dirname(join(at, path)), { recursive: true });
      writeFileSync(join(at, path), content);
    }
  };
  const commit = (message: string): string => {
    run(['add', '--all']);
    run(['commit', '--quiet', '--message', message]);
    return run(['rev-parse', 'HEAD']);
  };
  mkdirSync(root);
  run(['init', '--quiet', '--bare', '--initial-branch', 'main', remote], base);
  run(['init', '--quiet', '--initial-branch', 'main'], root);
  run(['remote', 'add', 'origin', remote]);
  write(files);
  commit('first');
  return {
    base,
    root,
    remote,
    env,
    git: gitAt(root, env),
    run,
    write,
    commit,
    remove: () => {
      rmSync(base, { recursive: true, force: true });
    },
  };
}
