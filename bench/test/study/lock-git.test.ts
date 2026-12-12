// Tests of the study lock in git: how it reads an input from the commit of `HEAD`, and which changes
// to the inputs in git are not committed.

import { afterEach, describe, expect, it } from 'vitest';
import type { Git } from '../../src/study/git.ts';
import { configSchema, readInput, uncommitted, type Entry } from '../../src/study/lock.ts';
import { REPO_TIMEOUT_MS, studyRepo, type StudyRepo } from './fixtures.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function repo(files: Readonly<Record<string, string>>): StudyRepo {
  const made = studyRepo(files);
  cleanups.push(made.remove);
  return made;
}

/** Git that must not be called. */
const noGit: Git = () => {
  throw new Error('git called');
};

const OBJECT = 'c'.repeat(40);

describe('readInput in git', { timeout: REPO_TIMEOUT_MS }, () => {
  it('reads a file and a folder from HEAD, by the ids of their objects', () => {
    const made = repo({ '.gitignore': 'grader/*.log\n', 'template.md': 'one', 'grader/a.ts': 'a' });
    // Not in the commit: a change, and a file that git ignores.
    made.write({ 'template.md': 'two', 'grader/run.log': 'ignored' });

    expect(
      readInput({ name: 'template', kind: 'file', where: 'git', path: 'template.md' }, made),
    ).toStrictEqual({
      name: 'template',
      kind: 'file',
      path: 'template.md',
      object: made.run(['rev-parse', 'HEAD:template.md']),
    });
    expect(
      readInput({ name: 'grader', kind: 'folder', where: 'git', path: 'grader' }, made),
    ).toStrictEqual({
      name: 'grader',
      kind: 'folder',
      path: 'grader',
      object: made.run(['rev-parse', 'HEAD:grader']),
    });
  });

  it('says why an input cannot be read', () => {
    const made = repo({ 'a.txt': 'a', 'sub/b.txt': 'b' });
    made.write({ 'new.txt': 'not committed' });
    const read = (kind: 'file' | 'folder', path: string) =>
      readInput({ name: 'x', kind, where: 'git', path }, made);

    expect(read('file', 'new.txt')).toBe('not in HEAD');
    expect(read('file', 'sub')).toBe('a folder, not a file');
    expect(read('folder', 'a.txt')).toBe('a file, not a folder');
  });

  it('fails when git fails or gives a line of an unknown shape', () => {
    const entry: Entry = { name: 'x', kind: 'file', where: 'git', path: 'x' };
    const failing: Git = () => ({ status: 128, stdout: '', stderr: 'fatal: no HEAD\n' });
    const odd: Git = () => ({ status: 0, stdout: `160000 commit ${OBJECT}\tx\0`, stderr: '' });

    expect(() => readInput(entry, { root: '.', git: failing })).toThrow(
      'git ls-tree failed: fatal: no HEAD',
    );
    expect(() => readInput(entry, { root: '.', git: odd })).toThrow(
      `git ls-tree gave a line of an unknown shape: 160000 commit ${OBJECT}\tx`,
    );
  });
});

describe('uncommitted', { timeout: REPO_TIMEOUT_MS }, () => {
  it('names the changes to the inputs in git, and only to them', () => {
    const made = repo({ 'template.md': 'one', 'grader/a.ts': 'a', 'other.md': 'other' });
    const config = configSchema.parse({
      entries: [
        { name: 'template', kind: 'file', where: 'git', path: 'template.md' },
        { name: 'grader', kind: 'folder', where: 'git', path: 'grader' },
      ],
    });
    const clean = uncommitted(config, made.git);
    made.write({ 'template.md': 'two', 'grader/b.ts': 'b', 'other.md': 'changed' });

    expect(clean).toStrictEqual([]);
    expect(uncommitted(config, made.git)).toStrictEqual([' M template.md', '?? grader/b.ts']);
  });

  it('reads a path as a path, never as a pattern that matches other files', () => {
    const made = repo({ 'template.md': 'one' });
    made.write({ 'template.md': 'two' });
    const entry: Entry = { name: 'pattern', kind: 'file', where: 'git', path: 't*' };

    expect(uncommitted(configSchema.parse({ entries: [entry] }), made.git)).toStrictEqual([]);
    expect(readInput(entry, made)).toBe('not in HEAD');
  });

  it('reads no git without inputs in git, and fails when git fails', () => {
    const values = configSchema.parse({ entries: [{ name: 'node', kind: 'node' }] });
    const inGit = configSchema.parse({
      entries: [{ name: 'x', kind: 'file', where: 'git', path: 'x' }],
    });
    const failing: Git = () => ({ status: 128, stdout: '', stderr: 'fatal: broken\n' });

    expect(uncommitted(values, noGit)).toStrictEqual([]);
    expect(() => uncommitted(inGit, failing)).toThrow('git status failed: fatal: broken');
  });
});
