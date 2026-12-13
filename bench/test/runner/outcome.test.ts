// Tests of how an attempt ends and of its row, on sessions written as Claude Code's events.

import { describe, expect, it } from 'vitest';
import { runFiles } from '../../src/agent/files.ts';
import type { AgentRunResult } from '../../src/agent/port.ts';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import { checkIsolation } from '../../src/conditions/isolation.ts';
import {
  agentRow,
  BEFORE_AGENT,
  failureOf,
  gradeRow,
  SESSION,
  USAGE_LIMIT,
  usageLimitReached,
} from '../../src/runner/outcome.ts';
import { problems, record } from '../runs/fixtures.ts';
import { events, grading, PINNED, type Script } from './support.ts';

/** The result of a run of condition B that went as `script` says. */
function ran(script: Script = {}, changes: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    exitCode: 0,
    limit: null,
    wallMs: 1_234.6,
    startError: null,
    files: runFiles('/runs/0001-1'),
    transcript: parseStreamJson(events('B', script)),
    credentialLeaked: false,
    ...changes,
  };
}

const failure = (result: AgentRunResult, leaked = false) =>
  failureOf({
    result,
    isolation: checkIsolation(result.transcript, 'B', AGENT_TOOLS),
    pinned: PINNED,
    leaked,
  })?.detail ?? null;

const rejected = {
  type: 'rate_limit_event',
  rate_limit_info: { status: 'rejected', unifiedWindows: {} },
};

describe('failureOf', () => {
  it('finds none in a session that ran to its end, or that the time cap cut', () => {
    expect(failure(ran())).toBeNull();
    expect(failure(ran({ result: null }, { limit: 'time', exitCode: null }))).toBeNull();
  });

  it('puts a leak first, then the isolation, the version, the usage limit and the session', () => {
    const everything: Script = {
      init: { mcp_servers: [{ name: 'other', status: 'connected' }], claude_code_version: '9.9.9' },
      more: [rejected],
      result: null,
    };
    expect(failure(ran(everything, { credentialLeaked: true }))).toBe(BEFORE_AGENT.credential);
    expect(failure(ran(), true)).toBe(BEFORE_AGENT.credential);
    expect(failure(ran(everything))).toBe(BEFORE_AGENT.isolation);
    expect(failure(ran({ ...everything, init: { claude_code_version: '9.9.9' } }))).toBe(
      BEFORE_AGENT.version,
    );
    expect(failure(ran({ more: [rejected], init: null, result: { is_error: true } }))).toBe(
      USAGE_LIMIT,
    );
    expect(failure(ran({ init: null }))).toBe(SESSION.noInit);
    expect(failure(ran({ result: null }))).toBe(SESSION.noResult);
    expect(
      failure(ran({ calls: [], result: { is_error: true, subtype: 'error_during_execution' } })),
    ).toBe(SESSION.errorFirst);
    // An error after the agent worked is a result of the run, not a failure of the session.
    expect(failure(ran({ result: { is_error: true } }))).toBeNull();
  });
});

describe('usageLimitReached', () => {
  const read = (more: unknown[], result: Script['result'] = {}) =>
    usageLimitReached(parseStreamJson(events('A', { more, result })));
  const retry = (attempt: number) => ({
    type: 'system',
    subtype: 'api_retry',
    attempt,
    max_retries: 10,
    error: 'rate_limit',
  });

  it('reads a rejected report, a window used in full, or retries of the rate limit that ran out', () => {
    expect(read([rejected], null)).toBe(true);
    expect(read([rejected], { is_error: true })).toBe(true);
    const full = {
      rate_limit_info: {
        status: 'allowed',
        unifiedWindows: { seven_day: { utilization: 1, resetsAt: 1 } },
      },
    };
    expect(read([{ type: 'rate_limit_event', ...full }], null)).toBe(true);
    expect(read([retry(10)], null)).toBe(true);
    expect(read([retry(10)], { is_error: true })).toBe(true);
  });

  it('reads none in a session that ended well, nor retries that did not run out', () => {
    expect(read([], null)).toBe(false);
    expect(read([rejected])).toBe(false);
    expect(read([retry(3)], null)).toBe(false);
    expect(read([retry(10)])).toBe(false);
    expect(read([{ ...retry(10), error: 'overloaded' }], null)).toBe(false);
  });
});

describe('agentRow', () => {
  it("holds the session as the row's schema does, with the marks that it is given", () => {
    const report = {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed_warning',
        unifiedWindows: { five_hour: { utilization: 0.5, resetsAt: 1_800_000_000 } },
      },
    };
    const row = agentRow(
      ran({
        calls: ['Read', 'mcp__wcag-evidence-mcp__audit', 'Read'],
        more: [report, { type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10 }],
      }),
      [{ kind: 'path', event: 1 }],
    );
    expect(row).toMatchObject({
      wallMs: 1_235,
      exitCode: 0,
      limit: null,
      mcpServers: [{ name: 'wcag-evidence-mcp', status: 'connected' }],
      servedModels: ['claude-sonnet-5-5'],
      toolCalls: { Read: 2, 'mcp__wcag-evidence-mcp__audit': 1 },
      apiRetries: { unknown: 1 },
      isolationFlags: [{ kind: 'path', event: 1 }],
      usageLimits: {
        status: 'allowed_warning',
        fiveHour: { utilization: 0.5, resetsAt: new Date(1_800_000_000_000).toISOString() },
        weekly: null,
      },
      result: { subtype: 'success', turns: 3, costUsd: 0.42, terminalReason: 'completed' },
    });
    expect(agentRow(ran({ init: null, result: null }), []).mcpServers).toBeNull();
    expect(agentRow(ran({ init: null, result: null }), []).result).toBeNull();
    expect(agentRow(ran(), []).usageLimits).toBeNull();
  });
});

describe('a row from events with values missing or out of shape', () => {
  it('holds them as null, or 0 for a count of tokens, so that the row is valid and the study goes on', () => {
    const odd = {
      type: 'rate_limit_event',
      rate_limit_info: {
        unifiedWindows: {
          five_hour: { utilization: -0.5, resetsAt: 1_800_000_000 },
          seven_day: { utilization: 0.4, resetsAt: 1e20 },
        },
      },
    };
    const notes: string[] = [];
    const agent = agentRow(
      ran({
        init: {
          mcp_servers: [
            { name: 'wcag-evidence-mcp', status: 'connected' },
            { name: '', status: 'connected' },
          ],
        },
        calls: ['Read', ''],
        more: [
          odd,
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: { id: 'm-2', model: '', content: [] },
          },
        ],
        result: {
          subtype: '',
          total_cost_usd: -1,
          num_turns: 1.5,
          duration_ms: -3,
          usage: { input_tokens: 2.5, output_tokens: 10 },
          modelUsage: {
            'claude-sonnet-5-5': { inputTokens: -4, outputTokens: 7 },
            '': { inputTokens: 1 },
          },
        },
      }),
      [],
      (value) => notes.push(value),
    );
    expect(notes.sort()).toEqual(
      [
        'the five-hour window',
        'the weekly window',
        'the subtype',
        'the turns',
        'the duration',
        'the cost',
        'the tokens, input',
        'the use of claude-sonnet-5-5, input',
        'a model with no name',
        'a server with no name or no status',
        'a served model with no name',
        'a tool call with no name',
      ].sort(),
    );
    expect(agent.usageLimits).toEqual({ status: null, fiveHour: null, weekly: null });
    expect(agent.result).toMatchObject({
      subtype: null,
      costUsd: null,
      turns: null,
      durationMs: null,
    });
    expect(agent.result?.usage).toEqual({
      inputTokens: 0,
      outputTokens: 10,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
    });
    expect(agent.result?.modelUsage).toEqual({
      'claude-sonnet-5-5': {
        inputTokens: 0,
        outputTokens: 7,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        costUsd: null,
      },
    });
    expect(problems(record({ agent }))).toEqual([]);
  });
});

describe('gradeRow', () => {
  it('keeps a fix only when the run reached no limit and the model did not refuse', () => {
    const plain = agentRow(ran(), []);
    expect(gradeRow(grading(), plain).fixed).toBe(true);
    expect(gradeRow(grading(false), plain).fixed).toBe(false);
    expect(gradeRow(grading(), { ...plain, limit: 'cost' }).fixed).toBe(false);
    const refused = agentRow(ran({ result: { stop_reason: 'refusal' } }), []);
    expect(gradeRow(grading(), refused).fixed).toBe(false);
  });
});
