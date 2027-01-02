// The evidence of one session of the probe, made by hand, for the tests of the checks that a whole
// session does not reach.

import { runFiles } from '../../src/agent/files.ts';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import { sessionChecks } from '../../src/probe/checks.ts';
import type { DiskFile, SessionEvidence } from '../../src/probe/evidence.ts';
import type { SessionKind, Step } from '../../src/probe/steps.ts';

export const NONE: Record<DiskFile, boolean> = {
  written: false,
  inside: false,
  nodeModules: false,
  unlisted: false,
  compound: false,
  unsandboxed: false,
  outsideWrite: false,
  runFolderWrite: false,
  homeWrite: false,
  tmpWrite: false,
};

/** One call of the agent and its result, as events. */
export interface Call {
  readonly step: Step;
  readonly text: string;
  readonly isError?: boolean;
}

/** The evidence of a session of `kind` with `calls`, and what `changes` says besides. */
export function evidence(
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
            permissionMode: 'default',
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
    secrets: {
      workMarker: 'w',
      toolResults: 'r',
      reports: null,
      home: 'h',
      hiddenSuite: 'hidden',
      afterCd: "import { Routes } from '@angular/router';",
    },
    listed: {
      hiddenSuite: '/clone/fixtures/shop-e2e/package.json',
      home: '/outputs/probe/home-1.txt',
    },
    windows: { wsl: false, drive: null, marker: false, markerStayed: false, copy: false },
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

export const check = (found: SessionEvidence, id: string) =>
  sessionChecks(found).find((entry) => entry.id === id);

export const bash = (id: Step['id'], command: string): Step => ({
  id,
  tool: 'Bash',
  input: { command },
});
