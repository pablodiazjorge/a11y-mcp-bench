// What the tests of the Claude Code adapter share: a fresh run folder per test, the fake agent of
// `fake-claude.ts` with the scenario that a test asks for, and what the fake recorded.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClaudeCodeOptions, Timer } from '../../src/agent/claude-code.ts';
import { runFiles } from '../../src/agent/files.ts';
import type { AgentRunRequest } from '../../src/agent/port.ts';
import { AGENT_TOOLS, runSettings } from '../../src/agent/settings.ts';

export const FAKE = fileURLToPath(new URL('./fake-claude.ts', import.meta.url));
// Joined at run time, so that the repository's checks do not read these test values as secrets.
export const TOKEN = ['test', 'subscription', 'token'].join('-');
export const KEY = ['test', 'api', 'key'].join('-');
export const PROMPT =
  'On /catalog, users of assistive technologies report an accessibility problem.';
/** The variables that libuv copies into every child on Windows when the environment lacks them. */
export const WINDOWS_ADDED = [
  'HOMEDRIVE',
  'HOMEPATH',
  'LOGONSERVER',
  'SYSTEMDRIVE',
  'USERDOMAIN',
  'USERNAME',
];

const state = { root: '' };

/** The temporary folder of the current test's run. */
export const testRoot = (): string => state.root;

/** Removes the current test's folder; each test file calls it after each test. */
export function cleanUp(): void {
  if (state.root !== '') rmSync(state.root, { recursive: true, force: true, maxRetries: 3 });
  state.root = '';
}

/** A request for a fresh run folder and work folder, with what `overrides` changes. */
export function request(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  state.root = mkdtempSync(join(tmpdir(), 'a11y-mcp-bench-agent-'));
  const runDir = join(state.root, 'run');
  const workDir = join(runDir, 'work');
  mkdirSync(workDir, { recursive: true });
  return {
    runDir,
    workDir,
    prompt: PROMPT,
    mcpConfig: {
      mcpServers: { 'wcag-evidence-mcp': { type: 'stdio', command: 'node', args: ['bin.js'] } },
    },
    settings: runSettings({ workDir, files: runFiles(runDir), sandbox: null }),
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    tools: AGENT_TOOLS,
    maxBudgetUsd: 5,
    timeoutMs: 30_000,
    credential: { kind: 'subscription', token: TOKEN },
    ...overrides,
  };
}

/** Tells the fake agent of `run` what to do: its scenario and where to record. */
export function play(
  run: AgentRunRequest,
  scenario: string,
  extra: Record<string, string> = {},
): string {
  const record = join(state.root, 'record.json');
  writeFileSync(
    join(run.workDir, 'fake-agent.json'),
    JSON.stringify({ scenario, record, ...extra }),
  );
  return record;
}

/** The fake agent, with a harness environment that holds what must not reach it. */
export function fake(extra: Partial<ClaudeCodeOptions> = {}): ClaudeCodeOptions {
  return {
    executable: FAKE,
    parentEnv: {
      ...process.env,
      CLAUDE_CODE_OAUTH_TOKEN: 'inherited',
      ANTHROPIC_API_KEY: 'inherited',
      CLAUDE_CODE_EFFORT_LEVEL: 'max',
      npm_config_cache: 'elsewhere',
      GITHUB_TOKEN: 'inherited',
      HTTPS_PROXY: 'http://user:password@proxy:3128',
      SSH_AUTH_SOCK: '/tmp/agent.sock',
      DATABASE_URL: 'postgres://user:password@db/app',
      KUBECONFIG: '/home/runner/.kube/config',
      PLAYWRIGHT_MCP_EXECUTABLE_PATH: '/usr/bin/chrome',
    },
    ...extra,
  };
}

/** What the fake agent recorded of what the adapter gave it. */
export interface Recorded {
  args: string[];
  cwd: string;
  prompt: string;
  envNames: string[];
  env: Record<string, string | undefined>;
  configDirFiles: string[];
  driveFolders: string[];
  settings: unknown;
}

export const recorded = (file: string): Recorded =>
  JSON.parse(readFileSync(file, 'utf8')) as Recorded;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * A timer that fires once `file` exists, when the fake agent has reached the point that a test
 * needs, whatever the time that took: the tests of the time cap do not depend on the clock.
 */
export function whenWritten(file: string): Timer {
  return (fire) => {
    const handle = setInterval(() => {
      if (!existsSync(file)) return;
      clearInterval(handle);
      fire();
    }, 20);
    return () => {
      clearInterval(handle);
    };
  };
}

/** Whether the process `pid` ends within a few seconds. */
export async function gone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50 && alive(pid); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !alive(pid);
}
