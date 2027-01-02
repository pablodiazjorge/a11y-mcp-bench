// Tests of the agent's change, with git on a small folder made by hand, and of the round trip
// through the grader's reading of a diff (`readDiffListing`).

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_DIR, readDiffListing } from '../../src/grader/agent-diff.ts';
import {
  agentChange,
  dropSandboxMountPoints,
  holds,
  PATHSPECS,
  SANDBOX_MOUNT_POINTS,
  sandboxNamesIn,
  snapshotSeeded,
  UnreadableChange,
} from '../../src/runner/change.ts';
import { cleanUp, temporary, TOKEN } from './support.ts';

afterEach(cleanUp);

/** A work folder and an attempt folder, with `files` in the work folder. */
function folders(files: Record<string, string | Buffer>): { work: string; attempt: string } {
  const root = temporary();
  const work = join(root, 'attempt', 'work');
  const attempt = join(root, 'attempt');
  for (const [path, content] of Object.entries(files)) write(work, path, content);
  return { work, attempt };
}

function write(folder: string, path: string, content: string | Buffer): void {
  mkdirSync(join(folder, path, '..'), { recursive: true });
  writeFileSync(join(folder, path), content);
}

/** The files and lines that the grader reads in `diff`, as `git apply` lists them. */
function listing(diff: Uint8Array, root: string): ReturnType<typeof readDiffListing> {
  const file = join(root, 'agent.diff');
  writeFileSync(file, diff);
  const listed = spawnSync(
    'git',
    ['apply', '--numstat', '--summary', `--directory=${APP_DIR}`, file],
    {
      cwd: root,
      encoding: 'utf8',
    },
  );
  return readDiffListing(listed.stdout);
}

describe("the agent's change", () => {
  it('is empty when the agent changed nothing', async () => {
    const { work, attempt } = folders({ 'src/app.ts': 'a\n' });
    const snapshot = await snapshotSeeded(work, attempt);
    expect(snapshot.tree).toMatch(/^[0-9a-f]{40,64}$/);
    expect((await agentChange(snapshot, work)).length).toBe(0);
  });

  it('holds every change of the app, whatever its .gitignore and .gitattributes say', async () => {
    const { work, attempt } = folders({
      'src/app.ts': 'a\nb\n',
      '.gitignore': 'ignored.txt\n',
      '.gitattributes': '* text eol=crlf\n*.ts -diff filter=other\n',
      'ignored.txt': 'kept\n',
      'src/latin.txt': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]),
    });
    const snapshot = await snapshotSeeded(work, attempt);
    write(work, 'src/app.ts', 'a\nB\n');
    write(work, 'src/new.ts', 'new\n');
    rmSync(join(work, 'ignored.txt'));
    write(work, 'src/latin.txt', Buffer.from([0x63, 0x61, 0x66, 0xe8, 0x0a]));
    const diff = Buffer.from(await agentChange(snapshot, work));
    const text = diff.toString('latin1');
    expect(text).toContain('diff --git a/src/app.ts b/src/app.ts');
    expect(text).toContain('+B');
    expect(text).toContain('deleted file mode 100644');
    expect(text).toContain('new file mode 100644');
    expect(diff.includes(Buffer.from([0x66, 0xe8]))).toBe(true);
    expect(text).not.toContain('\r');
    expect(listing(diff, attempt)).toEqual({
      ok: true,
      files: ['ignored.txt', 'src/app.ts', 'src/latin.txt', 'src/new.ts'],
    });
  });

  it('leaves out the folders that a copy leaves out, at any depth and in any case', async () => {
    const { work, attempt } = folders({ 'src/app.ts': 'a\n' });
    const snapshot = await snapshotSeeded(work, attempt);
    for (const path of [
      'node_modules/x/i.js',
      'src/node_modules/y.js',
      'Dist/main.js',
      '.angular/cache/a',
      'coverage/c.json',
      'out-tsc/o.js',
    ]) {
      write(work, path, 'built\n');
    }
    expect((await agentChange(snapshot, work)).length).toBe(0);
    expect(PATHSPECS).toContain(':(exclude,glob,icase)**/node_modules/**');
  });

  it('fails when git cannot read the snapshot', async () => {
    const { work, attempt } = folders({ 'src/app.ts': 'a\n' });
    const snapshot = await snapshotSeeded(work, attempt);
    await expect(agentChange({ ...snapshot, tree: 'f'.repeat(40) }, work)).rejects.toThrow(
      /git diff failed/,
    );
    await expect(snapshotSeeded(join(work, 'missing'), attempt)).rejects.toThrow(/git/);
  });

  it('fails when the agent made a repository of its own inside the app', async () => {
    const { work, attempt } = folders({ 'src/app.ts': 'a\n' });
    const snapshot = await snapshotSeeded(work, attempt);
    write(work, 'src/lib/.git/HEAD', 'ref: refs/heads/main\n');
    mkdirSync(join(work, 'src/lib/.git/objects'), { recursive: true });
    mkdirSync(join(work, 'src/lib/.git/refs'), { recursive: true });
    write(work, 'src/lib/x.ts', 'x\n');
    await expect(agentChange(snapshot, work)).rejects.toThrow(UnreadableChange);
  });

  it('counts any other refusal of git add as a fault of the machine, not of the agent', async () => {
    const { work, attempt } = folders({ 'src/app.ts': 'a\n' });
    const snapshot = await snapshotSeeded(work, attempt);
    rmSync(snapshot.gitDir, { recursive: true, force: true });
    const read = agentChange(snapshot, work);
    await expect(read).rejects.toThrow(/git add failed/);
    await expect(read).rejects.not.toBeInstanceOf(UnreadableChange);
  });
});

describe("the sandbox's mount points", () => {
  it('drops the empty files that the sandbox left at the root, and keeps what the agent or the seed made', async () => {
    const { work, attempt } = folders({ 'src/app.ts': 'export const app = 1;\n', '.npmrc': '' });
    const seeded = sandboxNamesIn(work);
    expect(seeded).toEqual(['.npmrc']);
    const snapshot = await snapshotSeeded(work, attempt);
    for (const name of SANDBOX_MOUNT_POINTS) {
      if (name !== '.npmrc') writeFileSync(join(work, name), '');
    }
    // What the agent wrote: a file of the list with content, the same name below the root, and
    // files of its own, empty or not.
    write(work, '.env.local', 'API=1\n');
    write(work, 'src/.env', '');
    write(work, 'dump.html', '<html></html>');
    write(work, 'notes.txt', '');
    rmSync(join(work, 'yarn.lock'));
    mkdirSync(join(work, 'yarn.lock'));
    write(work, 'yarn.lock/inside.txt', 'x');
    const dropped = dropSandboxMountPoints(work, seeded);
    expect(dropped).toEqual(
      SANDBOX_MOUNT_POINTS.filter((name) => !['.npmrc', '.env.local', 'yarn.lock'].includes(name)),
    );
    for (const name of dropped) expect(existsSync(join(work, name))).toBe(false);
    expect(listing(await agentChange(snapshot, work), attempt)).toEqual({
      ok: true,
      files: ['.env.local', 'dump.html', 'notes.txt', 'src/.env', 'yarn.lock/inside.txt'],
    });
  });
});

describe('holds', () => {
  it('finds the credential in the bytes of a change', () => {
    expect(holds(Buffer.from(`+const t = '${TOKEN}';`), TOKEN)).toBe(true);
    expect(holds(Buffer.from('+const t = 1;'), TOKEN)).toBe(false);
    expect(holds(new Uint8Array(), TOKEN)).toBe(false);
  });
});
