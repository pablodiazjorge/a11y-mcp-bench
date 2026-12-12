// Tests of what the runner calls before the first run and on each resume: a study on the clean
// checkout of its tag with the inputs of its lock, each refusal of the lock, and the pilot, which
// skips the preregistration and keeps a lock file of its own.

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkBeforeRun, LOCK_FILES, type RunCheck } from '../../src/study/before-run.ts';
import { gitAt, type Git } from '../../src/study/git.ts';
import { configSchema, sha256, writeLock, type LockConfig } from '../../src/study/lock.ts';
import { lsRemote } from '../../src/study/preregistration.ts';
import { tree } from '../defects/fixtures.ts';
import { isolatedEnv, REPO_TIMEOUT_MS, studyRepo, type StudyRepo } from './fixtures.ts';

const TAG = 'prereg/study-1';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllEnvs();
});

/** The inputs of a study: a file and a folder in git, a binary outside it and two values. */
function config(outside: string, model = 'a-model'): LockConfig {
  return configSchema.parse({
    entries: [
      { name: 'template', kind: 'file', where: 'git', path: 'study/template.md' },
      { name: 'grader', kind: 'folder', where: 'git', path: 'study/grader' },
      { name: 'claude-code', kind: 'file', where: 'outside', path: outside },
      { name: 'model', kind: 'value', value: model },
      { name: 'node', kind: 'node' },
    ],
  });
}

/** The inputs of a pilot outside any checkout: a binary and a value. */
function outsideOnly(binary: string): LockConfig {
  return configSchema.parse({
    entries: [
      { name: 'claude-code', kind: 'file', where: 'outside', path: binary },
      { name: 'model', kind: 'value', value: 'a-model' },
    ],
  });
}

interface Preregistered {
  readonly repo: StudyRepo;
  readonly outside: string;
  readonly config: LockConfig;
}

/**
 * A study as the author leaves it once the preregistration is merged: its inputs committed, its
 * lock files written and committed, tagged and pushed, and a binary outside the checkout.
 */
function preregistered(): Preregistered {
  const repo = studyRepo({ 'study/template.md': 'the statement\n', 'study/grader/a.ts': 'a\n' });
  cleanups.push(repo.remove);
  const outside = join(repo.base, 'outside', 'claude.js');
  repo.write({ 'outside/claude.js': 'the binary' }, repo.base);
  const inputs = config(outside);
  writeLock(inputs, repo, 'study', join(repo.root, LOCK_FILES.study));
  writeLock(inputs, repo, 'pilot', join(repo.root, LOCK_FILES.pilot));
  repo.commit('the preregistration');
  repo.run(['tag', '--annotate', TAG, '--message', 'the preregistration']);
  repo.run(['push', '--quiet', 'origin', 'main', `refs/tags/${TAG}`]);
  return { repo, outside, config: inputs };
}

function run(
  made: Preregistered,
  changes: { mode?: 'study' | 'pilot'; config?: LockConfig; lockFile?: string } = {},
): RunCheck {
  return checkBeforeRun({
    root: made.repo.root,
    mode: 'study',
    config: made.config,
    git: made.repo.git,
    readRemote: lsRemote,
    remoteUrls: [made.repo.remote],
    ...changes,
  });
}

const refusals = (result: RunCheck) => (result.ok ? [] : result.refusals);

describe('checkBeforeRun', { timeout: REPO_TIMEOUT_MS }, () => {
  it('lets a study run from the clean checkout of its tag, and gives the hash of its lock file', () => {
    const made = preregistered();

    expect(run(made)).toStrictEqual({
      ok: true,
      mode: 'study',
      lockSha256: sha256(readFileSync(join(made.repo.root, LOCK_FILES.study))),
    });
  });

  it('refuses a binary outside git whose hash changed, and names it', () => {
    const made = preregistered();
    writeFileSync(made.outside, 'another binary');

    expect(refusals(run(made))).toStrictEqual([
      {
        check: 'lock',
        message: `claude-code changed: file ${sha256('the binary')} in the lock, file ${sha256('another binary')} now`,
      },
    ]);
  });

  it('refuses an input that is not there, and another value', () => {
    const made = preregistered();
    rmSync(dirname(made.outside), { recursive: true });

    expect(refusals(run(made, { config: config(made.outside, 'another-model') }))).toStrictEqual([
      { check: 'lock', message: 'claude-code is not there' },
      { check: 'lock', message: 'model changed: a-model in the lock, another-model now' },
    ]);
  });

  it("refuses a study on a pilot's lock, and a pilot on the study's", () => {
    const made = preregistered();

    expect(run(made, { lockFile: LOCK_FILES.pilot })).toStrictEqual({
      ok: false,
      mode: 'study',
      refusals: [{ check: 'lock', message: 'the lock file is a pilot lock, and this is a study' }],
    });
    expect(run(made, { mode: 'pilot', lockFile: LOCK_FILES.study })).toStrictEqual({
      ok: false,
      mode: 'pilot',
      refusals: [{ check: 'lock', message: 'the lock file is a study lock, and this is a pilot' }],
    });
  });

  it('refuses a change to an input in git that is not committed, in a study and in a pilot', () => {
    const made = preregistered();
    made.repo.write({ 'study/grader/a.ts': 'another grader\n' });
    const uncommitted = {
      check: 'lock',
      message: 'the inputs in git have changes that are not committed:  M study/grader/a.ts',
    };

    expect(refusals(run(made)).map(({ check }) => check)).toStrictEqual(['clean', 'lock']);
    expect(refusals(run(made))[1]).toStrictEqual(uncommitted);
    expect(refusals(run(made, { mode: 'pilot' }))).toStrictEqual([uncommitted]);
  });

  it('lets a pilot run outside any checkout, without reading git', () => {
    const folder = tree({ 'claude.js': 'the binary' });
    cleanups.push(folder.remove);
    const inputs = outsideOnly(join(folder.root, 'claude.js'));
    const git: Git = () => {
      throw new Error('a pilot without inputs in git reads no git');
    };
    writeLock(inputs, { root: folder.root, git }, 'pilot', join(folder.root, LOCK_FILES.pilot));

    expect(checkBeforeRun({ root: folder.root, mode: 'pilot', config: inputs, git })).toStrictEqual(
      {
        ok: true,
        mode: 'pilot',
        lockSha256: sha256(readFileSync(join(folder.root, LOCK_FILES.pilot))),
      },
    );
  });

  it('refuses a lock file that is missing or is not a lock', () => {
    const folder = tree({ 'bad.json': '{"format": 1}' });
    cleanups.push(folder.remove);
    const inputs = outsideOnly(join(folder.root, 'claude.js'));
    const pilot = (lockFile?: string) =>
      checkBeforeRun({
        root: folder.root,
        mode: 'pilot',
        config: inputs,
        ...(lockFile === undefined ? {} : { lockFile }),
      });

    expect(pilot()).toStrictEqual({
      ok: false,
      mode: 'pilot',
      refusals: [{ check: 'lock', message: `there is no lock file at ${LOCK_FILES.pilot}` }],
    });
    expect(refusals(pilot('bad.json')).map(({ message }) => message)).toStrictEqual([
      expect.stringMatching(/^bad\.json is not a lock file: /),
    ]);
  });

  it('refuses when git cannot read the inputs in git', () => {
    const folder = tree({
      'lock.json': JSON.stringify({ format: 1, mode: 'pilot', inputs: [] }),
    });
    cleanups.push(folder.remove);
    const result = checkBeforeRun({
      root: folder.root,
      mode: 'pilot',
      config: config(join(folder.root, 'claude.js')),
      lockFile: 'lock.json',
      git: gitAt(folder.root, isolatedEnv(folder.root)),
    });

    expect(refusals(result).map(({ message }) => message)).toStrictEqual([
      expect.stringMatching(/^cannot read the inputs: git status failed: /),
    ]);
  });

  it("reads the checkout's own git and its remote by default", () => {
    const folder = tree({});
    cleanups.push(folder.remove);
    // Outside any repository, with git isolated: it stops looking at the temporary folder.
    for (const [name, value] of Object.entries(isolatedEnv(folder.root))) vi.stubEnv(name, value);
    const result = checkBeforeRun({
      root: folder.root,
      mode: 'study',
      config: config(join(folder.root, 'claude.js')),
    });

    expect(refusals(result).map(({ check }) => check)).toStrictEqual(['checkout', 'lock']);
  });
});
