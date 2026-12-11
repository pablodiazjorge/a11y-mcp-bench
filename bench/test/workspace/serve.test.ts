// Tests of the served app, with a stand-in for the Angular CLI that logs and writes a small build as
// the real one does, and then waits, as a build in watch mode does, so that nothing is built; the
// real build runs in `real.test.ts`.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serveStatic } from '../../../scripts/static-server.ts';
import {
  ended,
  gatedServer,
  killTree,
  serveApp,
  type ServedApp,
} from '../../src/workspace/serve.ts';
import { tree } from '../defects/fixtures.ts';

/**
 * A stand-in for the Angular CLI, which the file `MODE` of its working folder drives:
 * - `fail` exits with an error, `hang` writes nothing, and `broken` logs a failed first build;
 * - anything else logs a finished build, then writes it, as the real CLI does, with its process id
 *   beside it;
 * - `rebuild` then rebuilds when a file `CHANGE` appears: it logs the start, writes an `index.html`
 *   that names `next.js`, and writes `next.js` and logs the end only when a file `GO` appears.
 */
const NG = `
const fs = require('node:fs');
const path = require('node:path');
const out = process.argv.find((arg) => arg.startsWith('--output-path=')).slice('--output-path='.length);
const browser = path.join(out, 'browser');
const mode = fs.readFileSync('MODE', 'utf8').trim();
if (mode === 'fail') {
  console.error('the build failed');
  process.exit(1);
}
fs.mkdirSync(browser, { recursive: true });
fs.writeFileSync(path.join(out, 'pid'), String(process.pid));
setInterval(() => {}, 1 << 30);
if (mode === 'broken') console.log('Application bundle generation failed. [0.1 seconds]');
if (mode !== 'hang' && mode !== 'broken') {
  console.log('Application bundle generation complete. [0.1 seconds]');
  fs.writeFileSync(path.join(browser, 'index.html'), '<script src="main.js"></script>');
  fs.writeFileSync(path.join(browser, 'main.js'), 'CI=' + process.env.CI + ' in ' + process.cwd());
}
if (mode === 'rebuild') {
  let state = 'built';
  fs.watch(process.cwd(), () => {
    if (state === 'built' && fs.existsSync('CHANGE')) {
      state = 'rebuilding';
      console.log('\\u276f Changes detected. Rebuilding...');
      fs.writeFileSync(path.join(browser, 'index.html'), '<script src="next.js"></script>');
    } else if (state === 'rebuilding' && fs.existsSync('GO')) {
      state = 'rebuilt';
      fs.writeFileSync(path.join(browser, 'next.js'), 'next');
      console.log('\\u2714 Changes detected. Rebuilding...');
      console.log('Application bundle generation complete. [0.1 seconds]');
    }
  });
}
`;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A work folder with the stand-in, in `mode`, and an output folder outside it. */
function folders(mode: string): { work: string; output: string } {
  const work = tree({ MODE: mode, 'node_modules/@angular/cli/bin/ng.js': NG });
  const parent = realpathSync.native(mkdtempSync(join(tmpdir(), 'served-')));
  cleanups.push(work.remove, () => {
    rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  });
  return { work: work.root, output: join(parent, 'output') };
}

/** Whether the process `pid` still runs. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Starts the app, and closes it after the test. */
async function served(options: Parameters<typeof serveApp>[0]): Promise<ServedApp> {
  const app = await serveApp(options);
  cleanups.push(() => app.close());
  return app;
}

/** A promise and the function that resolves it. */
function signal(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

describe('serveApp', () => {
  it('serves the first build on 127.0.0.1, built in the work folder with CI=1, until closed', async () => {
    const { work, output } = folders('fast');
    const app = await served({ work, output });
    expect(app.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await (await fetch(`${app.origin}/main.js`)).text()).toBe(`CI=1 in ${work}`);
    const pid = Number(readFileSync(join(output, 'pid'), 'utf8'));
    expect(running(pid)).toBe(true);
    await app.close();
    await app.close();
    expect(running(pid)).toBe(false);
    await expect(fetch(app.origin)).rejects.toThrow();
  });

  it('holds requests while a rebuild writes, and answers once every file it names is there', async () => {
    const { work, output } = folders('rebuild');
    const events: string[] = [];
    const started = signal();
    const ready = signal();
    const app = await served({
      work,
      output,
      onRebuild: (event) => {
        events.push(event);
        (event === 'started' ? started : ready).resolve();
      },
    });
    writeFileSync(join(work, 'CHANGE'), '');
    await started.promise;
    let nextWasThere: boolean | undefined;
    const page = fetch(`${app.origin}/`).then(async (response) => {
      nextWasThere = existsSync(join(output, 'browser', 'next.js'));
      return response.text();
    });
    // Time for an answer that does not wait, which would come before next.js exists.
    await new Promise((done) => setTimeout(done, 300));
    writeFileSync(join(work, 'GO'), '');
    expect(await page).toContain('next.js');
    expect(nextWasThere).toBe(true);
    await ready.promise;
    expect(events).toEqual(['started', 'ready']);
    expect(await (await fetch(`${app.origin}/next.js`)).text()).toBe('next');
  });

  it('answers a request held by a rebuild that does not end once it has waited its limit', async () => {
    const { work, output } = folders('rebuild');
    const started = signal();
    const app = await served({ work, output, rebuildWaitMs: 300, onRebuild: started.resolve });
    writeFileSync(join(work, 'CHANGE'), '');
    await started.promise;
    const asked = performance.now();
    expect(await (await fetch(`${app.origin}/`)).text()).toContain('next.js');
    expect(performance.now() - asked).toBeGreaterThanOrEqual(250);
  });

  it('fails with the build output when the build stops, fails, or takes too long', async () => {
    const failed = folders('fail');
    await expect(serveApp(failed)).rejects.toThrow(
      /the build of the app stopped before it finished:\n.*the build failed/s,
    );
    const broken = folders('broken');
    await expect(serveApp(broken)).rejects.toThrow(
      /the first build of the app failed:\n.*generation failed/s,
    );
    const hung = folders('hang');
    await expect(serveApp({ ...hung, timeoutMs: 500 })).rejects.toThrow(
      'the first build of the app took more than 500 ms',
    );
    for (const { output } of [broken, hung]) {
      expect(running(Number(readFileSync(join(output, 'pid'), 'utf8')))).toBe(false);
    }
  });

  it('refuses an output folder inside the work folder, or with an earlier build in it', async () => {
    const { work, output } = folders('fast');
    await expect(serveApp({ work, output: join(work, 'dist') })).rejects.toThrow(
      /the build's output .* is inside /,
    );
    mkdirSync(join(output, 'browser'), { recursive: true });
    writeFileSync(join(output, 'browser', 'index.html'), 'an earlier build');
    await expect(serveApp({ work, output })).rejects.toThrow(/the build's output .* is not empty/);
  });

  it('refuses a work folder with no Angular CLI, such as one that does not exist', async () => {
    const { work, output } = folders('fast');
    await expect(serveApp({ work: join(work, 'missing'), output })).rejects.toThrow(
      'has no Angular CLI among its installed packages',
    );
  });
});

describe('gatedServer', () => {
  it('holds each request until the wait ends, then passes it on as it came, and closes both', async () => {
    const folder = tree({ 'index.html': '<title>app</title>', 'main.js': 'main' });
    cleanups.push(folder.remove);
    const inner = await serveStatic(folder.root);
    const release = signal();
    const asked = signal();
    const front = await gatedServer(inner, () => {
      asked.resolve();
      return release.promise;
    });
    let answered = false;
    const answer = fetch(`${front.origin}/main.js`).then(async (response) => {
      answered = true;
      return { status: response.status, body: await response.text() };
    });
    await asked.promise;
    expect(answered).toBe(false);
    release.resolve();
    expect(await answer).toEqual({ status: 200, body: 'main' });
    expect((await fetch(`${front.origin}/main.js`, { method: 'POST' })).status).toBe(405);
    await front.close();
    await expect(fetch(inner.origin)).rejects.toThrow();
    await expect(fetch(front.origin)).rejects.toThrow();
  });

  it('answers 502 when the server behind it does not answer', async () => {
    const closedInner = { origin: 'http://127.0.0.1:1', close: () => Promise.resolve() };
    const front = await gatedServer(closedInner, () => Promise.resolve());
    try {
      expect((await fetch(`${front.origin}/`)).status).toBe(502);
    } finally {
      await front.close();
    }
  });
});

describe('ended', () => {
  it('destroys the pipes, and waits for the process only for its grace time', async () => {
    const pipes = [new PassThrough(), new PassThrough()];
    vi.useFakeTimers();
    try {
      let done = false;
      const waiting = ended(pipes, new Promise<void>(() => undefined), 5_000).then(
        () => (done = true),
      );
      expect(pipes.every((pipe) => pipe.destroyed)).toBe(true);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await waiting;
    } finally {
      vi.useRealTimers();
    }
    await ended([new PassThrough()], Promise.resolve(), 60 * 60_000);
  });
});

describe('killTree', () => {
  it('ends a process tree with taskkill on Windows, and by its process group elsewhere', () => {
    const spawnSync = vi.fn();
    const kill = vi.fn();
    killTree(42, 'win32', { kill, spawnSync });
    expect(spawnSync).toHaveBeenCalledWith('taskkill', ['/PID', '42', '/T', '/F'], {
      stdio: 'ignore',
    });
    killTree(42, 'linux', { kill, spawnSync });
    expect(kill).toHaveBeenCalledWith(-42, 'SIGKILL');
    expect(spawnSync).toHaveBeenCalledTimes(1);
  });

  it('takes a group that already ended as ended, and refuses an id that is not a process', () => {
    const gone = Object.assign(new Error('gone'), { code: 'ESRCH' });
    const denied = Object.assign(new Error('denied'), { code: 'EPERM' });
    const spawnSync = vi.fn();
    const throwing = (error: Error) =>
      vi.fn().mockImplementation(() => {
        throw error;
      });
    expect(() => {
      killTree(42, 'linux', { kill: throwing(gone), spawnSync });
    }).not.toThrow();
    expect(() => {
      killTree(42, 'linux', { kill: throwing(denied), spawnSync });
    }).toThrow('denied');
    for (const pid of [0, -1, 1.5]) {
      expect(() => {
        killTree(pid, 'linux', { kill: vi.fn(), spawnSync });
      }).toThrow(RangeError);
    }
  });
});
