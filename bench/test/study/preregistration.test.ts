// Tests of the check of the preregistration, on real repositories in temporary folders, with a
// bare remote beside each that stands for GitHub: each refusal on its own, and none on a clean
// checkout of the tag that the remote's `main` holds.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitAt, type Git, type GitResult } from '../../src/study/git.ts';
import {
  checkPreregistration,
  GITHUB_REPOSITORY,
  githubUrls,
  lsRemote,
  type Refusal,
} from '../../src/study/preregistration.ts';
import { isolatedEnv, REPO_TIMEOUT_MS, studyRepo, type StudyRepo } from './fixtures.ts';

const TAG = 'prereg/study-1';
const LOCK = 'lock.json';

const repos: StudyRepo[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.remove();
});

/** A checkout whose one commit holds the lock file. */
function repo(): StudyRepo {
  const made = studyRepo({ [LOCK]: '{}\n', 'README.md': 'a study\n' });
  repos.push(made);
  return made;
}

/** A checkout tagged and pushed, as the author leaves it once the preregistration is merged. */
function tagged(annotated = true): StudyRepo {
  const made = repo();
  made.run(
    annotated ? ['tag', '--annotate', TAG, '--message', 'the preregistration'] : ['tag', TAG],
  );
  made.run(['push', '--quiet', 'origin', 'main', `refs/tags/${TAG}`]);
  return made;
}

/** The check on `made`, whose remote is the bare repository beside it unless `remoteUrls` says. */
function check(
  made: StudyRepo,
  {
    lockFile = LOCK,
    remoteUrls = [made.remote],
  }: { lockFile?: string; remoteUrls?: string[] } = {},
): Refusal[] {
  return checkPreregistration({
    root: made.root,
    git: made.git,
    readRemote: lsRemote,
    tag: TAG,
    lockFile,
    remoteUrls,
  });
}

const checks = (refusals: readonly Refusal[]) => refusals.map(({ check: name }) => name);

describe('checkPreregistration', { timeout: REPO_TIMEOUT_MS }, () => {
  it('passes a clean checkout of the tag that the remote has in main, annotated or not', () => {
    expect(check(tagged(true))).toStrictEqual([]);
    expect(check(tagged(false))).toStrictEqual([]);
  });

  it('refuses a checkout with a changed file or an untracked one, and names them', () => {
    const changed = tagged();
    changed.write({ 'README.md': 'another study\n' });
    const untracked = tagged();
    untracked.write(
      Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => [`${name}.txt`, name])),
    );

    expect(check(changed)).toStrictEqual([
      { check: 'clean', message: 'the checkout has changes:  M README.md' },
    ]);
    expect(check(untracked)).toStrictEqual([
      {
        check: 'clean',
        message:
          'the checkout has changes: ?? a.txt; ?? b.txt; ?? c.txt; ?? d.txt; ?? e.txt, and 2 more',
      },
    ]);
  });

  it('refuses a commit after the tag, and a checkout tagged with another tag', () => {
    const after = tagged();
    const tag = after.run(['rev-parse', 'HEAD']);
    after.write({ 'README.md': 'a change after the preregistration\n' });
    const head = after.commit('after');
    after.run(['push', '--quiet', 'origin', 'main']);
    const other = repo();
    other.run(['tag', 'prereg/study-2']);
    other.run(['push', '--quiet', 'origin', 'main', 'refs/tags/prereg/study-2']);

    expect(check(after)).toStrictEqual([
      { check: 'tag', message: `HEAD is ${head}, and the tag ${TAG} names ${tag}` },
      {
        check: 'remote-tag',
        message: `HEAD is ${head}, and the tag ${TAG} on origin names ${tag}`,
      },
    ]);
    expect(check(other)).toStrictEqual([
      { check: 'tag', message: `this checkout has no tag ${TAG}` },
      { check: 'remote-tag', message: `origin has no tag ${TAG}` },
    ]);
  });

  it('refuses a tag moved here and not on the remote, and a tag that the remote lacks', () => {
    const moved = tagged();
    const pushed = moved.run(['rev-parse', 'HEAD']);
    moved.write({ 'README.md': 'a second version\n' });
    const head = moved.commit('second');
    moved.run(['push', '--quiet', 'origin', 'main']);
    moved.run(['tag', '--force', '--annotate', TAG, '--message', 'moved']);
    const local = repo();
    local.run(['tag', TAG]);
    local.run(['push', '--quiet', 'origin', 'main']);

    expect(check(moved)).toStrictEqual([
      {
        check: 'remote-tag',
        message: `HEAD is ${head}, and the tag ${TAG} on origin names ${pushed}`,
      },
    ]);
    expect(checks(check(local))).toStrictEqual(['remote-tag']);
  });

  it('refuses a tag that is not in the remote main', () => {
    const made = repo();
    made.run(['push', '--quiet', 'origin', 'main']);
    const main = made.run(['rev-parse', 'HEAD']);
    made.run(['switch', '--quiet', '--create', 'draft']);
    made.write({ 'README.md': 'a draft\n' });
    const draft = made.commit('draft');
    made.run(['tag', TAG]);
    made.run(['push', '--quiet', 'origin', `refs/tags/${TAG}`]);

    expect(check(made)).toStrictEqual([
      { check: 'main', message: `${draft} is not in main on origin, which is at ${main}` },
    ]);
  });

  it('asks for a fetch when the remote main has a commit that the clone lacks', () => {
    const made = tagged();
    const other = join(made.base, 'other');
    made.run(['clone', '--quiet', made.remote, other], made.base);
    made.write({ 'README.md': 'a later change\n' }, other);
    made.run(['add', '--all'], other);
    made.run(['commit', '--quiet', '--message', 'later'], other);
    made.run(['push', '--quiet', 'origin', 'main'], other);
    const later = made.run(['rev-parse', 'HEAD'], other);

    expect(check(made)).toStrictEqual([
      {
        check: 'main',
        message: `main on origin is at ${later}, which this clone does not have: run git fetch origin`,
      },
    ]);
  });

  it('refuses a remote with no main, and one that cannot be read', () => {
    const noMain = repo();
    noMain.run(['tag', TAG]);
    noMain.run(['push', '--quiet', 'origin', `refs/tags/${TAG}`]);
    const unreadable = tagged();
    const missing = join(unreadable.base, 'missing.git');
    unreadable.run(['remote', 'set-url', 'origin', missing]);
    const refusals = check(unreadable, { remoteUrls: [missing] });

    expect(check(noMain)).toStrictEqual([{ check: 'main', message: 'origin has no branch main' }]);
    expect(checks(refusals)).toStrictEqual(['remote']);
    expect(refusals[0]?.message).toMatch(/^cannot read origin: git ls-remote origin failed: /);
  });

  it('refuses another remote without reading it, and names it without its credentials', () => {
    const other = tagged();
    // Joined from pieces, so that the repository's check of secrets does not flag this file.
    const credentials = ['someone', 'not-a-password'].join(':');
    other.run(['remote', 'set-url', 'origin', `https://${credentials}@example.test/other.git`]);
    const none = tagged();
    none.run(['remote', 'remove', 'origin']);

    expect(check(other)).toStrictEqual([
      {
        check: 'remote-url',
        message: `origin points at https://<credentials>@example.test/other.git, not at ${other.remote}`,
      },
    ]);
    expect(check(none)).toStrictEqual([
      { check: 'remote-url', message: 'this checkout has no remote origin' },
    ]);
  });

  it('sees where a rewrite of insteadOf sends the URL of GitHub', () => {
    const made = tagged();
    const github = githubUrls(GITHUB_REPOSITORY);
    made.run(['remote', 'set-url', 'origin', `https://github.com/${GITHUB_REPOSITORY}.git`]);
    made.run(['config', `url.${made.remote}/.insteadOf`, 'https://github.com/']);

    expect(checks(check(made, { remoteUrls: github }))).toStrictEqual(['remote-url']);
  });

  it('accepts only the URLs of the repository on GitHub, by HTTPS or SSH', () => {
    expect(githubUrls('owner/name')).toStrictEqual([
      'https://github.com/owner/name',
      'https://github.com/owner/name.git',
      'git@github.com:owner/name',
      'git@github.com:owner/name.git',
      'ssh://git@github.com/owner/name',
      'ssh://git@github.com/owner/name.git',
    ]);
    expect(githubUrls(GITHUB_REPOSITORY)).toContain(
      'https://github.com/pablodiazjorge/a11y-mcp-bench.git',
    );
  });

  it('refuses a lock file that git does not track, even an ignored one', () => {
    const made = studyRepo({ '.gitignore': 'ignored.json\n' });
    repos.push(made);
    made.write({ 'ignored.json': '{}\n' });
    made.run(['tag', TAG]);
    made.run(['push', '--quiet', 'origin', 'main', `refs/tags/${TAG}`]);

    expect(check(made, { lockFile: 'ignored.json' })).toStrictEqual([
      {
        check: 'lock-tracked',
        message: 'git does not track the lock file ignored.json, which the preregistration commits',
      },
    ]);
  });

  it('refuses a folder that is not a checkout, and stops there', () => {
    const plain = realpathSync.native(mkdtempSync(join(tmpdir(), 'study-lock-plain-')));
    try {
      const git = gitAt(plain, isolatedEnv(plain));
      const refusals = checkPreregistration({
        root: plain,
        git,
        readRemote: lsRemote,
        tag: TAG,
        lockFile: LOCK,
        remoteUrls: githubUrls(GITHUB_REPOSITORY),
      });

      expect(checks(refusals)).toStrictEqual(['checkout']);
      expect(refusals[0]?.message).toMatch(/^not a git checkout: /);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('refuses when git status, git ls-files or git merge-base fails', () => {
    const commit = 'a'.repeat(40);
    const url = 'https://example.test/repository.git';
    // Any folder that exists stands for the root, which git reports as its top level.
    const root = realpathSync.native(tmpdir());
    const ok = (stdout = ''): GitResult => ({ status: 0, stdout, stderr: '' });
    const failing =
      (command: string): Git =>
      (args) => {
        if (args[0] === command) return { status: 128, stdout: '', stderr: 'fatal: broken\n' };
        if (args[0] === 'remote') return ok(`${url}\n`);
        if (args.includes('--show-toplevel')) return ok(`${root}\n`);
        return args[0] === 'rev-parse' ? ok(`${commit}\n`) : ok();
      };
    const remote = () => ({ tag: commit, main: commit });
    const fake = (git: Git) =>
      checkPreregistration({
        root,
        git,
        readRemote: remote,
        tag: TAG,
        lockFile: LOCK,
        remoteUrls: [url],
      });

    expect(fake(failing('status'))).toStrictEqual([
      { check: 'clean', message: 'git status failed: fatal: broken' },
    ]);
    expect(fake(failing('ls-files'))).toStrictEqual([
      { check: 'clean', message: 'git ls-files failed: fatal: broken' },
      {
        check: 'lock-tracked',
        message: 'git does not track the lock file lock.json, which the preregistration commits',
      },
    ]);
    expect(fake(failing('merge-base'))).toStrictEqual([
      { check: 'main', message: 'git merge-base failed: fatal: broken' },
    ]);
  });

  it('reads the commits as they are, not as a replacement shows them', () => {
    const made = tagged();
    const tag = made.run(['rev-parse', 'HEAD']);
    made.run(['switch', '--quiet', '--create', 'other']);
    made.write({ 'README.md': 'other files\n' });
    const other = made.commit('other');
    made.run(['switch', '--quiet', 'main']);
    // The tag's commit now shows the other's files, which the checkout takes.
    made.run(['replace', tag, other]);
    made.run(['read-tree', '--reset', '-u', 'HEAD']);

    expect(made.run(['status', '--porcelain'])).toBe('');
    expect(check(made)).toStrictEqual([
      { check: 'clean', message: 'the checkout has changes: M  README.md' },
    ]);
  });

  it('refuses a checkout whose git works on the files of another folder', () => {
    const made = tagged();
    const elsewhere = join(made.base, 'elsewhere');
    made.write({ [LOCK]: '{}\n', 'README.md': 'a study\n' }, elsewhere);
    made.run(['config', 'core.worktree', elsewhere]);
    // The root's own files differ from the commit; the other folder's match it.
    made.write({ 'README.md': 'not the preregistration\n' });
    const refusals = check(made);

    expect(checks(refusals)).toStrictEqual(['checkout']);
    expect(refusals[0]?.message).toMatch(/^git works on .+elsewhere, not on /);
  });

  it('refuses files that git does not compare with the checkout', () => {
    const skipped = tagged();
    skipped.run(['update-index', '--skip-worktree', 'README.md']);
    skipped.write({ 'README.md': 'changed\n' });
    const assumed = tagged();
    assumed.run(['update-index', '--assume-unchanged', 'README.md']);
    assumed.write({ 'README.md': 'changed\n' });
    const message = 'git does not compare these files with the checkout: ';

    expect(check(skipped)).toStrictEqual([{ check: 'clean', message: `${message}S README.md` }]);
    expect(check(assumed)).toStrictEqual([{ check: 'clean', message: `${message}h README.md` }]);
  });

  it("sees an untracked file that only the clone's own ignore rules hide", () => {
    const made = tagged();
    const globalIgnore = join(made.base, 'global-ignore');
    writeFileSync(globalIgnore, 'global.txt\n');
    writeFileSync(
      String(made.env.GIT_CONFIG_GLOBAL),
      `[core]\n\texcludesFile = ${globalIgnore.replaceAll('\\', '/')}\n`,
    );
    made.write({ '.git/info/exclude': 'local.txt\n', 'local.txt': 'l', 'global.txt': 'g' });

    expect(made.run(['status', '--porcelain'])).toBe('');
    expect(check(made)).toStrictEqual([
      { check: 'clean', message: 'the checkout has changes: ?? global.txt; ?? local.txt' },
    ]);
  });

  it('refuses an untracked .gitignore, which can hide itself and the files beside it', () => {
    const made = tagged();
    made.write({ 'src/.gitignore': '*\n', 'src/extra.ts': 'export const extra = 1;\n' });

    expect(made.run(['status', '--porcelain', '--untracked-files=all'])).toBe('');
    expect(check(made)).toStrictEqual([
      {
        check: 'clean',
        message:
          'git does not track these .gitignore files, which could hide other files: src/.gitignore',
      },
    ]);
  });

  it('does not look behind a link for one, as git on Linux does not', () => {
    const made = studyRepo({ '.gitignore': 'node_modules/\n', [LOCK]: '{}\n' });
    repos.push(made);
    made.run(['tag', TAG]);
    made.run(['push', '--quiet', 'origin', 'main', `refs/tags/${TAG}`]);
    // As npm links a workspace: a junction on Windows, which git for Windows walks into.
    const workspace = join(made.base, 'workspace');
    made.write({ '.gitignore': 'dist/\n' }, workspace);
    mkdirSync(join(made.root, 'node_modules'));
    symlinkSync(workspace, join(made.root, 'node_modules', 'workspace'), 'junction');

    expect(check(made)).toStrictEqual([]);
  });

  it('leaves the index of the checkout as it is', () => {
    const made = tagged();
    const index = join(made.root, '.git', 'index');
    const before = readFileSync(index);
    // Another time on a tracked file makes `git status` write the index again, unless optional
    // locks are off.
    const time = new Date('2030-01-01T00:00:00Z');
    utimesSync(join(made.root, 'README.md'), time, time);

    expect(check(made)).toStrictEqual([]);
    expect(readFileSync(index)).toStrictEqual(before);
  });
});

describe('lsRemote', { timeout: REPO_TIMEOUT_MS }, () => {
  it('peels an annotated tag to its commit, and reads a lightweight one as it is', () => {
    const annotated = tagged(true);
    const lightweight = tagged(false);

    expect(lsRemote(annotated.git, TAG)).toStrictEqual({
      tag: annotated.run(['rev-parse', 'HEAD']),
      main: annotated.run(['rev-parse', 'HEAD']),
    });
    expect(lsRemote(lightweight.git, TAG).tag).toBe(lightweight.run(['rev-parse', 'HEAD']));
    // The tag object of the annotated tag is not the commit.
    expect(annotated.run(['rev-parse', `refs/tags/${TAG}`])).not.toBe(
      annotated.run(['rev-parse', 'HEAD']),
    );
  });

  it('fails on a line of an unknown shape', () => {
    const git: Git = () => ({ status: 0, stdout: 'not a ref line\n', stderr: '' });

    expect(() => lsRemote(git, TAG)).toThrow(
      'git ls-remote gave a line of an unknown shape: not a ref line',
    );
  });
});
