// Tests of `npm run study-lock`: each command, in a pilot outside any checkout and in a study on a
// repository with a bare remote, with a context that records what it prints.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, REAL, ROOT, type Context } from '../../scripts/study-lock.ts';
import { LOCK_FILES } from '../../src/study/before-run.ts';
import { gitAt } from '../../src/study/git.ts';
import { GITHUB_REPOSITORY, githubUrls, lsRemote } from '../../src/study/preregistration.ts';
import { ROOT as REPOSITORY, tree } from '../defects/fixtures.ts';
import { REPO_TIMEOUT_MS, studyRepo } from './fixtures.ts';

const TAG = 'prereg/study-1';
/** A configuration with an input in git, or with the same file read as one outside it. */
const config = (where: 'git' | 'outside') =>
  JSON.stringify({
    entries: [
      { name: 'template', kind: 'file', where, path: 'template.md' },
      { name: 'model', kind: 'value', value: 'a-model' },
    ],
  });

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});

/** A context on `root` that records what it prints, with git in `env` and `remoteUrls`. */
function context(root: string, env: NodeJS.ProcessEnv = {}, remoteUrls: string[] = []) {
  const printed: string[] = [];
  const value: Context = {
    root,
    print: (line) => printed.push(line),
    git: (at) => gitAt(at, env),
    readRemote: lsRemote,
    remoteUrls,
  };
  return { value, printed };
}

describe('npm run study-lock', { timeout: REPO_TIMEOUT_MS }, () => {
  it('writes a pilot lock, checks it, and names what changed', () => {
    const folder = tree({ 'template.md': 'the statement', 'lock.config.json': config('outside') });
    cleanups.push(folder.remove);
    const { value, printed } = context(folder.root);

    expect(main(['write', '--config', 'lock.config.json', '--pilot'], value)).toBe(0);
    const hash = /[0-9a-f]{64}/;
    expect(main(['check', '--pilot', '--config', 'lock.config.json'], value)).toBe(0);
    writeFileSync(join(folder.root, 'template.md'), 'another statement');
    expect(main(['check', '--config', 'lock.config.json', '--pilot'], value)).toBe(1);

    expect(printed).toStrictEqual([
      `wrote the pilot lock of 2 inputs to ${LOCK_FILES.pilot}`,
      expect.stringMatching(
        new RegExp(
          `^the pilot may run: the inputs are those of ${LOCK_FILES.pilot} \\(SHA-256 ${hash.source}\\)$`,
        ),
      ),
      expect.stringMatching(
        /^lock: template changed: file [0-9a-f]{64} in the lock, file [0-9a-f]{64} now$/,
      ),
      'the pilot may not run: 1 refusal',
    ]);
  });

  it('checks a study on the clean checkout of its tag, with another lock file', () => {
    const repo = studyRepo({ 'template.md': 'the statement', 'lock.config.json': config('git') });
    cleanups.push(repo.remove);
    const { value, printed } = context(repo.root, repo.env, [repo.remote]);
    expect(
      main(['write', '--config', 'lock.config.json', '--lock', 'study.lock.json'], value),
    ).toBe(0);
    repo.commit('the preregistration');
    repo.run(['tag', TAG]);
    repo.run(['push', '--quiet', 'origin', 'main', `refs/tags/${TAG}`]);

    expect(
      main(['check', '--config', 'lock.config.json', '--lock', 'study.lock.json'], value),
    ).toBe(0);
    expect(main(['check', '--config', 'lock.config.json'], value)).toBe(1);
    expect(printed).toStrictEqual([
      'wrote the study lock of 2 inputs to study.lock.json',
      expect.stringMatching(
        /^the study may run: the checkout is the preregistration's, and the inputs are those of study\.lock\.json \(SHA-256 [0-9a-f]{64}\)$/,
      ),
      `lock-tracked: git does not track the lock file ${LOCK_FILES.study}, which the preregistration commits`,
      `lock: there is no lock file at ${LOCK_FILES.study}`,
      'the study may not run: 2 refusals',
    ]);
  });

  it('refuses a command or an option that it does not know', () => {
    const { value } = context(ROOT);
    const usage = /^usage: npm run study-lock/;

    for (const args of [
      [],
      ['verify'],
      ['check'],
      ['check', '--config'],
      ['check', '--config', 'a.json', '--lock'],
      ['write', '--config', 'a.json', '--all'],
    ]) {
      expect(() => main(args, value), args.join(' ')).toThrow(usage);
    }
  });

  it('runs on the repository, with its git and remote, and prints to the console', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    REAL.print('a line');

    expect(REAL.root).toBe(REPOSITORY);
    expect(REAL.readRemote).toBe(lsRemote);
    expect(REAL.remoteUrls).toStrictEqual(githubUrls(GITHUB_REPOSITORY));
    expect(REAL.git(REAL.root)(['--version']).stdout).toMatch(/^git version /);
    expect(log).toHaveBeenCalledWith('a line');
  });
});
