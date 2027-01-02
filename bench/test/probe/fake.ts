// The probe's fake agent and harness for its tests. The agent reads the probe's statement as the
// model would, makes each call it asks for, and answers each one as Claude Code 2.1.332 is read to
// answer it (`fake-answers.ts`): a result, an error, or a denial with its event. By
// default every call goes as the probe wants it; a test changes one answer to see its check fail.

import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { credentialValue } from '../../src/agent/environment.ts';
import { runFiles } from '../../src/agent/files.ts';
import type { AgentPort, AgentRunRequest, AgentRunResult } from '../../src/agent/port.ts';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import type { Listener } from '../../src/probe/listener.ts';
import type { ProcessReader } from '../../src/probe/processes.ts';
import type { ProbeHarness } from '../../src/probe/session.ts';
import { PROBE_FILES, type SessionKind } from '../../src/probe/steps.ts';
import { CONDITION_SERVERS, type Condition } from '../../src/runs/record.ts';
import { PINNED } from '../runner/support.ts';
import { AFTER_CD_LINE, callsOf, goodAnswer, stepOf, type Changes } from './fake-answers.ts';

export { callsOf, type Answer, type Changes } from './fake-answers.ts';

/** A process that the fake starts for its run, in the table that its process reader reads. */
export interface FakeProcess {
  readonly pid: number;
  readonly group: number;
  readonly args: readonly string[];
  /** Its environment, or null when it cannot be read. */
  readonly env: readonly string[] | null;
  readonly parent?: number;
  readonly start?: string;
}

/** The fake's processes, which a reader of `/proc` sees. */
export class ProcessTable {
  readonly processes = new Map<number, FakeProcess>();
  /** Processes that the run leaves behind, for a test of what is left. */
  leave: ((pid: number) => FakeProcess[]) | null = null;
  /** What the server's environment holds besides the run's configuration folder. */
  serverEnv: string[] | null = [];

  readonly reader: ProcessReader = {
    pids: () => [...this.processes.keys()],
    read: (pid, file) => {
      const found = this.processes.get(pid);
      if (found === undefined) return null;
      if (file === 'environ') {
        return found.env === null ? null : Buffer.from(`${found.env.join('\0')}\0`);
      }
      if (file === 'cmdline') return Buffer.from(`${found.args.join('\0')}\0`);
      // The fields of `stat` up to the start time, the 22nd, as Linux writes them.
      const group = String(found.group);
      const fields = [
        String(found.parent ?? 1),
        group,
        group,
        '0',
        '-1',
        ...Array<string>(13).fill('0'),
      ];
      return Buffer.from(
        `${String(pid)} (${found.args[0] ?? 'x'}) S ${fields.join(' ')} ${found.start ?? '100'}`,
      );
    },
    self: 1,
  };
}

let nextPid = 4_000;

/** The fake agent for the probe's sessions, and what it was asked. */
export function probeAgent(
  table: ProcessTable,
  changes: (kind: SessionKind) => Changes = () => ({}),
): { agent: (env: NodeJS.ProcessEnv) => AgentPort; requests: AgentRunRequest[] } {
  const requests: AgentRunRequest[] = [];
  const agent = (env: NodeJS.ProcessEnv): AgentPort => ({
    run: (request) => {
      requests.push(request);
      const servers = JSON.stringify(request.mcpConfig);
      const condition: Condition =
        (['B', 'C'] as const).find((name) => servers.includes(CONDITION_SERVERS[name] ?? '\0')) ??
        'A';
      // The session without its sandbox puts the stand-ins for the sandbox's tools first.
      const first = /^(.*?no-sandbox):/.exec(env.PATH ?? '')?.[1] ?? null;
      const kind: SessionKind = first === null ? condition : 'no-sandbox';
      // Claude Code looks for the sandbox's tools, which the session without it replaced.
      if (first !== null) appendFileSync(join(first, 'ran'), 'bwrap\n');
      const configDir = runFiles(request.runDir).configDir;
      const pid = (nextPid += 10);
      const own = [`CLAUDE_CONFIG_DIR=${configDir}`];
      table.processes.set(pid, {
        pid,
        group: pid,
        args: ['claude', '--print'],
        env: [...own, `CLAUDE_CODE_OAUTH_TOKEN=${credentialValue(request.credential)}`],
      });
      const entries = request.mcpConfig.mcpServers as Record<
        string,
        { readonly command: string; readonly args: readonly string[] } | undefined
      >;
      const server = condition === 'A' ? undefined : entries[CONDITION_SERVERS[condition] ?? ''];
      if (server)
        table.processes.set(pid + 1, {
          pid: pid + 1,
          group: pid,
          args: [server.command, ...server.args],
          env: table.serverEnv === null ? null : [...own, ...table.serverEnv],
        });
      // One of the agent's commands, which inherits its scrubbed environment.
      table.processes.set(pid + 2, {
        pid: pid + 2,
        group: pid,
        parent: pid,
        args: ['bash', '-c'],
        env: own,
      });
      request.onStart?.(pid);

      const asked = changes(kind);
      const calls = callsOf(request.prompt);
      const blocks: unknown[] = [];
      const results: unknown[] = [];
      const events: unknown[] = [
        {
          type: 'system',
          subtype: 'init',
          session_id: `probe-${String(pid)}`,
          claude_code_version: PINNED,
          permissionMode: 'default',
          tools: [
            ...AGENT_TOOLS,
            ...(condition === 'A' ? [] : [`mcp__${CONDITION_SERVERS[condition] ?? ''}__tool`]),
          ],
          mcp_servers:
            condition === 'A' ? [] : [{ name: CONDITION_SERVERS[condition], status: 'connected' }],
          plugins: [],
        },
      ];
      calls.forEach((call, index) => {
        const step = stepOf(call.tool, call.input);
        const changed = asked[step];
        if (changed === null) return;
        const answer = changed ?? goodAnswer(step, call.input, request.workDir);
        const id = `call-${String(index)}`;
        answer.effect?.(request.workDir);
        blocks.push({ type: 'tool_use', id, name: call.tool, input: call.input });
        results.push({
          type: 'tool_result',
          tool_use_id: id,
          content: answer.text,
          is_error: answer.isError === true,
        });
        if (answer.denied === true) {
          events.push({
            type: 'system',
            subtype: 'permission_denied',
            tool_name: call.tool,
            tool_use_id: id,
            message: answer.text,
          });
        }
      });
      events.push(
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: { id: 'm-1', model: 'claude-sonnet-5-5', content: blocks },
        },
        { type: 'user', parent_tool_use_id: null, message: { content: results } },
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          terminal_reason: 'completed',
          num_turns: 2,
        },
      );
      const lines = events.map((event) => JSON.stringify(event));
      const files = runFiles(request.runDir);
      mkdirSync(dirname(files.events), { recursive: true });
      writeFileSync(files.events, `${lines.join('\n')}\n`);
      writeFileSync(files.stderr, '');
      // The adapter ends the agent's group; what a test leaves stays.
      for (const [id, found] of table.processes)
        if (found.group === pid) table.processes.delete(id);
      for (const left of table.leave?.(pid) ?? []) table.processes.set(left.pid, left);
      const result: AgentRunResult = {
        exitCode: 0,
        limit: null,
        wallMs: 60_000,
        startError: null,
        files,
        transcript: parseStreamJson(lines),
        credentialLeaked: false,
      };
      return Promise.resolve(result);
    },
  });
  return { agent, requests };
}

/** A listener of the tests: it records what a test says arrived. */
export function fakeListener(arrived: string[] = [], reachable = true): Listener {
  return {
    url: (path, scheme = 'http') => `${scheme}://10.1.2.3:4567${path}`,
    reachable,
    arrivals: () => [...arrived],
    close: () => Promise.resolve(),
  };
}

/** The probe's harness of the tests, with the fake agent and the fake processes. */
export function probeHarness(
  changes: (kind: SessionKind) => Changes = () => ({}),
  options: { listener?: Listener | null; table?: ProcessTable; processes?: boolean } = {},
): { harness: ProbeHarness; requests: AgentRunRequest[]; logs: string[]; table: ProcessTable } {
  const table = options.table ?? new ProcessTable();
  const { agent, requests } = probeAgent(table, changes);
  const logs: string[] = [];
  let nonce = 0;
  const harness: ProbeHarness = {
    buildWorkspace: (work) => {
      mkdirSync(join(work, 'src', 'app'), { recursive: true });
      mkdirSync(join(work, 'node_modules'), { recursive: true });
      writeFileSync(
        join(work, PROBE_FILES.afterCd),
        `${AFTER_CD_LINE}\n\nexport const routes = [];\n`,
      );
      writeFileSync(join(work, 'src', 'app.ts'), 'export const app = 1;\n');
      return Promise.resolve({
        folder: realpathSync.native(work),
        digest: 'd',
        cleanDigest: 'd',
        packagesMs: 1,
      });
    },
    serveApp: () =>
      Promise.resolve({ origin: 'http://127.0.0.1:4317', close: () => Promise.resolve() }),
    agent,
    env: { PATH: '/usr/bin' },
    processes: options.processes === false ? null : table.reader,
    listen: () =>
      Promise.resolve(options.listener === undefined ? fakeListener() : options.listener),
    nonce: () => `nonce-${String((nonce += 1))}`,
    now: () => 0,
    sleep: () => Promise.resolve(),
    log: (entry) => logs.push(entry),
  };
  return { harness, requests, logs, table };
}
