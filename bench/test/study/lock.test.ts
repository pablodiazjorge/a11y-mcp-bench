// Tests of the study lock: its schemas, the digest of a folder outside git, how an input outside
// git is read, what a comparison names, and the file that it writes.

import { existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compareLocks,
  computeLock,
  configSchema,
  describeDifference,
  folderDigest,
  parseLock,
  readConfig,
  readInput,
  sha256,
  writeLock,
  type Checkout,
  type Entry,
  type Lock,
} from '../../src/study/lock.ts';
import { tree } from '../defects/fixtures.ts';
import { REPO_TIMEOUT_MS, studyRepo, type StudyRepo } from './fixtures.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function folder(files: Readonly<Record<string, string>>): string {
  const made = tree(files);
  cleanups.push(made.remove);
  return made.root;
}

function repo(files: Readonly<Record<string, string>>): StudyRepo {
  const made = studyRepo(files);
  cleanups.push(made.remove);
  return made;
}

/** A checkout outside git, whose git must not be called. */
function plain(root: string): Checkout {
  return {
    root,
    git: () => {
      throw new Error('git called');
    },
  };
}

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const OBJECT = 'c'.repeat(40);

describe('configSchema', () => {
  it('reads each kind of entry', () => {
    const entries: Entry[] = [
      {
        name: 'ground-truth',
        kind: 'file',
        where: 'git',
        path: 'fixtures/defects/ground-truth.json',
      },
      { name: 'grader', kind: 'folder', where: 'git', path: 'bench/src/grader' },
      { name: 'claude-code', kind: 'file', where: 'outside', path: '/opt/claude/cli.js' },
      {
        name: 'app-install',
        kind: 'folder',
        where: 'outside',
        path: '/opt/app/node_modules',
        exclude: ['.vite', '.angular/cache'],
      },
      { name: 'model', kind: 'value', value: 'a-model' },
      { name: 'node', kind: 'node' },
    ];

    expect(configSchema.parse({ entries })).toStrictEqual({ entries });
  });

  it('refuses two entries with one name, no entry, and a key it does not know', () => {
    const value = { name: 'model', kind: 'value', value: 'a-model' };

    expect(configSchema.safeParse({ entries: [value, value] }).success).toBe(false);
    expect(configSchema.safeParse({ entries: [] }).success).toBe(false);
    expect(configSchema.safeParse({ entries: [{ ...value, more: 1 }] }).success).toBe(false);
  });

  it('refuses a path in git, or one that a folder leaves out, that is absolute, leaves its folder or has a backslash', () => {
    for (const path of ['/etc/passwd', 'C:/x', 'c:x', '../x', 'a/../../x', 'a\\b']) {
      const file = { name: 'x', kind: 'file', where: 'git', path };
      const outside = { name: 'x', kind: 'folder', where: 'outside', path: '/x', exclude: [path] };

      expect(configSchema.safeParse({ entries: [file] }).success, path).toBe(false);
      expect(configSchema.safeParse({ entries: [outside] }).success, path).toBe(false);
    }
  });

  it('lets only a folder outside git leave out paths, and not an empty list of them', () => {
    const exclude = ['.vite'];
    for (const entry of [
      { name: 'x', kind: 'folder', where: 'git', path: 'x', exclude },
      { name: 'x', kind: 'file', where: 'outside', path: '/x', exclude },
      { name: 'x', kind: 'folder', where: 'outside', path: '/x', exclude: [] },
    ]) {
      expect(configSchema.safeParse({ entries: [entry] }).success, JSON.stringify(entry)).toBe(
        false,
      );
    }
  });

  it('is what readConfig reads from a file, which throws on anything else', () => {
    const root = folder({
      'good.json': JSON.stringify({ entries: [{ name: 'node', kind: 'node' }] }),
      'bad.json': JSON.stringify({ entries: [{ name: 'Node', kind: 'node' }] }),
    });

    expect(readConfig(join(root, 'good.json'))).toStrictEqual({
      entries: [{ name: 'node', kind: 'node' }],
    });
    expect(() => readConfig(join(root, 'bad.json'))).toThrow(/lowercase letters/);
  });
});

describe('folderDigest', () => {
  it('is the SHA-256 of its lines, path and hash, sorted by code unit', () => {
    // NTFS lists `a.txt` before `B.txt`; by code unit, `B` (0x42) comes before `a` (0x61).
    const root = folder({ 'a.txt': 'a', 'B.txt': 'b', 'sub/c.txt': 'c' });
    const lines = [`B.txt\0${sha256('b')}`, `a.txt\0${sha256('a')}`, `sub/c.txt\0${sha256('c')}`];

    expect(folderDigest(root)).toStrictEqual({ sha256: sha256(lines.join('\n')), files: 3 });
  });

  it('depends on the paths and bytes of the files', () => {
    const one = folder({ 'a.txt': 'a', 'sub/b.txt': 'b' });
    const changed = folder({ 'a.txt': 'a', 'sub/b.txt': 'c' });
    const moved = folder({ 'a.txt': 'a', 'other/b.txt': 'b' });

    expect(folderDigest(changed).sha256).not.toBe(folderDigest(one).sha256);
    expect(folderDigest(moved).sha256).not.toBe(folderDigest(one).sha256);
  });

  it('leaves out the paths that it is told to, with everything under them', () => {
    const exclude = ['.vite', '.angular/cache', 'notes.txt'];
    const clean = folder({ 'a.txt': 'a', '.angular/kept.json': 'kept' });
    const cached = folder({
      'a.txt': 'a',
      '.angular/kept.json': 'kept',
      '.angular/cache/build/1.json': 'one run',
      '.vite/deps/x.js': 'x',
      'notes.txt': 'a note',
    });
    const digest = folderDigest(cached, exclude);
    writeFileSync(join(cached, '.angular', 'cache', 'build', '1.json'), 'another run');

    expect(digest).toStrictEqual(folderDigest(clean));
    expect(digest.files).toBe(2);
    expect(folderDigest(cached, exclude)).toStrictEqual(digest);
    // Only the path from the folder's root: a `notes.txt` deeper down still counts.
    expect(folderDigest(folder({ 'sub/notes.txt': 'n' }), exclude).files).toBe(1);
  });

  it('counts a link by its target and does not follow it', () => {
    const target = folder({ 'inside.txt': 'one' });
    const other = folder({ 'inside.txt': 'one' });
    const root = folder({ 'a.txt': 'a' });
    // A junction on Windows, which needs no rights; a symbolic link elsewhere.
    symlinkSync(target, join(root, 'linked'), 'junction');
    const linked = folderDigest(root);
    writeFileSync(join(target, 'inside.txt'), 'two');

    expect(linked.files).toBe(2);
    expect(folderDigest(root)).toStrictEqual(linked);
    unlinkSync(join(root, 'linked'));
    symlinkSync(other, join(root, 'linked'), 'junction');
    expect(folderDigest(root).sha256).not.toBe(linked.sha256);
  });

  // Windows keeps no socket in a folder, so this runs where the study does.
  it.skipIf(process.platform === 'win32')(
    'counts a socket by its type, without reading it',
    async () => {
      const root = folder({ 'a.txt': 'a' });
      const server = createServer();
      await new Promise<void>((done) => server.listen(join(root, 'server.sock'), done));
      try {
        const lines = [`a.txt\0${sha256('a')}`, 'server.sock\0special\0socket'];

        expect(folderDigest(root)).toStrictEqual({ sha256: sha256(lines.join('\n')), files: 2 });
      } finally {
        await new Promise((done) => server.close(done));
      }
    },
  );
});

describe('readInput outside git', () => {
  it('reads a value, the version of Node, a file and a folder, without their paths', () => {
    const root = folder({ 'claude.js': 'binary', 'install/a.js': 'a', 'install/.vite/x': 'x' });
    const checkout = plain(root);

    expect(readInput({ name: 'model', kind: 'value', value: 'a-model' }, checkout)).toStrictEqual({
      name: 'model',
      kind: 'value',
      value: 'a-model',
    });
    expect(readInput({ name: 'node', kind: 'node' }, checkout)).toStrictEqual({
      name: 'node',
      kind: 'value',
      value: process.versions.node,
    });
    // A path outside git may hold the name of a local account, so the lock keeps none.
    expect(
      readInput(
        { name: 'claude-code', kind: 'file', where: 'outside', path: join(root, 'claude.js') },
        checkout,
      ),
    ).toStrictEqual({ name: 'claude-code', kind: 'file', sha256: sha256('binary') });
    expect(
      readInput(
        { name: 'install', kind: 'folder', where: 'outside', path: 'install', exclude: ['.vite'] },
        checkout,
      ),
    ).toStrictEqual({
      name: 'install',
      kind: 'folder',
      exclude: ['.vite'],
      ...folderDigest(join(root, 'install'), ['.vite']),
    });
  });

  it('says why an input cannot be read', () => {
    const checkout = plain(folder({ 'a.txt': 'a', 'sub/b.txt': 'b' }));
    const read = (kind: 'file' | 'folder', path: string) =>
      readInput(
        kind === 'file'
          ? { name: 'x', kind, where: 'outside', path }
          : { name: 'x', kind, where: 'outside', path },
        checkout,
      );

    expect(read('file', 'missing.txt')).toBe('not there');
    expect(read('file', 'sub')).toBe('a folder, not a file');
    expect(read('folder', 'a.txt')).toBe('a file, not a folder');
  });
});

describe('compareLocks', () => {
  const lock = (inputs: Lock['inputs'], mode: Lock['mode'] = 'study'): Lock => ({
    format: 1,
    mode,
    inputs,
  });
  const locked = lock([
    { name: 'template', kind: 'file', path: 'template.md', object: OBJECT },
    { name: 'chromium', kind: 'folder', files: 3, sha256: HASH },
    { name: 'model', kind: 'value', value: 'a-model' },
  ]);

  it('finds nothing when the inputs are those of the lock', () => {
    expect(compareLocks(locked, locked)).toStrictEqual([]);
  });

  it('names each difference: the mode, an object, a value, an input not there, dropped or added', () => {
    const now = lock(
      [
        { name: 'template', kind: 'file', path: 'template.md', object: 'd'.repeat(40) },
        { name: 'model', kind: 'value', value: 'another-model' },
        { name: 'effort', kind: 'value', value: 'medium' },
      ],
      'pilot',
    );
    const absent = new Map([
      ['chromium', 'not there' as const],
      ['re2', 'a folder, not a file' as const],
    ]);
    const differences = compareLocks(locked, now, absent);

    expect(differences.map((difference) => describeDifference(difference))).toStrictEqual([
      'the lock file is a study lock, and this is a pilot',
      `template changed: file ${OBJECT} in the lock, file ${'d'.repeat(40)} now`,
      'chromium is not there',
      'model changed: a-model in the lock, another-model now',
      're2 is a folder, not a file',
      'effort is in the configuration and not in the lock',
    ]);
    expect(
      compareLocks(locked, lock(locked.inputs.slice(0, 2))).map((difference) =>
        describeDifference(difference),
      ),
    ).toStrictEqual(['model is in the lock and no longer in the configuration']);
  });

  it('sees a folder outside git whose hash changed, and a file that became a folder', () => {
    const now = lock([
      { name: 'template', kind: 'folder', path: 'template.md', object: OBJECT },
      { name: 'chromium', kind: 'folder', files: 3, sha256: OTHER },
      { name: 'model', kind: 'value', value: 'a-model' },
    ]);

    expect(compareLocks(locked, now)).toStrictEqual([
      { kind: 'changed', name: 'template', locked: `file ${OBJECT}`, now: `folder ${OBJECT}` },
      { kind: 'changed', name: 'chromium', locked: `folder ${HASH}`, now: `folder ${OTHER}` },
    ]);
  });

  it('sees a folder that leaves out more than its lock, with the same hash', () => {
    const now = lock([
      { name: 'template', kind: 'file', path: 'template.md', object: OBJECT },
      { name: 'chromium', kind: 'folder', exclude: ['.vite', 'src'], files: 3, sha256: HASH },
      { name: 'model', kind: 'value', value: 'a-model' },
    ]);

    expect(
      compareLocks(locked, now).map((difference) => describeDifference(difference)),
    ).toStrictEqual([
      `chromium changed: folder ${HASH} in the lock, folder ${HASH} without .vite, src now`,
    ]);
  });
});

describe('writeLock and parseLock', { timeout: REPO_TIMEOUT_MS }, () => {
  const config = configSchema.parse({
    entries: [
      { name: 'template', kind: 'file', where: 'git', path: 'template.md' },
      { name: 'model', kind: 'value', value: 'a-model' },
    ],
  });

  it('writes the lock of the inputs as the commit holds them, which parseLock reads back', () => {
    const made = repo({ 'template.md': 'the statement' });
    const path = join(made.root, 'bench', 'study', 'study-1.lock.json');
    const written = writeLock(config, made, 'study', path);
    const text = readFileSync(path, 'utf8');

    expect(written).toStrictEqual(computeLock(config, made, 'study').lock);
    expect(written.inputs[0]).toMatchObject({
      object: made.run(['rev-parse', 'HEAD:template.md']),
    });
    expect(parseLock(text)).toStrictEqual(written);
    expect(text).toBe(`${JSON.stringify(written, null, 2)}\n`);
  });

  it('writes nothing when an input in git has a change that is not committed', () => {
    const made = repo({ 'template.md': 'the statement' });
    made.write({ 'template.md': 'another statement' });
    const path = join(made.root, 'lock.json');

    expect(() => writeLock(config, made, 'study', path)).toThrow(
      'cannot write the lock: the inputs in git have changes that are not committed:  M template.md',
    );
    expect(existsSync(path)).toBe(false);
  });

  it('writes nothing when an input cannot be read', () => {
    const made = repo({ 'sub/a.txt': 'a' });
    const missing = configSchema.parse({
      entries: [
        { name: 'template', kind: 'file', where: 'git', path: 'template.md' },
        { name: 'sub', kind: 'file', where: 'git', path: 'sub' },
      ],
    });
    const path = join(made.base, 'lock.json');

    expect(() => writeLock(missing, made, 'pilot', path)).toThrow(
      'cannot write the lock: template is not in HEAD; sub is a folder, not a file',
    );
    expect(existsSync(path)).toBe(false);
  });

  it('refuses a lock of another format, mode or shape', () => {
    const good = {
      format: 1,
      mode: 'study',
      inputs: [{ name: 'model', kind: 'value', value: 'm' }],
    };
    const parse = (value: unknown) => () => parseLock(JSON.stringify(value));

    expect(parse(good)()).toStrictEqual(good);
    expect(parse({ ...good, format: 2 })).toThrow();
    expect(parse({ ...good, mode: 'trial' })).toThrow();
    expect(parse({ ...good, inputs: [...good.inputs, ...good.inputs] })).toThrow(
      /two inputs have the same name/,
    );
    expect(
      parse({ ...good, inputs: [{ name: 'x', kind: 'file', path: '/abs', object: OBJECT }] }),
    ).toThrow();
    expect(() => parseLock('not json')).toThrow();
  });
});
