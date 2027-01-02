// Tests of the Claude Code adapter, end to end against the fake agent of `fake-claude.ts`, which
// Node runs in place of Claude Code: no model, no network and no subscription. The real Claude
// Code runs only in the probe before the pilot (ADR 0014, section 8). This file holds the request,
// the call and the runs that end normally; `claude-code-ends.test.ts`, the runs that end badly.

import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  claudeCodeAgent,
  claudeCodeArgs,
  commandFor,
  reachedLimit,
  runClaudeCode,
} from '../../src/agent/claude-code.ts';
import { RUN_VARIABLES } from '../../src/agent/environment.ts';
import { runFiles } from '../../src/agent/files.ts';
import type { AgentRunRequest, Effort } from '../../src/agent/port.ts';
import { callsByServer, denialsByTool, parseStreamJson } from '../../src/agent/transcript.ts';
import {
  cleanUp,
  fake,
  FAKE,
  KEY,
  play,
  PROMPT,
  recorded,
  request,
  testRoot,
  TOKEN,
  WINDOWS_ADDED,
} from './support.ts';

afterEach(cleanUp);

describe('claudeCodeArgs', () => {
  it('starts Claude Code in print mode with the run settings and MCP configuration alone', () => {
    const run = request();
    const files = runFiles(run.runDir);
    expect(claudeCodeArgs(run, files)).toEqual([
      '--print',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--setting-sources',
      'user',
      '--settings',
      join(run.runDir, 'settings.json'),
      '--strict-mcp-config',
      '--mcp-config',
      join(run.runDir, 'mcp.json'),
      '--model',
      'claude-sonnet-5-5',
      '--effort',
      'medium',
      '--tools',
      'Read,Edit,Write,Glob,Grep,Bash,ToolSearch',
      '--max-budget-usd',
      '5',
    ]);
  });
});

describe('commandFor', () => {
  it('starts a native binary itself, and a script with Node', () => {
    expect(commandFor('/opt/claude', ['-p'], '/bin/node')).toEqual(['/opt/claude', ['-p']]);
    expect(commandFor('fake.ts', ['-p'], '/bin/node')).toEqual(['/bin/node', ['fake.ts', '-p']]);
    expect(commandFor('fake.mjs', [], '/bin/node')).toEqual(['/bin/node', ['fake.mjs']]);
  });
});

describe('reachedLimit', () => {
  it('names the cap that a run reached: its time, or the cost that Claude Code stopped it at', () => {
    const result = (event: Record<string, unknown>) =>
      parseStreamJson([JSON.stringify({ type: 'result', ...event })]).result;
    expect(reachedLimit(true, null)).toBe('time');
    expect(reachedLimit(false, result({ subtype: 'error_max_budget_usd' }))).toBe('cost');
    expect(reachedLimit(false, result({ terminal_reason: 'budget_exhausted' }))).toBe('cost');
    expect(reachedLimit(false, result({ subtype: 'success', terminal_reason: 'completed' }))).toBe(
      null,
    );
    expect(reachedLimit(false, null)).toBeNull();
  });
});

describe('runClaudeCode', () => {
  it('refuses a request that it cannot run, before it starts anything', async () => {
    const options = { executable: FAKE };
    const cases: [Partial<AgentRunRequest>, RegExp][] = [
      [{ model: 'sonnet' }, /full id/],
      [{ model: 'claude-sonnet' }, /full id/],
      [{ effort: 'extreme' as Effort }, /Unknown effort/],
      [{ maxBudgetUsd: 0 }, /cost cap/],
      [{ timeoutMs: Number.NaN }, /time cap/],
      [{ tools: [] }, /built-in tools/],
      [{ tools: ['Bash(rm *)'] }, /built-in tools/],
      [{ runDir: join(tmpdir(), 'a11y-mcp-bench-no-such-run') }, /is missing/],
      [{ credential: { kind: 'subscription', token: '' } }, /non-empty/],
    ];
    for (const [overrides, error] of cases) {
      const run = request(overrides);
      await expect(runClaudeCode(options, run)).rejects.toThrow(error);
      expect(existsSync(runFiles(run.runDir).settings)).toBe(false);
      rmSync(testRoot(), { recursive: true, force: true });
    }
  });

  it('refuses a run folder that a run already used', async () => {
    const run = request();
    mkdirSync(runFiles(run.runDir).configDir);
    await expect(runClaudeCode({ executable: FAKE }, run)).rejects.toThrow(/EEXIST/);
  });

  it('runs the agent with its own files and environment, and reads its events', async () => {
    const run = request();
    const record = play(run, 'fix');
    const result = await claudeCodeAgent(fake()).run(run);
    const files = runFiles(run.runDir);

    expect(result).toMatchObject({
      exitCode: 0,
      limit: null,
      startError: null,
      credentialLeaked: false,
      files,
    });
    expect(result.wallMs).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(readFileSync(files.settings, 'utf8'))).toEqual(run.settings);
    expect(JSON.parse(readFileSync(files.mcpConfig, 'utf8'))).toEqual(run.mcpConfig);
    expect(readFileSync(files.npmUserConfig, 'utf8')).toBe('');

    const given = recorded(record);
    expect(given.args).toEqual(claudeCodeArgs(run, files));
    expect(realpathSync(given.cwd)).toBe(realpathSync(run.workDir));
    expect(given.prompt).toBe(PROMPT);
    expect(given.configDirFiles).toEqual([]);
    expect(given.settings).toEqual(run.settings);
    expect(given.env).toEqual({
      ...RUN_VARIABLES,
      CLAUDE_CONFIG_DIR: files.configDir,
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
      npm_config_cache: files.npmCache,
      npm_config_userconfig: files.npmUserConfig,
    });
    // Only the names that a shell, Node and the browser need pass from the harness, whatever
    // else its environment holds.
    const passed = given.envNames.filter((name) => !(name in given.env));
    expect(passed.map((name) => name.toUpperCase()).sort()).toEqual(
      expect.arrayContaining(['PATH']),
    );
    // On Windows, Node's process library adds a few variables of its own to every child.
    const added = process.platform === 'win32' ? WINDOWS_ADDED : [];
    for (const name of passed) {
      if (added.includes(name.toUpperCase())) continue;
      expect(name).toMatch(
        /^(?:PATH|HOME|LANG|LANGUAGE|LC_[A-Z]+|TERM|TMPDIR|TMP|TEMP|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA)$/i,
      );
    }

    const { transcript } = result;
    expect(transcript).toMatchObject({
      sessionId: 'fake-session',
      model: 'claude-sonnet-5-5',
      claudeCodeVersion: '2.1.332',
      permissionMode: 'default',
      mcpServers: [{ name: 'wcag-evidence-mcp', status: 'connected' }],
      servedModels: ['claude-sonnet-5-5'],
      finalText: 'Fixed the focus outline.',
      invalidLines: 1,
    });
    expect(transcript.toolCalls.map((call) => [call.name, call.result?.text])).toEqual([
      ['Bash', 'Tests passed'],
      ['mcp__wcag-evidence-mcp__audit_route', '{}'],
    ]);
    expect(callsByServer(transcript)).toEqual({ 'wcag-evidence-mcp': 1 });
    expect(denialsByTool(transcript)).toEqual({ Bash: 1 });
    expect(transcript.rateLimits[0]?.sevenDay).toEqual({
      utilization: 0.4,
      resetsAt: 1_800_500_000,
    });
    expect(transcript.result).toMatchObject({
      isError: false,
      terminalReason: 'completed',
      totalCostUsd: 0.12,
    });
    expect(transcript.result?.modelUsage['claude-sonnet-5-5']?.costUsd).toBe(0.12);
  });

  it("tells the runner the agent's process id as it starts, for a resume after a crash", async () => {
    const run = request();
    play(run, 'fix');
    const pids: number[] = [];
    await claudeCodeAgent(fake()).run({ ...run, onStart: (pid) => pids.push(pid) });
    expect(pids).toHaveLength(1);
    expect(pids[0]).toBeGreaterThan(0);
    expect(pids[0]).not.toBe(process.pid);
  });

  it("drops from the agent's search path, in WSL2, the folders of Windows's drives", async () => {
    const parentEnv = {
      ...fake().parentEnv,
      PATH: `${process.env.PATH ?? ''}:/fake-drive/Windows`,
    };
    const run = request();
    const record = play(run, 'fix');
    await runClaudeCode(fake({ parentEnv, windowsDrives: ['/fake-drive'] }), run);
    expect(recorded(record).driveFolders).toEqual([]);
    const other = request();
    const kept = play(other, 'fix');
    await runClaudeCode(fake({ parentEnv }), other);
    expect(recorded(kept).driveFolders).toEqual(['/fake-drive/Windows']);
  });

  it('gives an API key, and never the token, in the mode with an API key', async () => {
    const run = request({
      credential: { kind: 'api-key', key: KEY },
      mcpConfig: { mcpServers: {} },
    });
    const record = play(run, 'fix');
    const result = await runClaudeCode(fake(), run);
    const { env, envNames } = recorded(record);
    expect(env.ANTHROPIC_API_KEY).toBe(KEY);
    expect(envNames).not.toContain('CLAUDE_CODE_OAUTH_TOKEN');
    expect(callsByServer(result.transcript)).toEqual({});
  });

  it('reads a session that fails before its first tool call', async () => {
    const run = request();
    play(run, 'api-error');
    const result = await runClaudeCode(fake(), run);
    expect(result.exitCode).toBe(1);
    expect(result.transcript.toolCalls).toEqual([]);
    expect(result.transcript.syntheticMessages).toBe(1);
    expect(result.transcript.apiRetries).toEqual([
      { attempt: 1, maxRetries: 10, errorStatus: 529, error: 'overloaded' },
    ]);
    expect(result.transcript.result).toMatchObject({ isError: true, terminalReason: 'api_error' });
  });

  it('reads a server that did not connect, and an entry that Claude Code skipped', async () => {
    const run = request();
    play(run, 'server-failed');
    const result = await runClaudeCode(fake(), run);
    expect(result.transcript.mcpServers).toEqual([{ name: 'wcag-evidence-mcp', status: 'failed' }]);
    expect(result.transcript.mcpServerErrors).toEqual([
      { name: 'broken', type: 'invalid_config', message: 'no command' },
    ]);
  });

  it("reads a run that the subscription's usage limit cut", async () => {
    const run = request();
    play(run, 'usage-limit');
    const result = await runClaudeCode(fake(), run);
    expect(result.transcript.apiRetries.map((retry) => retry.error)).toEqual(['rate_limit']);
    expect(result.transcript.rateLimits[0]).toMatchObject({ status: 'rejected', utilization: 1 });
    expect(result.transcript.result).toMatchObject({
      subtype: 'error_during_execution',
      isError: true,
      errors: ['The usage limit is reached'],
    });
  });
});
