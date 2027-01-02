// A stand-in for `claude -p --output-format stream-json`, used only by the adapter's tests: it
// calls no model and needs no network. Its test writes what it should do to `fake-agent.json`
// in its work folder, since the adapter's environment lets no variable of the test through. It
// records what the adapter gave it (its arguments, its folder, its prompt, the names of its
// environment and the values of the variables that the adapter sets) to the file that `record`
// names, then plays the `scenario`:
// - `fix` (the default): tool calls, one of them to the first MCP server, a denied call, a report
//   of the subscription's use, a subagent's message, a line that is not JSON and a successful end;
// - `api-error`: a session that fails before its first tool call;
// - `server-failed`: the MCP servers do not connect, and an entry was skipped;
// - `usage-limit`: the subscription's limit is spent during the run;
// - `hang`: it starts a child process, writes its pid to `childPid`, and its own to `agentPid`
//   if set, and never ends;
// - `orphan`: it starts a child process that outlives it, writes its pid to `childPid`, and ends;
// - `no-stdin`: it ends before it reads its prompt;
// - `leak-events` and `leak-stderr`: it prints the credential that it was given, in its events
//   or in its error output only.
//
// Adapted from `bench/tests/fake-claude.mjs` of rea-lab, by the same author, under the MIT
// license:
// https://github.com/pablodiazjorge/rea-lab/blob/13a760555d14a322bdcdb9a6697899dfa351e011/bench/tests/fake-claude.mjs
// Changes: written in TypeScript; it takes its scenario from a file, records to a file instead of
// a diagnostic event, and plays the scenarios that the adapter and ADR 0015's kinds of
// infrastructure failure need.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

interface FakeConfig {
  scenario?: string;
  record?: string;
  childPid?: string;
  agentPid?: string;
}

const config: FakeConfig = existsSync('fake-agent.json')
  ? (JSON.parse(readFileSync('fake-agent.json', 'utf8')) as FakeConfig)
  : {};
const scenario = config.scenario ?? 'fix';
// Before anything reads the standard input, as an agent that fails at once would.
if (scenario === 'no-stdin') process.exit(0);

const args = process.argv.slice(2);
const value = (flag: string): string => {
  const index = args.indexOf(flag);
  return index >= 0 ? (args[index + 1] ?? '') : '';
};
const emit = (event: unknown): void => {
  process.stdout.write(`${JSON.stringify(event)}\n`);
};

const prompt = readFileSync(0, 'utf8');
const mcp = JSON.parse(readFileSync(value('--mcp-config'), 'utf8')) as {
  mcpServers: Record<string, unknown>;
};
const servers = Object.keys(mcp.mcpServers);
if (config.record !== undefined) {
  // The names of the whole environment, and the values only of what the adapter sets: the rest
  // of the machine's environment has no place in a file.
  const own = /^(?:CLAUDE|ANTHROPIC_|DISABLE_|ENABLE_|npm_config_)/;
  writeFileSync(
    config.record,
    JSON.stringify({
      args,
      cwd: process.cwd(),
      prompt,
      envNames: Object.keys(process.env),
      env: Object.fromEntries(Object.entries(process.env).filter(([name]) => own.test(name))),
      configDirFiles: readdirSync(process.env.CLAUDE_CONFIG_DIR ?? ''),
      // The folders of a test's drive in the search path, and none of the machine's.
      driveFolders: (process.env.PATH ?? '')
        .split(/[:;]/)
        .filter((folder) => folder.startsWith('/fake-drive')),
      settings: JSON.parse(readFileSync(value('--settings'), 'utf8')) as unknown,
    }),
  );
}

const model = value('--model');
const usage = {
  input_tokens: 12,
  output_tokens: 340,
  cache_creation_input_tokens: 2_000,
  cache_read_input_tokens: 30_000,
};
const secret = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? process.env.ANTHROPIC_API_KEY ?? '';

const init = (status = 'connected', skipped: unknown[] = []): void => {
  emit({
    type: 'system',
    subtype: 'init',
    session_id: 'fake-session',
    cwd: process.cwd(),
    model,
    claude_code_version: '2.1.332',
    apiKeySource: 'none',
    // With CLAUDE_CODE_SUBPROCESS_ENV_SCRUB set, Claude Code runs in `default` (ADR 0018).
    permissionMode: 'default',
    tools: [...value('--tools').split(','), ...servers.map((name) => `mcp__${name}__audit_route`)],
    mcp_servers: servers.map((name) => ({ name, status })),
    ...(skipped.length > 0 ? { mcp_server_errors: skipped } : {}),
    plugins: [],
    skills: [],
  });
};

const bashCall = (id: string, message: string): void => {
  emit({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: message,
      model,
      content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm test' } }],
    },
  });
  emit({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'Tests passed' }] },
  });
};

/** A child process that runs until something ends it, with its pid in `childPid`. */
const startChild = () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
  });
  writeFileSync(config.childPid ?? '', String(child.pid));
  return child;
};

// The exit code is set, not forced with `process.exit`, so that Node writes all of the output
// to the pipe before it ends.
const end = (fields: Record<string, unknown>, code: number): void => {
  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 3,
    duration_ms: 4_200,
    duration_api_ms: 3_100,
    total_cost_usd: 0.12,
    usage,
    modelUsage: {
      [model]: {
        inputTokens: 12,
        outputTokens: 340,
        cacheReadInputTokens: 30_000,
        cacheCreationInputTokens: 2_000,
        costUSD: 0.12,
      },
    },
    permission_denials: [],
    terminal_reason: 'completed',
    result: 'Done.',
    ...fields,
  });
  process.exitCode = code;
};

switch (scenario) {
  case 'api-error':
    init();
    emit({
      type: 'system',
      subtype: 'api_retry',
      attempt: 1,
      max_retries: 10,
      retry_delay_ms: 500,
      error_status: 529,
      error: 'overloaded',
    });
    emit({
      type: 'assistant',
      message: {
        id: 'synthetic',
        model: '<synthetic>',
        content: [{ type: 'text', text: 'API Error' }],
      },
    });
    end({ is_error: true, terminal_reason: 'api_error', num_turns: 0, total_cost_usd: 0 }, 1);
    break;
  case 'server-failed':
    init('failed', [{ name: 'broken', type: 'invalid_config', message: 'no command' }]);
    end({}, 0);
    break;
  case 'usage-limit':
    init();
    bashCall('t1', 'm1');
    emit({
      type: 'system',
      subtype: 'api_retry',
      attempt: 3,
      max_retries: 3,
      error_status: 429,
      error: 'rate_limit',
    });
    emit({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'rejected',
        rateLimitType: 'seven_day',
        utilization: 1,
        resetsAt: 1_800_000_000,
        unifiedWindows: { seven_day: { utilization: 1, resetsAt: 1_800_000_000 } },
      },
    });
    end(
      {
        subtype: 'error_during_execution',
        is_error: true,
        terminal_reason: 'api_error',
        errors: ['The usage limit is reached'],
      },
      1,
    );
    break;
  case 'hang':
    init();
    startChild();
    if (config.agentPid !== undefined) writeFileSync(config.agentPid, String(process.pid));
    setInterval(() => undefined, 1_000);
    break;
  case 'orphan':
    init();
    // Unreferenced, so that the fake ends while its child goes on.
    startChild().unref();
    end({}, 0);
    break;
  case 'leak-events':
    init();
    emit({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm1', model, content: [{ type: 'text', text: `The token is ${secret}` }] },
    });
    end({}, 0);
    break;
  case 'leak-stderr':
    init();
    process.stderr.write(`token: ${secret}\n`);
    end({}, 0);
    break;
  default: {
    init();
    bashCall('t1', 'm1');
    if (servers.length > 0) {
      const server = servers[0] ?? '';
      emit({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'm2',
          model,
          content: [
            {
              type: 'tool_use',
              id: 't2',
              name: `mcp__${server}__audit_route`,
              input: { url: 'http://127.0.0.1:4300/catalog' },
            },
          ],
        },
      });
      emit({
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: '{}' }] },
          ],
        },
      });
    }
    emit({
      type: 'system',
      subtype: 'permission_denied',
      tool_name: 'Bash',
      tool_use_id: 't8',
      decision_reason_type: 'mode',
      message: 'Permission to use Bash has been denied.',
    });
    emit({
      type: 'assistant',
      parent_tool_use_id: 't9',
      message: { id: 'sub', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'sub' }] },
    });
    emit({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        rateLimitType: 'five_hour',
        utilization: 0.12,
        resetsAt: 1_800_000_000,
        unifiedWindows: {
          five_hour: { utilization: 0.12, resetsAt: 1_800_000_000 },
          seven_day: { utilization: 0.4, resetsAt: 1_800_500_000 },
        },
      },
    });
    process.stdout.write('this line is not JSON\n');
    emit({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm3', model, content: [{ type: 'text', text: 'Fixed the focus outline.' }] },
    });
    end(
      {
        permission_denials: [
          { tool_name: 'Bash', tool_use_id: 't8', tool_input: { command: 'curl' } },
        ],
      },
      0,
    );
  }
}
