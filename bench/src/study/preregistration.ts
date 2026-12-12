// The check of the preregistration, before the first run of a study and whenever it resumes: the
// checkout is clean, `origin` is the project's repository on GitHub, the checkout's commit is the
// one that the tag `prereg/study-1` names, here and on GitHub, and that commit is in `main` on
// GitHub. GitHub is read at the start, with `git ls-remote`: a local tag or `origin/main` may be
// stale, or moved by hand.

import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { firstLines, type Git } from './git.ts';

/** The tag of the first study's preregistration. */
export const PREREGISTRATION_TAG = 'prereg/study-1';
/** The remote that stands for GitHub, and its branch that a preregistration must be in. */
export const REMOTE = 'origin';
export const MAIN = 'main';
/** The project's repository on GitHub, as owner and name. */
export const GITHUB_REPOSITORY = 'pablodiazjorge/a11y-mcp-bench';

/**
 * The URLs that `origin` may have for `repository` on GitHub: by HTTPS or SSH, with or without
 * `.git`. Any other is refused, a host that only looks like GitHub too.
 */
export function githubUrls(repository: string): string[] {
  return ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/'].flatMap((prefix) => [
    `${prefix}${repository}`,
    `${prefix}${repository}.git`,
  ]);
}

/** A URL for a refusal, without the credentials that it may hold, which logs must not keep. */
function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1<credentials>@');
}

/** The commits that the remote names, or null for a ref that it does not have. */
export interface RemoteRefs {
  readonly tag: string | null;
  readonly main: string | null;
}

/** Reads the remote's refs; throws when it cannot. Tests give their own. */
export type ReadRemote = (git: Git, tag: string) => RemoteRefs;

/** Why the harness refuses to start, by check, and what it found. */
export interface Refusal {
  readonly check:
    | 'checkout'
    | 'clean'
    | 'tag'
    | 'remote-url'
    | 'remote'
    | 'remote-tag'
    | 'main'
    | 'lock-tracked'
    | 'lock';
  readonly message: string;
}

/**
 * The commits of the tag and of `main` on the remote, from `git ls-remote`. An annotated tag is
 * peeled to its commit: the remote lists the tag object under `refs/tags/<tag>` and its commit
 * under `refs/tags/<tag>^{}`. Throws when the remote cannot be read, and on a line of another
 * shape, which this check does not know how to read.
 */
export function lsRemote(git: Git, tag: string): RemoteRefs {
  const tagRef = `refs/tags/${tag}`;
  const mainRef = `refs/heads/${MAIN}`;
  const result = git(['ls-remote', REMOTE, mainRef, tagRef, `${tagRef}^{}`]);
  if (result.status !== 0) {
    throw new Error(`git ls-remote ${REMOTE} failed: ${result.stderr.trim()}`);
  }
  const refs = new Map<string, string>();
  for (const line of result.stdout.split('\n')) {
    if (line === '') continue;
    const match = /^([0-9a-f]{40}|[0-9a-f]{64})\t(\S+)$/.exec(line);
    if (match === null) throw new Error(`git ls-remote gave a line of an unknown shape: ${line}`);
    refs.set(match[2] ?? '', match[1] ?? '');
  }
  return {
    tag: refs.get(`${tagRef}^{}`) ?? refs.get(tagRef) ?? null,
    main: refs.get(mainRef) ?? null,
  };
}

/** What the check of the preregistration needs. */
export interface PreregistrationCheck {
  /** The root of the checkout, where git must work. */
  readonly root: string;
  readonly git: Git;
  readonly readRemote: ReadRemote;
  readonly tag: string;
  /** The lock file, from the root: committed with the preregistration, so git must track it. */
  readonly lockFile: string;
  /** The URLs that the remote may have: `githubUrls(GITHUB_REPOSITORY)` for a study. */
  readonly remoteUrls: readonly string[];
}

/** Whether `one` and `other` are the same folder, as the file system resolves them. */
function sameFolder(one: string, other: string): boolean {
  try {
    return realpathSync.native(one) === realpathSync.native(other);
  } catch {
    return false;
  }
}

/**
 * Why the checkout is not the preregistration's: every refusal found, none when it is. The
 * checkout must be clean, its remote the expected repository, its `HEAD` the commit of the tag here
 * and on the remote, that commit in the remote's `main`, and the lock file tracked by git, so that
 * the clean checkout holds the lock of the tag.
 */
export function checkPreregistration(check: PreregistrationCheck): Refusal[] {
  const { git, tag } = check;
  const head = git(['rev-parse', '--verify', 'HEAD^{commit}']);
  if (head.status !== 0) {
    return [{ check: 'checkout', message: `not a git checkout: ${firstLines(head.stderr)}` }];
  }
  // `core.worktree` can point git at other files than the root's.
  const top = git(['rev-parse', '--show-toplevel']);
  const topLevel = top.stdout.trim();
  if (top.status !== 0 || !sameFolder(topLevel, check.root)) {
    return [
      {
        check: 'checkout',
        message: `git works on ${topLevel || firstLines(top.stderr)}, not on ${check.root}`,
      },
    ];
  }
  const commit = head.stdout.trim();
  const refusals: Refusal[] = [...clean(git, check.root)];

  const local = git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]);
  const tagged = local.status === 0 ? local.stdout.trim() : null;
  if (tagged === null) {
    refusals.push({ check: 'tag', message: `this checkout has no tag ${tag}` });
  } else if (tagged !== commit) {
    refusals.push({
      check: 'tag',
      message: `HEAD is ${commit}, and the tag ${tag} names ${tagged}`,
    });
  }

  // `git remote get-url` gives the URL after the rewrites of `insteadOf`, the one that
  // `ls-remote` would read. A remote that is not the expected one is not read at all.
  const url = git(['remote', 'get-url', REMOTE]);
  const remoteUrl = url.status === 0 ? url.stdout.trim() : null;
  if (remoteUrl === null) {
    refusals.push({ check: 'remote-url', message: `this checkout has no remote ${REMOTE}` });
  } else if (!check.remoteUrls.includes(remoteUrl)) {
    refusals.push({
      check: 'remote-url',
      message: `${REMOTE} points at ${withoutCredentials(remoteUrl)}, not at ${check.remoteUrls[0] ?? 'a known URL'}`,
    });
  } else {
    let remote: RemoteRefs | null = null;
    try {
      remote = check.readRemote(git, tag);
    } catch (error) {
      refusals.push({
        check: 'remote',
        message: `cannot read ${REMOTE}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (remote !== null) refusals.push(...againstRemote(git, remote, tag, commit));
  }

  const tracked = git(['ls-files', '--error-unmatch', '--', check.lockFile]);
  if (tracked.status !== 0) {
    refusals.push({
      check: 'lock-tracked',
      message: `git does not track the lock file ${check.lockFile}, which the preregistration commits`,
    });
  }
  return refusals;
}

/**
 * Whether the checkout holds the files of its commit and nothing more. Three sources, since each
 * misses something:
 * - `git status` names the tracked files that changed;
 * - untracked files are listed against the `.gitignore` files of the checkout only, since
 *   `.git/info/exclude` and a global ignore file are this clone's and would hide them;
 * - `git ls-files -v` names the files that git does not compare with the checkout, marked
 *   `skip-worktree` or `assume-unchanged`, whose changes `git status` does not show.
 */
function clean(git: Git, root: string): Refusal[] {
  const status = git(['status', '--porcelain=v1', '--untracked-files=no']);
  const others = git(['ls-files', '-z', '--others', '--exclude-per-directory=.gitignore']);
  const flags = git(['ls-files', '-z', '-v']);
  // Listed with no rule at all, since an untracked `.gitignore` can hide itself and the files
  // beside it from the list above. The pattern needs pathspecs that are not literal.
  const ignoreFiles = git(['ls-files', '-z', '--others', '--', ':(glob)**/.gitignore'], {
    GIT_LITERAL_PATHSPECS: '0',
  });
  for (const [name, result] of [
    ['status', status],
    ['ls-files', others],
    ['ls-files', flags],
    ['ls-files', ignoreFiles],
  ] as const) {
    if (result.status !== 0) {
      return [{ check: 'clean', message: `git ${name} failed: ${firstLines(result.stderr)}` }];
    }
  }
  const refusals: Refusal[] = [];
  const untracked = others.stdout
    .split('\0')
    .filter((path) => path !== '')
    .map((path) => `?? ${path}`);
  const changes = [...status.stdout.split('\n'), ...untracked].join('\n');
  if (changes.trim() !== '') {
    refusals.push({ check: 'clean', message: `the checkout has changes: ${firstLines(changes)}` });
  }
  // Each entry is a tag, a space and a path; `H` is a file that git compares as usual.
  const hidden = flags.stdout
    .split('\0')
    .filter((entry) => entry !== '' && !entry.startsWith('H '));
  if (hidden.length > 0) {
    refusals.push({
      check: 'clean',
      message: `git does not compare these files with the checkout: ${firstLines(hidden.join('\n'))}`,
    });
  }
  const loose = ignoreFiles.stdout
    .split('\0')
    .filter((path) => path !== '' && !throughLink(root, path));
  if (loose.length > 0) {
    refusals.push({
      check: 'clean',
      message: `git does not track these .gitignore files, which could hide other files: ${firstLines(loose.join('\n'))}`,
    });
  }
  return refusals;
}

/**
 * Whether `path`, from `root`, lies behind a link. Git for Windows walks into a junction, such as
 * the one that npm makes for a workspace in `node_modules`, and lists the files of the folder that
 * it links; git on Linux, where the study runs, does not follow links. Both then list the same.
 */
function throughLink(root: string, path: string): boolean {
  const parts = path.split('/');
  for (let count = 1; count < parts.length; count++) {
    try {
      if (lstatSync(join(root, ...parts.slice(0, count))).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Whether the remote's tag names `commit`, and its `main` holds it. */
function againstRemote(git: Git, remote: RemoteRefs, tag: string, commit: string): Refusal[] {
  const refusals: Refusal[] = [];
  if (remote.tag === null) {
    refusals.push({ check: 'remote-tag', message: `${REMOTE} has no tag ${tag}` });
  } else if (remote.tag !== commit) {
    refusals.push({
      check: 'remote-tag',
      message: `HEAD is ${commit}, and the tag ${tag} on ${REMOTE} names ${remote.tag}`,
    });
  }
  if (remote.main === null) {
    refusals.push({ check: 'main', message: `${REMOTE} has no branch ${MAIN}` });
    return refusals;
  }
  // The check does not fetch: a commit of the remote's `main` that this clone lacks cannot be
  // compared, and fetching would change the clone's refs during a check.
  if (git(['cat-file', '-e', `${remote.main}^{commit}`]).status !== 0) {
    refusals.push({
      check: 'main',
      message: `${MAIN} on ${REMOTE} is at ${remote.main}, which this clone does not have: run git fetch ${REMOTE}`,
    });
    return refusals;
  }
  const inMain = git(['merge-base', '--is-ancestor', commit, remote.main]);
  if (inMain.status === 1) {
    refusals.push({
      check: 'main',
      message: `${commit} is not in ${MAIN} on ${REMOTE}, which is at ${remote.main}`,
    });
  } else if (inMain.status !== 0) {
    refusals.push({
      check: 'main',
      message: `git merge-base failed: ${firstLines(inMain.stderr)}`,
    });
  }
  return refusals;
}
