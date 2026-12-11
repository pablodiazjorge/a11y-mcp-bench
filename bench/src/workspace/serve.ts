// The app that the agent and its MCP server audit during a run: the work folder's app, built for
// production in watch mode, which rebuilds it when a file changes, and served on a free port of
// 127.0.0.1 by the static server that the hidden suite uses, so that what the agent audits is
// what the grader audits. The build writes outside the work folder and runs with `CI=1`, which
// turns off the Angular CLI's cache, so that the harness leaves nothing in the agent's folder.
//
// The build runs outside the agent's sandbox and reads the agent's files. A rebuild reads only the
// sources: it does not read `angular.json`, `postcss.config.json` or `.postcssrc.json` again, which
// the build reads once, when it starts (observed on 2026-12-09 with Angular CLI 22.3, with each of
// them broken before a rebuild). And the build runs none of the app's code, since the app has no
// server rendering or prerendering, which only `angular.json` could turn on. So the agent cannot
// make the build run code of its own.
//
// While a rebuild rewrites the output, requests wait, up to a limit, so that no page names a part
// of the app that is not written yet. A server in front of the static server holds them, so that
// the static server stays as the hidden suite has it: the suite's digest covers its file.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createServer, request as forward } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { serveStatic, type StaticServer } from '../../../scripts/static-server.ts';
import { gate, POLL_MS, waitForOutput } from './build-output.ts';
import { isInside, realPathOf } from './folders.ts';

/** The served app: its address, such as `http://127.0.0.1:52345`, and a way to stop it all. */
export interface ServedApp {
  readonly origin: string;
  /** Stops the server and the build, with every process that the build started. */
  close(): Promise<void>;
}

/** What `serveApp` needs. */
export interface ServeOptions {
  /** The work folder, whose app is built with its own installed Angular CLI. */
  readonly work: string;
  /** The build's output folder, outside the work folder, missing or empty. */
  readonly output: string;
  /** How long the first build may take, in milliseconds. */
  readonly timeoutMs?: number;
  /** How long a request waits for a rebuild, in milliseconds, before it gets what is there. */
  readonly rebuildWaitMs?: number;
  /**
   * Told when a rebuild starts and when its output is ready, such as to measure how long a change
   * takes to show.
   */
  readonly onRebuild?: (event: 'started' | 'ready') => void;
}

/** How long the first build may take, by default: the app builds in a few seconds. */
const FIRST_BUILD_MS = 5 * 60_000;

/** How long a request waits for a rebuild, by default. */
const REBUILD_WAIT_MS = 60_000;

/** How long `close` waits for the build to end, in milliseconds, once it has ended its tree. */
const GRACE_MS = 5_000;

/**
 * The lines of the Angular CLI (22.3, with `CI=1`) that start and end a build. A rebuild logs its
 * start twice, as it begins and as it ends, and then its end.
 */
const REBUILD = 'Changes detected. Rebuilding';
const BUILT = /Application bundle generation (complete|failed)\./;

/**
 * Ends the process `pid` and every process that it started: on Windows with `taskkill`, elsewhere
 * by its process group, which `serveApp` gives it. A process that already ended is no error.
 */
export function killTree(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  tools: { kill: typeof process.kill; spawnSync: typeof spawnSync } = {
    kill: process.kill.bind(process),
    spawnSync,
  },
): void {
  // A group of 0 or less would be this process's own, or every process it may signal.
  if (!Number.isInteger(pid) || pid <= 0) throw new RangeError(`no process ${String(pid)}`);
  if (platform === 'win32') {
    tools.spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    tools.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/**
 * Waits for a process that was ended to report it, `exited`, for at most `graceMs` milliseconds,
 * after it destroys the process's `pipes`: a process that it started and that outlived it, such as
 * a worker that holds a copy of the pipes, would otherwise keep the wait open.
 */
export async function ended(
  pipes: readonly { destroy(): unknown }[],
  exited: Promise<void>,
  graceMs: number,
): Promise<void> {
  for (const pipe of pipes) pipe.destroy();
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    exited,
    new Promise<void>((done) => {
      timer = setTimeout(done, graceMs);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * A server on a free port of 127.0.0.1 in front of `inner`, which holds each request until `wait`
 * resolves and then passes it to `inner` as it came. Closing it closes `inner` too.
 */
export async function gatedServer(
  inner: StaticServer,
  wait: () => Promise<void>,
): Promise<StaticServer> {
  const server = createServer((request, response) => {
    void wait().then(() => {
      const passed = forward(
        `${inner.origin}${request.url ?? '/'}`,
        { method: request.method, headers: request.headers },
        (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(response);
        },
      );
      passed.on('error', () => {
        response.writeHead(502).end();
      });
      request.pipe(passed);
    });
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      done();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: async () => {
      await new Promise<void>((done) => {
        server.close(() => {
          done();
        });
        server.closeAllConnections();
      });
      await inner.close();
    },
  };
}

/**
 * Builds the app of the work folder `work` in watch mode into `output` and serves it, once its
 * first build has finished, on a free port of 127.0.0.1. It fails, leaving no process behind, when
 * the build fails, stops or takes too long, or when the app does not answer.
 */
export async function serveApp(options: ServeOptions): Promise<ServedApp> {
  const work = realPathOf(options.work);
  const output = realPathOf(options.output);
  if (isInside(work, output)) throw new Error(`the build's output ${output} is inside ${work}`);
  // An earlier build there would pass for this one, finished, before the Angular CLI empties it.
  if (existsSync(output) && readdirSync(output).length > 0) {
    throw new Error(`the build's output ${output} is not empty`);
  }
  const ng = join(work, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
  if (!existsSync(ng)) throw new Error(`${work} has no Angular CLI among its installed packages`);
  const browser = join(output, 'browser');
  const child = spawn(process.execPath, [ng, 'build', '--watch', `--output-path=${output}`], {
    cwd: work,
    env: { ...process.env, CI: '1', NG_CLI_ANALYTICS: 'false' },
    // Its own process group, outside Windows, so that `killTree` reaches the build's workers.
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const served = gate();
  let log = '';
  let line = '';
  let builds = 0;
  let firstBuild: 'complete' | 'failed' | undefined;
  let rebuilding = false;
  const read = (text: string) => {
    if (text.includes(REBUILD)) {
      builds++;
      served.close();
      if (!rebuilding) options.onRebuild?.('started');
      rebuilding = true;
      return;
    }
    const built = BUILT.exec(text);
    if (built === null) return;
    if (firstBuild === undefined) {
      firstBuild = built[1] === 'complete' ? 'complete' : 'failed';
      return;
    }
    // A failed rebuild writes nothing, so the last output stays, and the wait ends at once.
    const build = builds;
    void waitForOutput(browser, { timeoutMs: options.rebuildWaitMs ?? REBUILD_WAIT_MS })
      .catch(() => undefined)
      .then(() => {
        if (build !== builds) return;
        rebuilding = false;
        served.open();
        options.onRebuild?.('ready');
      });
  };
  const keep = (chunk: Buffer) => {
    const text = chunk.toString();
    log = (log + text).slice(-4_000);
    const lines = (line + text).split(/\r?\n/);
    line = lines.pop() ?? '';
    for (const each of lines) read(each);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  // A process that cannot start says so with an event, which would end this process unheard.
  const exited = new Promise<void>((done) => {
    child.once('close', () => {
      done();
    });
    child.once('error', (error) => {
      log += `\n${String(error)}`;
      done();
    });
  });
  const stopped = () =>
    child.pid === undefined || child.exitCode !== null || child.signalCode !== null;

  let server: StaticServer | undefined;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    served.open();
    await server?.close();
    // A process that could not start has no id, and nothing to end.
    if (child.pid !== undefined) killTree(child.pid);
    await ended([child.stdout, child.stderr], exited, GRACE_MS);
  };
  try {
    const timeoutMs = options.timeoutMs ?? FIRST_BUILD_MS;
    const deadline = Date.now() + timeoutMs;
    while (firstBuild === undefined) {
      if (stopped()) throw new Error(`the build of the app stopped before it finished:\n${log}`);
      if (Date.now() > deadline) {
        throw new Error(`the first build of the app took more than ${String(timeoutMs)} ms`);
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    if (firstBuild === 'failed') throw new Error(`the first build of the app failed:\n${log}`);
    await waitForOutput(browser, { timeoutMs: Math.max(deadline - Date.now(), 0), stopped });
    server = await gatedServer(await serveStatic(browser), () =>
      served.wait(options.rebuildWaitMs ?? REBUILD_WAIT_MS),
    );
    if (!rebuilding) served.open();
    const answer = await fetch(`${server.origin}/`);
    if (!answer.ok) throw new Error(`the served app answers ${String(answer.status)}`);
    return { origin: server.origin, close };
  } catch (error) {
    await close();
    throw error;
  }
}
