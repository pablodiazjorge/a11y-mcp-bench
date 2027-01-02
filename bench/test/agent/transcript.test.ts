// Tests of the reader of Claude Code's events, on events written by hand in the shapes that
// Claude Code 2.1.296 wrote in rea-lab's runs and that the documentation describes.

import { describe, expect, it } from 'vitest';
import {
  callsByServer,
  callsByTool,
  denialsByTool,
  parseStreamJson,
  toolResultText,
  toolServer,
  usageLimits,
} from '../../src/agent/transcript.ts';

const lines = (...events: unknown[]): string[] =>
  events.map((event) => (typeof event === 'string' ? event : JSON.stringify(event)));

const assistant = (id: string, content: unknown[], extra: Record<string, unknown> = {}) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id, model: 'claude-sonnet-5-5', content, ...extra },
});

describe('toolServer', () => {
  it('names the MCP server of a tool, and none for a built-in tool', () => {
    expect(toolServer('mcp__wcag-evidence-mcp__audit_route')).toBe('wcag-evidence-mcp');
    expect(toolServer('mcp__scanner__browser__navigate')).toBe('scanner');
    expect(toolServer('Bash')).toBeNull();
    expect(toolServer('mcp__nothing')).toBeNull();
  });
});

describe('toolResultText', () => {
  it('joins the text of a result, whether a string or a list of blocks', () => {
    expect(toolResultText('plain')).toBe('plain');
    expect(
      toolResultText([
        { type: 'text', text: 'one' },
        { type: 'image', source: {} },
        { type: 'text', text: '' },
        { type: 'text', text: 'two' },
      ]),
    ).toBe('one\ntwo');
    expect(toolResultText(undefined)).toBe('');
  });
});

describe('parseStreamJson', () => {
  it('reads what the session loaded at its start', () => {
    const transcript = parseStreamJson(
      lines({
        type: 'system',
        subtype: 'init',
        session_id: 's1',
        model: 'claude-sonnet-5-5',
        claude_code_version: '2.1.332',
        apiKeySource: 'none',
        permissionMode: 'dontAsk',
        tools: ['Read', 'Bash', 7],
        mcp_servers: [{ name: 'scanner', status: 'connected' }, 'odd', { name: 'no status' }],
        mcp_server_errors: [{ name: 'broken', type: 'url_missing_type', message: 'no type' }],
        plugins: [{ name: 'review', source: 'review@builtin' }, { name: 'local' }, {}],
        skills: ['one'],
      }),
    );
    expect(transcript).toMatchObject({
      sessionId: 's1',
      model: 'claude-sonnet-5-5',
      claudeCodeVersion: '2.1.332',
      apiKeySource: 'none',
      permissionMode: 'dontAsk',
      tools: ['Read', 'Bash'],
      mcpServers: [{ name: 'scanner', status: 'connected' }],
      mcpServerErrors: [{ name: 'broken', type: 'url_missing_type', message: 'no type' }],
      plugins: ['review@builtin', 'local'],
      skills: ['one'],
    });
  });

  it("counts the main agent's turns and tool calls, and skips the subagents'", () => {
    const transcript = parseStreamJson(
      lines(
        // One message of the API, split over two events that share its id.
        assistant('m1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]),
        assistant('m1', [
          { type: 'tool_use', id: 't2', name: 'mcp__scanner__scan_page', input: {} },
        ]),
        {
          type: 'user',
          parent_tool_use_id: null,
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 't1', content: 'listing' },
              { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: '{}' }] },
              { type: 'tool_result', tool_use_id: 'unknown', content: 'lost' },
              { type: 'text', text: 'not a result' },
            ],
          },
        },
        {
          type: 'assistant',
          parent_tool_use_id: 't2',
          message: {
            id: 'sub',
            model: 'claude-haiku-5-5',
            content: [{ type: 'tool_use', id: 's1', name: 'Read', input: {} }],
          },
        },
        {
          type: 'user',
          parent_tool_use_id: 't2',
          message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true }] },
        },
        assistant(
          'm2',
          [
            { type: 'tool_use', name: 'Bash' },
            { type: 'tool_use', id: 'no-name' },
            { type: 'text', text: 'Done.' },
          ],
          {
            model: 'claude-opus-5',
          },
        ),
        { type: 'assistant', parent_tool_use_id: null, message: { content: [] } },
      ),
    );
    expect(transcript.assistantTurns).toBe(3);
    expect(transcript.servedModels).toEqual(['claude-sonnet-5-5', 'claude-opus-5']);
    expect(transcript.finalText).toBe('Done.');
    expect(transcript.toolCalls).toEqual([
      {
        id: 't1',
        name: 'Bash',
        server: null,
        input: { command: 'ls' },
        turn: 1,
        result: { isError: false, text: 'listing' },
      },
      {
        id: 't2',
        name: 'mcp__scanner__scan_page',
        server: 'scanner',
        input: {},
        turn: 1,
        result: { isError: false, text: '{}' },
      },
    ]);
    expect(callsByServer(transcript)).toEqual({ scanner: 1 });
    expect(callsByTool(transcript)).toEqual({ Bash: 1, mcp__scanner__scan_page: 1 });
  });

  it("counts Claude Code's own messages, refusals and the safety classifier's stops", () => {
    const transcript = parseStreamJson(
      lines(
        { type: 'assistant', message: { model: '<synthetic>', content: [] } },
        assistant('m1', [{ type: 'text', text: 'No.' }], { stop_reason: 'refusal' }),
        { type: 'user', refused_message_id: 'm1', message: { content: [] } },
        { type: 'result', subtype: 'success', safety_stops: 2 },
        { type: 'result', subtype: 'success', safety_stops: 'many' },
      ),
    );
    expect(transcript.syntheticMessages).toBe(1);
    expect(transcript.refusals).toBe(1);
    expect(transcript.safetyStops).toBe(2);
  });

  it("reads the reports of the subscription's use and the retries of the API", () => {
    const transcript = parseStreamJson(
      lines(
        {
          type: 'rate_limit_event',
          rate_limit_info: {
            status: 'allowed_warning',
            rateLimitType: 'seven_day',
            utilization: 0.5,
            resetsAt: 1_792_648_800,
            unifiedWindows: {
              five_hour: { utilization: 0.05, resetsAt: 1_792_254_000 },
              seven_day: { utilization: 0.5, resetsAt: 1_792_648_800 },
            },
          },
        },
        { type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } },
        { type: 'rate_limit_event' },
        {
          type: 'system',
          subtype: 'api_retry',
          attempt: 2,
          max_retries: 10,
          error_status: null,
          error: 'server_error',
        },
      ),
    );
    expect(transcript.rateLimits).toEqual([
      {
        status: 'allowed_warning',
        rateLimitType: 'seven_day',
        utilization: 0.5,
        resetsAt: 1_792_648_800,
        fiveHour: { utilization: 0.05, resetsAt: 1_792_254_000 },
        sevenDay: { utilization: 0.5, resetsAt: 1_792_648_800 },
      },
      {
        status: 'rejected',
        rateLimitType: null,
        utilization: null,
        resetsAt: null,
        fiveHour: null,
        sevenDay: null,
      },
    ]);
    expect(transcript.apiRetries).toEqual([
      { attempt: 2, maxRetries: 10, errorStatus: null, error: 'server_error' },
    ]);
  });

  it("reads the session's final event", () => {
    const transcript = parseStreamJson(
      lines({
        type: 'result',
        subtype: 'error_max_budget_usd',
        is_error: true,
        num_turns: 30,
        duration_ms: 90_000,
        duration_api_ms: 70_000,
        total_cost_usd: 5.2,
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_creation_input_tokens: 30,
          cache_read_input_tokens: 'many',
        },
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 10,
            outputTokens: 20,
            cacheReadInputTokens: 40,
            cacheCreationInputTokens: 30,
            costUSD: 5.2,
          },
          odd: 'entry',
        },
        permission_denials: [{ tool_name: 'Bash', tool_use_id: 't3', tool_input: {} }, {}],
        terminal_reason: 'budget_exhausted',
        stop_reason: null,
        errors: ['over budget', 3],
        result: 'Stopped.',
      }),
    );
    expect(transcript.result).toEqual({
      subtype: 'error_max_budget_usd',
      isError: true,
      numTurns: 30,
      durationMs: 90_000,
      durationApiMs: 70_000,
      totalCostUsd: 5.2,
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        cacheCreationInputTokens: 30,
        cacheReadInputTokens: 0,
      },
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 10,
          outputTokens: 20,
          cacheCreationInputTokens: 30,
          cacheReadInputTokens: 40,
          costUsd: 5.2,
        },
      },
      permissionDenials: [
        { toolName: 'Bash', toolUseId: 't3', message: null, decisionReasonType: null },
        { toolName: null, toolUseId: null, message: null, decisionReasonType: null },
      ],
      terminalReason: 'budget_exhausted',
      stopReason: null,
      errors: ['over budget'],
      text: 'Stopped.',
    });
  });

  it('keeps reading past lines that it cannot use', () => {
    const transcript = parseStreamJson(
      lines('', '  ', 'not json', '[1, 2]', { type: 'unknown' }, { type: 'result', subtype: 1 }),
    );
    expect(transcript.invalidLines).toBe(1);
    expect(transcript.result).toMatchObject({
      subtype: null,
      isError: false,
      usage: null,
      modelUsage: {},
      permissionDenials: [],
      errors: [],
      text: null,
    });
  });

  it('gives empty values for a session that never started', () => {
    expect(parseStreamJson([])).toEqual({
      sessionId: null,
      model: null,
      claudeCodeVersion: null,
      apiKeySource: null,
      permissionMode: null,
      tools: [],
      mcpServers: [],
      mcpServerErrors: [],
      plugins: [],
      skills: [],
      servedModels: [],
      toolCalls: [],
      permissionDenials: [],
      assistantTurns: 0,
      finalText: null,
      result: null,
      rateLimits: [],
      apiRetries: [],
      invalidLines: 0,
      syntheticMessages: 0,
      refusals: 0,
      safetyStops: 0,
    });
  });

  it('takes the stop reason from the last message when the final event gives none', () => {
    const refused = parseStreamJson(
      lines(assistant('m1', [{ type: 'text', text: 'No.' }], { stop_reason: 'refusal' }), {
        type: 'result',
        subtype: 'success',
      }),
    );
    expect(refused.result?.stopReason).toBe('refusal');
    const given = parseStreamJson(
      lines(assistant('m1', [], { stop_reason: 'refusal' }), {
        type: 'result',
        subtype: 'success',
        stop_reason: 'end_turn',
      }),
    );
    expect(given.result?.stopReason).toBe('end_turn');
  });
});

describe('the counts and the use that a run row needs', () => {
  it("counts the session's denied calls by tool, also without a final event", () => {
    const denied = (fields: Record<string, unknown>) => ({
      type: 'system',
      subtype: 'permission_denied',
      decision_reason_type: 'mode',
      ...fields,
    });
    const transcript = parseStreamJson(
      lines(
        denied({ tool_name: 'Bash', tool_use_id: 't1', message: 'cat in x was blocked.' }),
        denied({ tool_name: 'Bash', tool_use_id: 't2' }),
        denied({ tool_name: 'Read', tool_use_id: 't3' }),
        denied({}),
      ),
    );
    expect(transcript.result).toBeNull();
    expect(transcript.permissionDenials[0]).toEqual({
      toolName: 'Bash',
      toolUseId: 't1',
      message: 'cat in x was blocked.',
      decisionReasonType: 'mode',
    });
    expect(denialsByTool(transcript)).toEqual({ Bash: 2, Read: 1, unknown: 1 });
    expect(denialsByTool(parseStreamJson([]))).toEqual({});
  });

  it('never reads a missing field as the text undefined', () => {
    const { result } = parseStreamJson(lines({ type: 'result', is_error: true }));
    expect(result?.subtype).toBeNull();
  });

  it("gives the subscription's use of the last report, with its renewal as a date", () => {
    const report = (info: unknown) => ({ type: 'rate_limit_event', rate_limit_info: info });
    const transcript = parseStreamJson(
      lines(
        report({ unifiedWindows: { five_hour: { utilization: 0.01, resetsAt: 0 } } }),
        report({
          unifiedWindows: {
            five_hour: { utilization: 0.05, resetsAt: 1_792_254_000 },
            seven_day: { utilization: 0.5 },
          },
        }),
      ),
    );
    expect(usageLimits(transcript)).toEqual({
      fiveHour: { utilization: 0.05, resetsAt: '2026-10-17T16:20:00.000Z' },
      weekly: null,
    });
    expect(usageLimits(parseStreamJson([]))).toBeNull();
  });
});
