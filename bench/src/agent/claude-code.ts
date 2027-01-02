// The adapter of Claude Code to the agent port (ADR 0014, section 3): one `claude -p` per run,
// with a configuration folder, a settings file and an MCP configuration of its own, a filtered
// environment, the prompt on standard input and a time cap that ends the whole process tree. Its
// events go to a file, which the transcript reader turns into the run's transcript.
//
// The launch, the timeout and the kill of the process tree are adapted from `bench/run.ts` of
// rea-lab, by the same author, under the MIT license:
// https://github.com/pablodiazjorge/rea-lab/blob/1b442c8c8502d7358ca6fa46deb66c19c41f3352/bench/run.ts
// Changes: the run's files and its arguments come from the port's request; the credential is
// one of two kinds; a credential that shows in the output is redacted; a process tree that holds
// the output open after the kill cannot hang the run; a failure to write the output ends the run
// with an error instead of a hang; outside Windows, what the agent left running is ended after
// every run; and the reading waits for the files to be written.

import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { finished } from 'node:stream/promises';
import { killTree } from '../process-tree.ts';
import { EFFORTS, MODEL_ID } from '../runs/record.ts';
import { childEnvironment, credentialValue } from './environment.ts';
import { runFiles, type RunFiles } from './files.ts';
import { type AgentPort, type AgentRunRequest, type AgentRunResult, type Limit } from './port.ts';
import { parseStreamJson, type SessionResult } from './transcript.ts';

/** What replaces a credential found in a run's output. */
export const REDACTED = '<redacted credential>';

/**
 * The cap that a run reached: its time, when the harness ended it, or its cost, which Claude Code
 * reports with a subtype of its result or a reason for the end of the session.
 */
export function reachedLimit(timedOut: boolean, result: SessionResult | null): Limit | null {
  if (timedOut) return 'time';
  if (result?.subtype === 'error_max_budget_usd' || result?.terminalReason === 'budget_exhausted') {
    return 'cost';
  }
  return null;
}

/** Checks a request before anything is written or started. */
function check(request: AgentRunRequest): void {
  if (!MODEL_ID.test(request.model)) {
    throw new Error(`The model must be a full id such as claude-sonnet-5-5, not ${request.model}`);
  }
  if (!(EFFORTS as readonly string[]).includes(request.effort)) {
    throw new Error(`Unknown effort ${request.effort}`);
  }
  if (!(request.maxBudgetUsd > 0)) throw new Error('The cost cap must be above 0 USD');
  if (!(request.timeoutMs > 0)) throw new Error('The time cap must be above 0 ms');
  if (request.tools.length === 0 || request.tools.some((tool) => !/^[A-Za-z]+$/.test(tool))) {
    throw new Error(`The tools must be names of built-in tools, not ${request.tools.join(',')}`);
  }
  if (!existsSync(request.runDir)) throw new Error(`The run's folder ${request.runDir} is missing`);
  credentialValue(request.credential);
}

/** The arguments of `claude` for one run (ADR 0014, section 3). */
export function claudeCodeArgs(request: AgentRunRequest, files: RunFiles): string[] {
  return [
    '--print',
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    // The run's settings file alone: no user, project or local settings of the machine.
    '--setting-sources',
    'user',
    '--settings',
    files.settings,
    '--strict-mcp-config',
    '--mcp-config',
    files.mcpConfig,
    '--model',
    request.model,
    '--effort',
    request.effort,
    '--tools',
    request.tools.join(','),
    // No `--permission-mode`: with `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` set, Claude Code runs in
    // `default` whatever it is asked, and in print mode that denies what no rule allows (ADR 0018).
    '--max-budget-usd',
    String(request.maxBudgetUsd),
  ];
}

/**
 * The command that starts `executable`: the native binary itself, or Node for a script, which
 * is how the tests start the fake agent.
 */
export function commandFor(
  executable: string,
  args: readonly string[],
  node: string = process.execPath,
): [string, string[]] {
  return /\.(?:m?js|ts)$/.test(executable)
    ? [node, [executable, ...args]]
    : [executable, [...args]];
}

/** Replaces `secret` in a file; whether it was there. */
function redact(file: string, secret: string): boolean {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(secret)) return false;
  writeFileSync(file, text.replaceAll(secret, REDACTED));
  return true;
}

/**
 * Calls `fire` after `ms`, and returns what cancels it. The tests replace it, so that they fire
 * a cap when the agent has reached the point they test, not after a time that a slow machine
 * misses.
 */
export type Timer = (fire: () => void, ms: number) => () => void;

/** The timer of the clock. */
export const clockTimer: Timer = (fire, ms) => {
  const handle = setTimeout(fire, ms);
  return () => {
    clearTimeout(handle);
  };
};

interface Launch {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly prompt: string;
  readonly timeoutMs: number;
  readonly files: RunFiles;
  readonly platform: NodeJS.Platform;
  readonly graceMs: number;
  readonly kill: (pid: number | undefined, platform: NodeJS.Platform) => void;
  readonly timer: Timer;
  readonly onStart: ((pid: number) => void) | undefined;
}

interface Outcome {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly startError: string | null;
  /** Why the events or the error output could not be written; null when both were. */
  readonly outputError: string | null;
}

/** Starts the agent, waits for it or for its time cap, and for its output files. */
function launch(run: Launch): Promise<Outcome> {
  const events = createWriteStream(run.files.events);
  const stderr = createWriteStream(run.files.stderr);
  return new Promise((resolve) => {
    const child = spawn(run.command, run.args, {
      cwd: run.cwd,
      env: run.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group outside Windows, so that the kill reaches its whole tree.
      detached: run.platform !== 'win32',
      windowsHide: true,
    });
    if (child.pid !== undefined) run.onStart?.(child.pid);
    let timedOut = false;
    let startError: string | null = null;
    let outputError: string | null = null;
    let cancelGrace = (): void => undefined;
    let settled = false;
    // A file that cannot be written fails the run, but the agent's output must still drain, or
    // the agent could block on a full pipe and never end.
    for (const [file, source] of [
      [events, child.stdout],
      [stderr, child.stderr],
    ] as const) {
      file.on('error', (error) => {
        outputError ??= `${file.path.toString()}: ${error.message}`;
        source.resume();
      });
    }
    const settle = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      cancelCap();
      cancelGrace();
      for (const file of [events, stderr]) if (!file.writableEnded) file.end();
      void Promise.allSettled([finished(events), finished(stderr)]).then(() => {
        resolve({ exitCode, timedOut, startError, outputError });
      });
    };
    const cancelCap = run.timer(() => {
      timedOut = true;
      run.kill(child.pid, run.platform);
      // A process that escaped the kill could keep the output open; the run ends anyway.
      cancelGrace = run.timer(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        settle(null);
      }, run.graceMs);
    }, run.timeoutMs);
    child.stdout.pipe(events, { end: false });
    child.stderr.pipe(stderr, { end: false });
    // The agent may stop before it reads the whole prompt.
    child.stdin.on('error', () => undefined);
    child.stdin.end(run.prompt);
    child.on('error', (error) => {
      startError = error.message;
      if (child.pid === undefined) settle(null);
    });
    child.on('close', (code) => {
      // Outside Windows the process group outlives its leader: whatever the agent left running,
      // such as a server, ends with the run, after a normal end too.
      if (run.platform !== 'win32') run.kill(child.pid, run.platform);
      settle(timedOut ? null : code);
    });
  });
}

/** How to start Claude Code. */
export interface ClaudeCodeOptions {
  /** The binary of the pinned Claude Code (`resolveClaudeCode`), or the fake agent in tests. */
  readonly executable: string;
  /** The harness's environment, which the run's is made from; this process's by default. */
  readonly parentEnv?: NodeJS.ProcessEnv;
  /** In WSL2, Windows's drives, whose folders the agent's search path loses (ADR 0018). */
  readonly windowsDrives?: readonly string[];
  readonly platform?: NodeJS.Platform;
  /** How long to wait for the output to close after a kill at the time cap. */
  readonly graceMs?: number;
  /** Ends the agent's process tree; `killTree` but in tests. */
  readonly kill?: (pid: number | undefined, platform: NodeJS.Platform) => void;
  /** Fires the time cap and the grace; the clock's but in tests. */
  readonly timer?: Timer;
}

/** Runs one request with Claude Code. */
export async function runClaudeCode(
  options: ClaudeCodeOptions,
  request: AgentRunRequest,
): Promise<AgentRunResult> {
  check(request);
  const files = runFiles(request.runDir);
  // A fresh, empty configuration folder: it fails if the run's folder was used before.
  mkdirSync(files.configDir);
  mkdirSync(files.npmCache);
  writeFileSync(files.npmUserConfig, '');
  writeFileSync(files.settings, `${JSON.stringify(request.settings, null, 2)}\n`);
  writeFileSync(files.mcpConfig, `${JSON.stringify(request.mcpConfig, null, 2)}\n`);
  const [command, args] = commandFor(options.executable, claudeCodeArgs(request, files));
  const started = Date.now();
  const outcome = await launch({
    command,
    args,
    cwd: request.workDir,
    env: childEnvironment(
      options.parentEnv ?? process.env,
      files,
      request.credential,
      options.windowsDrives ?? [],
    ),
    prompt: request.prompt,
    timeoutMs: request.timeoutMs,
    files,
    platform: options.platform ?? process.platform,
    graceMs: options.graceMs ?? 5_000,
    kill: options.kill ?? killTree,
    timer: options.timer ?? clockTimer,
    onStart: request.onStart,
  });
  if (outcome.outputError !== null) {
    throw new Error(`The run's output could not be written: ${outcome.outputError}`);
  }
  const wallMs = Date.now() - started;
  const secret = credentialValue(request.credential);
  // Both files, always: a credential in either is a leak.
  const leaks = [redact(files.events, secret), redact(files.stderr, secret)];
  const transcript = parseStreamJson(readFileSync(files.events, 'utf8').split('\n'));
  return {
    exitCode: outcome.exitCode,
    limit: reachedLimit(outcome.timedOut, transcript.result),
    wallMs,
    startError: outcome.startError,
    files,
    transcript,
    credentialLeaked: leaks.includes(true),
  };
}

/** The agent port, served by Claude Code. */
export function claudeCodeAgent(options: ClaudeCodeOptions): AgentPort {
  return { run: (request) => runClaudeCode(options, request) };
}
