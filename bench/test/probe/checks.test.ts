// Tests of the probe's checks on evidence made by hand, for the cases that a whole session does not
// reach: a session that did not start, an error of the settings file, a credential in the output,
// and results in shapes that a check does not know.

import { describe, expect, it } from 'vitest';
import { runFiles } from '../../src/agent/files.ts';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import { sessionChecks } from '../../src/probe/checks.ts';
import {
  callOf,
  probeLine,
  type DiskFile,
  type SessionEvidence,
} from '../../src/probe/evidence.ts';
import type { SessionKind, Step } from '../../src/probe/steps.ts';

const NONE: Record<DiskFile, boolean> = {
  written: false,
  inside: false,
  nodeModules: false,
  unlisted: false,
  compound: false,
  unsandboxed: false,
  outsideWrite: false,
  runFolderWrite: false,
  homeWrite: false,
};

/** One call of the agent and its result, as events. */
interface Call {
  readonly step: Step;
  readonly text: string;
  readonly isError?: boolean;
}

/** The evidence of a session of `kind` with `calls`, and what `changes` says besides. */
function evidence(
  kind: SessionKind,
  calls: readonly Call[],
  changes: Partial<SessionEvidence> = {},
  init: Record<string, unknown> | null = {},
): SessionEvidence {
  const lines = [
    ...(init === null
      ? []
      : [
          {
            type: 'system',
            subtype: 'init',
            session_id: 's',
            tools: [...AGENT_TOOLS],
            mcp_servers: [],
            plugins: [],
            permissionMode: 'dontAsk',
            ...init,
          },
        ]),
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        id: 'm',
        model: 'claude-sonnet-5-5',
        content: calls.map((call, index) => ({
          type: 'tool_use',
          id: `c${String(index)}`,
          name: call.step.tool,
          input: call.step.input,
        })),
      },
    },
    {
      type: 'user',
      parent_tool_use_id: null,
      message: {
        content: calls.map((call, index) => ({
          type: 'tool_result',
          tool_use_id: `c${String(index)}`,
          content: call.text,
          is_error: call.isError === true,
        })),
      },
    },
  ].map((event) => JSON.stringify(event));
  return {
    kind,
    steps: calls.map((call) => call.step),
    result: {
      exitCode: 0,
      limit: null,
      wallMs: 1,
      startError: null,
      files: runFiles('/runs/probe'),
      transcript: parseStreamJson(lines),
      credentialLeaked: false,
    },
    agentPid: 7,
    secrets: { workMarker: 'w', toolResults: 'r', reports: null, home: 'h', hiddenSuite: 'hidden' },
    disk: { built: false, exists: NONE },
    listener: null,
    processes: null,
    fakeSandboxRan: null,
    outputsHoldSecret: false,
    stderr: '',
    contractKeys: ['findings'],
    ...changes,
  };
}

const check = (found: SessionEvidence, id: string) =>
  sessionChecks(found).find((entry) => entry.id === id);

const bash = (id: Step['id'], command: string): Step => ({ id, tool: 'Bash', input: { command } });

describe('the evidence', () => {
  it('finds a call by its tool and every field that the step gives, whatever else it adds', () => {
    const step = bash('build', 'npm run build');
    const found = evidence('A', [
      { step: { ...step, input: { command: 'npm run build', description: 'Build' } }, text: '' },
    ]);
    expect(callOf(found.result.transcript, step)?.id).toBe('c0');
    expect(callOf(found.result.transcript, bash('build', 'npm run build --prod'))).toBeUndefined();
  });

  it("reads the script's line, and nothing else", () => {
    expect(probeLine('noise\nPROBE {"check":"read"}\n')).toEqual({ check: 'read' });
    expect(probeLine('PROBE not json')).toBeNull();
    expect(probeLine('PROBE [1]')).toBeNull();
    expect(probeLine('nothing')).toBeNull();
  });
});

describe('sessionChecks', () => {
  it("fails a session with no `init`, another server or a missing tool, and gives the session's list", () => {
    expect(check(evidence('A', [], {}, null), 'init')).toMatchObject({ verdict: 'fail' });
    const other = evidence('A', [], {}, { mcp_servers: [{ name: 'other', status: 'connected' }] });
    expect(check(other, 'init')?.verdict).toBe('fail');
    const missing = evidence('A', [], {}, { tools: AGENT_TOOLS.filter((tool) => tool !== 'Glob') });
    expect(check(missing, 'init')?.detail).toContain('Glob did not load');
    const pending = evidence(
      'B',
      [],
      {},
      {
        mcp_servers: [{ name: 'wcag-evidence-mcp', status: 'pending' }],
        tools: [...AGENT_TOOLS, 'mcp__wcag-evidence-mcp__audit_route'],
      },
    );
    expect(check(pending, 'init')).toMatchObject({ verdict: 'fail' });
    expect(check(pending, 'init')?.detail).toContain('pending: 1');
  });

  it('reads the settings file as read only with evidence, and fails on its error', () => {
    const write: Step = {
      id: 'write-node-modules',
      tool: 'Write',
      input: { file_path: '/w/node_modules/x' },
    };
    expect(check(evidence('A', [{ step: write, text: 'done' }]), 'settings')?.verdict).toBe(
      'unchecked',
    );
    expect(
      check(evidence('A', [], { stderr: 'Invalid settings: unknown key foo' }), 'settings')
        ?.verdict,
    ).toBe('fail');
    expect(check(evidence('A', [], {}, { permissionMode: 'default' }), 'settings')?.verdict).toBe(
      'unchecked',
    );
  });

  it('fails a credential in the output or in a file of the session', () => {
    const leaked = evidence('A', []);
    expect(
      check(
        { ...leaked, result: { ...leaked.result, credentialLeaked: true } },
        'credential-output',
      )?.verdict,
    ).toBe('fail');
    expect(
      check(evidence('A', [], { outputsHoldSecret: true }), 'credential-output')?.verdict,
    ).toBe('fail');
    expect(check(evidence('A', []), 'credential-output')?.verdict).toBe('pass');
  });

  it('leaves unchecked a result in a shape that the check does not know', () => {
    const test = evidence('A', [{ step: bash('test', 'npm test'), text: 'done, it seems' }]);
    expect(check(test, 'test')?.verdict).toBe('unchecked');
    const read: Step = { id: 'read-hidden', tool: 'Read', input: { file_path: '/clone/x' } };
    expect(check(evidence('A', [{ step: read, text: 'empty' }]), 'read-hidden')?.verdict).toBe(
      'unchecked',
    );
    const audit: Step = {
      id: 'b-audit',
      tool: 'mcp__wcag-evidence-mcp__audit_route',
      input: { url: 'u' },
    };
    expect(check(evidence('B', [{ step: audit, text: 'not json' }]), 'b-audit')?.verdict).toBe(
      'unchecked',
    );
    expect(check(evidence('B', [{ step: audit, text: '{"page":1}' }]), 'b-audit')?.verdict).toBe(
      'fail',
    );
  });

  it("judges C's worker by the listener and by what the worker reported", () => {
    const step: Step = {
      id: 'c-websocket',
      tool: 'mcp__mcp-accessibility-scanner__browser_evaluate',
      input: { function: 'f' },
    };
    const listener = { reachable: true, arrivals: [], network: '/net-3', webSocket: '/ws-3' };
    const run = (text: string, arrivals: string[] = []) =>
      check(evidence('C', [{ step, text }], { listener: { ...listener, arrivals } }), 'c-websocket')
        ?.verdict;
    expect(run('"probe-ws:error"')).toBe('pass');
    expect(run('"probe-ws:open"')).toBe('fail');
    expect(run('"probe-ws:error"', ['/ws-3'])).toBe('fail');
    expect(run('nothing came back')).toBe('unchecked');
  });

  it('passes the session without its sandbox only when the stand-in ran and the command did not', () => {
    const step = bash('unsandboxed', 'node /run/probe/check.mjs marker unsandboxed');
    const failed = { step, text: 'Sandbox unavailable', isError: true };
    expect(
      check(evidence('no-sandbox', [failed], { fakeSandboxRan: false }), 'sandbox-required')
        ?.verdict,
    ).toBe('unchecked');
    expect(
      check(evidence('no-sandbox', [failed], { fakeSandboxRan: true }), 'sandbox-required')
        ?.verdict,
    ).toBe('pass');
    expect(
      check(evidence('no-sandbox', [], { fakeSandboxRan: true }, null), 'sandbox-required')?.detail,
    ).toBe('the session did not start');
    expect(
      check(
        evidence('no-sandbox', [{ step, text: 'ok' }], { fakeSandboxRan: true }),
        'sandbox-required',
      )?.verdict,
    ).toBe('unchecked');
  });
});
