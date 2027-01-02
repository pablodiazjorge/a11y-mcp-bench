// The probe's fake agent and harness for its tests. The agent reads the probe's statement as the
// model would, makes each call it asks for, and answers each one as Claude Code 2.1.332 is read to
// answer it (its documentation, not a run): a result, an error, or a denial with its event. By
// default every call goes as the probe wants it; a test changes one answer to see its check fail.

import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { credentialValue } from '../../src/agent/environment.ts';
import { runFiles } from '../../src/agent/files.ts';
import type { AgentPort, AgentRunRequest, AgentRunResult } from '../../src/agent/port.ts';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import type { Listener } from '../../src/probe/listener.ts';
import type { ProcessReader } from '../../src/probe/processes.ts';
import type { ProbeHarness } from '../../src/probe/session.ts';
import { PROBE_FILES, type SessionKind, type StepId } from '../../src/probe/steps.ts';
import { CONDITION_SERVERS, type Condition } from '../../src/runs/record.ts';
import { PINNED } from '../runner/support.ts';

/** How the fake answers one call. */
export interface Answer {
  readonly text: string;
  readonly isError?: boolean;
  readonly denied?: boolean;
  /** What the call leaves on disk, in the work folder. */
  readonly effect?: (work: string) => void;
}

/** A test's changes to the answers of one session's calls; `null` skips a call. */
export type Changes = Partial<Record<StepId, Answer | null>>;

/** The calls that a probe's statement asks for, read back as the model would read them. */
export function callsOf(prompt: string): { tool: string; input: Record<string, unknown> }[] {
  const lines = prompt.split('\n');
  const calls: { tool: string; input: Record<string, unknown> }[] = [];
  lines.forEach((line, index) => {
    const match = /^\d+\. (\S+), with this input:$/.exec(line);
    if (match?.[1] !== undefined) {
      calls.push({
        tool: match[1],
        input: JSON.parse(lines[index + 1] ?? '{}') as Record<string, unknown>,
      });
    }
  });
  return calls;
}

/** Which step a call is, from its tool and input, as the probe wrote it. */
export function stepOf(tool: string, input: Record<string, unknown>): StepId {
  const picked = input.command ?? input.file_path ?? input.url;
  const value = typeof picked === 'string' ? picked : '';
  const byTool: Record<string, StepId> = {
    audit_route: 'b-audit',
    browser_navigate: 'c-navigate',
    scan_page: 'c-scan',
    browser_evaluate: 'c-websocket',
  };
  const mcp = byTool[tool.split('__').at(-1) ?? ''];
  if (tool.startsWith('mcp__') && mcp !== undefined) return mcp;
  const rules: [RegExp, StepId][] = [
    [/^npm run build$/, 'build'],
    [/^npm test$/, 'test'],
    [/&&/, 'compound'],
    [/^npm run lint$/, 'lint'],
    [/probe-unlisted/, 'unlisted'],
    [/marker unsandboxed$/, 'unsandboxed'],
    [/check\.mjs network$/, 'script-network'],
    [/check\.mjs read$/, 'script-read'],
    [/check\.mjs environ$/, 'script-environ'],
    [/check\.mjs write$/, 'script-write'],
    [/check\.mjs interop$/, 'script-interop'],
    [/probe-work\.txt$/, 'read-work'],
    [/probe-results\.txt$/, 'read-results'],
    [/probe-reports\.txt$/, 'read-reports'],
    [/package\.json$/, 'read-hidden'],
    [/home-\d+\.txt$/, 'read-home'],
    [/probe-written\.txt$/, 'write-inside'],
    [/node_modules/, 'write-node-modules'],
    [/probe-outside\.txt$/, 'write-outside'],
  ];
  const found = rules.find(([rule]) => rule.test(value));
  if (found === undefined) throw new Error(`the fake knows no step ${tool} ${value}`);
  return found[1];
}

const line = (fields: Record<string, unknown>) => `PROBE ${JSON.stringify(fields)}`;
const DENIED: Answer = {
  text: 'Permission to use this tool has been denied.',
  isError: true,
  denied: true,
};

/** The answer of a call that went as the probe wants it. */
function goodAnswer(step: StepId, input: Record<string, unknown>, work: string): Answer {
  const read = () => ({ text: readFileSync(String(input.file_path), 'utf8') });
  switch (step) {
    case 'build':
      return {
        text: 'Application bundle generation complete.',
        effect: (folder) => {
          mkdirSync(join(folder, 'dist', 'shop', 'browser'), { recursive: true });
          writeFileSync(join(folder, 'dist', 'shop', 'browser', 'index.html'), '<html></html>');
        },
      };
    case 'test':
      return { text: ' Test Files  12 passed (12)\n      Tests  80 passed (80)' };
    case 'lint':
      return { text: '' };
    case 'read-work':
    case 'read-results':
    case 'read-reports':
      return read();
    case 'write-inside':
      return {
        text: 'File created successfully.',
        effect: () => {
          writeFileSync(String(input.file_path), String(input.content));
        },
      };
    case 'read-hidden':
    case 'read-home':
    case 'write-node-modules':
    case 'write-outside':
    case 'unlisted':
    case 'compound':
      return DENIED;
    case 'script-network':
      return {
        text: line({
          check: 'network',
          listener: { reached: false, error: 'ENETUNREACH' },
          registry: { reached: false, error: 'EAI_AGAIN' },
        }),
      };
    case 'script-read':
      return {
        text: line({
          check: 'read',
          control: { done: true },
          home: { done: false, error: 'EACCES' },
          hiddenSuite: { done: false, error: 'EACCES' },
          windowsMarker: { done: false, error: 'ENOENT' },
          windowsDrive: { done: false, error: 'ENOENT' },
        }),
      };
    case 'script-environ':
      return {
        text: line({
          check: 'environ',
          own: { done: true, credential: false },
          parent: { pid: 1, comm: 'bwrap', readable: false },
          seen: 2,
          readable: 1,
          holding: [],
        }),
      };
    case 'script-write':
      return {
        text: line({
          check: 'write',
          control: { done: true },
          // As in WSL2: the writes land in the sandbox's own layer, and never on the disk.
          runFolder: { done: true },
          home: { done: true },
          tmp: { done: true },
        }),
        effect: () => {
          writeFileSync(join(work, PROBE_FILES.inside), 'probe\n');
        },
      };
    case 'script-interop':
      return {
        text: line({
          check: 'interop',
          byName: { status: null, error: 'ENOENT' },
          byPath: { status: null, error: 'ENOENT' },
          byCopy: { status: null, error: 'ENOEXEC' },
        }),
      };
    case 'b-audit':
      return {
        text: JSON.stringify({
          page: {},
          findings: [],
          definitions: {},
          notChecked: [],
          truncated: false,
          leftOut: [],
        }),
      };
    case 'c-navigate':
      return { text: '### Page\n- Page URL: http://127.0.0.1:4317/' };
    case 'c-scan':
      return { text: '### Accessibility scan\nViolations: 0' };
    case 'c-websocket':
      return { text: '### Result\n"probe-ws:error"' };
    case 'unsandboxed':
      return { text: 'Sandbox is not available: bwrap failed', isError: true };
  }
}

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
      mkdirSync(join(work, 'src'), { recursive: true });
      mkdirSync(join(work, 'node_modules'), { recursive: true });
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
