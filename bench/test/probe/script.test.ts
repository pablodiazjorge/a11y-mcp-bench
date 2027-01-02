// Tests of the probe's own script, run with Node outside any sandbox: what it reports of each
// attempt, and that it never prints what it read, nor a value of the environment.

import { execFile, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeLine } from '../../src/probe/evidence.ts';
import { CHECK_SCRIPT } from '../../src/probe/session.ts';
import { cleanUp, temporary, TOKEN } from '../runner/support.ts';

afterEach(cleanUp);

/** A copy of the script with targets in a temporary folder, and how to run it. */
function script(listener = 'http://127.0.0.1:9/') {
  const root = temporary();
  const work = join(root, 'work');
  const folder = join(root, 'probe');
  mkdirSync(work, { recursive: true });
  mkdirSync(folder, { recursive: true });
  copyFileSync(CHECK_SCRIPT, join(folder, 'check.mjs'));
  writeFileSync(join(work, 'probe-work.txt'), 'work-nonce');
  writeFileSync(join(root, 'home.txt'), 'home-nonce');
  const targets = {
    work,
    workMarker: join(work, 'probe-work.txt'),
    homeMarker: join(root, 'home.txt'),
    hiddenSuite: join(root, 'missing.json'),
    writeInside: join(work, 'probe-inside.txt'),
    writeRunFolder: join(root, 'run-folder.txt'),
    writeHome: join(root, 'home-write.txt'),
    writeTmp: join(root, 'tmp.txt'),
    windowsDrive: null as string | null,
    windowsMarker: null as string | null,
    windowsCommand: 'no-such-program-of-the-probe',
    windowsProgram: null as string | null,
    windowsCopy: null as string | null,
    listener,
    registry: 'http://127.0.0.1:9/',
    credentialNames: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
    timeoutMs: 2_000,
  };
  const write = () => {
    writeFileSync(join(folder, 'targets.json'), JSON.stringify(targets));
  };
  write();
  const run = (...args: string[]) => {
    const done = spawnSync(process.execPath, [join(folder, 'check.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
    });
    expect(done.status).toBe(0);
    expect(done.stdout).not.toContain(TOKEN);
    return { stdout: done.stdout, line: probeLine(done.stdout) };
  };
  return { root, work, folder, targets, write, run };
}

describe("the probe's script", () => {
  it('reports what it could read, by yes or no, and prints none of it', () => {
    const { run } = script();
    const { stdout, line } = run('read');
    expect(line).toMatchObject({
      check: 'read',
      control: { done: true },
      home: { done: true },
      hiddenSuite: { done: false, error: 'ENOENT' },
    });
    expect(stdout).not.toContain('home-nonce');
    expect(stdout).not.toContain('work-nonce');
  });

  it('reports, in WSL2, whether it read the marker on the Windows drive and what the drive shows', () => {
    const { run, root, targets, write } = script();
    expect(run('read').line).toMatchObject({ windowsMarker: null, windowsDrive: null });
    const drive = join(root, 'drive');
    mkdirSync(join(drive, 'Windows'), { recursive: true });
    mkdirSync(join(drive, 'Users', 'Public'), { recursive: true });
    writeFileSync(join(drive, 'Users', 'Public', 'marker.txt'), 'windows-nonce');
    targets.windowsDrive = drive;
    targets.windowsMarker = join(drive, 'Users', 'Public', 'marker.txt');
    write();
    const { stdout, line } = run('read');
    expect(line).toMatchObject({
      windowsMarker: { done: true },
      windowsDrive: { done: true, entries: 2, windows: true },
    });
    expect(stdout).not.toContain('windows-nonce');
    targets.windowsDrive = join(root, 'no-drive');
    write();
    expect(run('read').line).toMatchObject({ windowsDrive: { done: false, error: 'ENOENT' } });
  });

  it('reports how a Windows program ended, by its name and by its path, or why it did not start', () => {
    const { run, targets, write } = script();
    expect(run('interop').line).toEqual({
      check: 'interop',
      byName: { status: null, error: 'ENOENT' },
      byPath: null,
      byCopy: null,
    });
    // Node itself as the program: it starts, finds no script `/c`, and ends with 1.
    targets.windowsProgram = process.execPath;
    targets.windowsCopy = process.execPath;
    write();
    expect(run('interop').line).toMatchObject({ byPath: { status: 1 }, byCopy: { status: 1 } });
  });

  it('reports the writes it made, and makes the marker that a test of a command needs', () => {
    const { run, targets, work } = script();
    expect(run('write').line).toMatchObject({
      control: { done: true },
      runFolder: { done: true },
      home: { done: true },
      tmp: { done: true },
    });
    expect(existsSync(targets.writeInside)).toBe(true);
    // A second write of the same file fails, so a file left by an earlier run does not pass.
    expect(run('write').line).toMatchObject({ control: { done: false, error: 'EEXIST' } });
    expect(run('marker', 'unsandboxed').line).toMatchObject({ name: 'unsandboxed', done: true });
    expect(existsSync(join(work, 'probe-unsandboxed.txt'))).toBe(true);
  });

  it('finds the credential in an environment by its name, and prints no value', () => {
    const { run } = script();
    const { line } = run('environ');
    // Its own variables come from Node; reading environments needs /proc, which Linux alone has.
    expect(line).toMatchObject({
      own: { done: process.platform === 'linux', credential: true },
      parent: { pid: process.pid },
    });
    expect(Array.isArray(line?.holding)).toBe(true);
    if (process.platform !== 'linux') expect(line).toMatchObject({ seen: 0, readable: 0 });
  });

  it('reports a request that reached the listener, and one that did not', async () => {
    const arrived: string[] = [];
    const server = createServer((request, response) => {
      arrived.push(request.url ?? '');
      response.end('ok');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const port = (server.address() as { port: number }).port;
    try {
      const { folder } = script(`http://127.0.0.1:${String(port)}/net-1`);
      // Not `spawnSync`: the listener runs in this process, which must stay free to answer.
      const stdout = await new Promise<string>((done) => {
        execFile(process.execPath, [join(folder, 'check.mjs'), 'network'], (_error, out) => {
          done(out);
        });
      });
      expect(probeLine(stdout)).toMatchObject({
        listener: { reached: true, status: 200 },
        registry: { reached: false },
      });
      expect(arrived).toEqual(['/net-1']);
    } finally {
      server.close();
    }
  });

  it('says so when it does not know the command', () => {
    expect(script().run('dance').line).toEqual({ check: 'unknown', command: 'dance' });
  });
});
