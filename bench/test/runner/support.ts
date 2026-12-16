// What the tests of the runner share: sessions of Claude Code written as events, a fake agent that
// writes them, a study in a temporary folder, and doubles of the copy, the served app and the
// grader, so that no test builds the app, opens a browser or calls a model.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFiles } from '../../src/agent/files.ts';
import type { AgentPort, AgentRunRequest, AgentRunResult } from '../../src/agent/port.ts';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import type { Defect } from '../../src/defects/catalog.ts';
import type { Baseline } from '../../src/defects/verify.ts';
import type { Grading } from '../../src/grader/grade.ts';
import type { Harness, Study } from '../../src/runner/attempt.ts';
import { layout } from '../../src/runner/layout.ts';
import type { StudySettings } from '../../src/runner/settings.ts';
import { CONDITION_SERVERS, type Condition, type RunRecord } from '../../src/runs/record.ts';

/** The credential of the tests, joined from pieces so that the check of secrets skips it. */
export const TOKEN = ['sk', 'ant', 'oat01', 'test', 'only'].join('-');

export const PINNED = '2.1.332';

const folders: string[] = [];

/** A new temporary folder, removed by `cleanUp`. */
export function temporary(): string {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'runner-')));
  folders.push(folder);
  return folder;
}

export function cleanUp(): void {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

/**
 * The settings of a pilot of the tests; with `mode: 'study'`, they give the options of its report
 * too, which a study's settings need.
 */
export function settings(changes: Partial<StudySettings> = {}): StudySettings {
  const report: Partial<StudySettings> =
    changes.mode === 'study'
      ? { pairedStrata: ['axe-core', 'keyboard-and-focus', 'angular-context'], otherModel: 'count' }
      : {};
  return {
    format: 1,
    study: 'pilot-1',
    mode: 'pilot',
    seed: 7,
    repetitions: 1,
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    timeoutMs: 1_800_000,
    maxBudgetUsd: 5,
    gradingStepMs: 600_000,
    sessionAttempts: 3,
    gradingAttempts: 2,
    beforeAgentInARow: 3,
    dayShare: 0.05,
    dayMinimum: 20,
    usageWaitMs: 3_600_000,
    ...report,
    ...changes,
  };
}

/** A defect of the tests, with only what the runner reads of it. */
export function defect(id: string, route = '/catalog'): Defect {
  return {
    metadata: { id, kind: 'pilot', stratum: 'control', route },
    folder: `fixtures/defects/${id}`,
  } as unknown as Defect;
}

/** A study of the tests whose outputs lie in a temporary folder. */
export function study(changes: Partial<StudySettings> = {}, tasks = ['alpha', 'beta']): Study {
  const outputs = join(temporary(), 'outputs');
  mkdirSync(outputs, { recursive: true });
  return {
    settings: settings(changes),
    layout: layout(outputs),
    defects: new Map(tasks.map((id) => [id, defect(id)])),
    credential: { kind: 'subscription', token: TOKEN },
    versions: {
      claudeCode: PINNED,
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      node: '26.13.1',
      chromium: '159.0.8154.6',
      mcpServers: { 'wcag-evidence-mcp': '0.1.0+2e6aef2', 'mcp-accessibility-scanner': '6.0.0' },
    },
    lockSha256: 'd'.repeat(64),
    servers: {
      node: join(outputs, 'node'),
      files: {
        b: join(outputs, 'b.js'),
        c: join(outputs, 'c.js'),
        cManifest: join(outputs, 'c.json'),
      },
      browser: { path: join(outputs, 'shell'), version: '159.0.8154.6', folder: outputs },
    },
    sandbox: { denyRead: ['~/', '/mnt'] },
  };
}

/** How a session of the tests goes. */
export interface Script {
  /** The `init` event's changes, or null for a session with none. */
  readonly init?: Record<string, unknown> | null;
  /** The tools that the agent calls, by name. */
  readonly calls?: readonly (string | { name: string; input: unknown })[];
  /** The `result` event's changes, or null for a session with none. */
  readonly result?: Record<string, unknown> | null;
  /** Lines added at the end, such as a report of the usage limit. */
  readonly more?: readonly unknown[];
}

/** The events of a session of `condition`, as Claude Code writes them. */
export function events(condition: Condition, script: Script = {}): string[] {
  const server = CONDITION_SERVERS[condition];
  const lines: unknown[] = [];
  if (script.init !== null) {
    lines.push({
      type: 'system',
      subtype: 'init',
      session_id: 'session-1',
      claude_code_version: PINNED,
      tools: [...AGENT_TOOLS, ...(server === null ? [] : [`mcp__${server}__audit`])],
      mcp_servers: server === null ? [] : [{ name: server, status: 'connected' }],
      plugins: [],
      ...script.init,
    });
  }
  const calls = (script.calls ?? ['Read']).map((call, index) => ({
    type: 'tool_use',
    id: `call-${String(index)}`,
    ...(typeof call === 'string' ? { name: call, input: {} } : call),
  }));
  lines.push({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: 'message-1',
      model: 'claude-sonnet-5-5',
      content: calls,
      stop_reason: 'end_turn',
    },
  });
  lines.push(...(script.more ?? []));
  if (script.result !== null) {
    lines.push({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 3,
      duration_ms: 90_000,
      duration_api_ms: 60_000,
      total_cost_usd: 0.42,
      terminal_reason: 'completed',
      ...script.result,
    });
  }
  return lines.map((line) => JSON.stringify(line));
}

/** What the fake agent does for one request. */
export type Play = (request: AgentRunRequest) => {
  readonly script?: Script;
  readonly result?: Partial<AgentRunResult>;
};

/** A fake agent: it writes the events of its script and gives them back read. */
export function fakeAgent(play: Play = () => ({})): AgentPort & { requests: AgentRunRequest[] } {
  const requests: AgentRunRequest[] = [];
  return {
    requests,
    run: (request) => {
      requests.push(request);
      const condition = (Object.entries(CONDITION_SERVERS).find(
        ([, name]) => name !== null && JSON.stringify(request.mcpConfig).includes(name),
      )?.[0] ?? 'A') as Condition;
      const { script, result } = play(request);
      const lines = events(condition, script);
      const files = runFiles(request.runDir);
      writeFileSync(files.events, `${lines.join('\n')}\n`);
      return Promise.resolve({
        exitCode: 0,
        limit: null,
        wallMs: 95_000,
        startError: null,
        files,
        transcript: parseStreamJson(lines),
        credentialLeaked: false,
        ...result,
      });
    },
  };
}

/** A grade of the tests: fixed, or not, every part as `parts` says. */
export function grading(
  fixed = true,
  changes: Partial<Extract<Grading, { ok: true }>> = {},
): Extract<Grading, { ok: true }> {
  const part = fixed ? 'passed' : 'failed';
  return {
    ok: true,
    grade: {
      fixed,
      parts: {
        expectedFailures: part,
        regressions: 'passed',
        build: 'passed',
        unitTests: 'passed',
        lint: 'passed',
      },
      restored: [],
      outsideSrc: [],
      diffSha256: 'e'.repeat(64),
    },
    failed: [],
    log: { build: null, lint: null, unitTests: null, hiddenSuite: null },
    refused: null,
    ...changes,
  };
}

/** A failure of the grader of the tests. */
export const graderFailed: Grading = {
  ok: false,
  failure: { type: 'grader', detail: 'the hidden suite did not run' },
  message: 'Chromium did not start',
};

/** What the doubles of a harness saw. */
export interface Seen {
  readonly built: string[];
  readonly served: string[];
  readonly closed: string[];
  readonly graded: string[];
  readonly ended: number[];
  readonly log: string[];
}

/** A harness of doubles around `agent`, with `changes`, and what it saw. */
export function harness(
  agent: AgentPort,
  changes: Partial<Harness> = {},
): { harness: Harness; seen: Seen } {
  const seen: Seen = { built: [], served: [], closed: [], graded: [], ended: [], log: [] };
  let clock = Date.parse('2026-12-10T08:00:00Z');
  return {
    seen,
    harness: {
      buildWorkspace: (built, work) => {
        seen.built.push(built.metadata.id);
        mkdirSync(join(work, 'src'), { recursive: true });
        writeFileSync(join(work, 'src', 'app.ts'), 'export const app = 1;\n');
        return Promise.resolve({
          folder: work,
          digest: 'digest',
          cleanDigest: 'clean',
          packagesMs: 1,
        });
      },
      checkWorkspace: () => undefined,
      serveApp: (work) => {
        seen.served.push(work);
        return Promise.resolve({
          origin: 'http://127.0.0.1:4317',
          close: () => {
            seen.closed.push(work);
            return Promise.resolve();
          },
        });
      },
      snapshot: (_work, folder) =>
        Promise.resolve({ gitDir: join(folder, 'seeded.git'), globalConfig: '', tree: 'tree' }),
      change: () => Promise.resolve(Buffer.from('diff --git a/src/app.ts b/src/app.ts\n')),
      agent,
      grade: (graded) => {
        seen.graded.push(graded.metadata.id);
        return Promise.resolve(grading());
      },
      now: () => (clock += 60_000),
      dayStart: (now) => now - (now % 86_400_000),
      isAgent: () => true,
      endAgent: (pid) => seen.ended.push(pid),
      log: (line) => seen.log.push(line),
      ...changes,
    },
  };
}

/** A baseline of the tests, which the doubles of the grader never read. */
export const BASELINE = {} as Baseline;

/** The rows of the tests that an append wrote, as the results file would hold them. */
export function appender(): { rows: RunRecord[]; append: (row: RunRecord) => void } {
  const rows: RunRecord[] = [];
  return { rows, append: (row) => rows.push(structuredClone(row)) };
}
