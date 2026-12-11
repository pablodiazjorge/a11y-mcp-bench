// Tests of the rules that tie the parts of a run record together: the condition, the agent's
// session, the infrastructure failure and the grade.

import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../../src/runs/record.ts';
import { grade, problems, record, session, sessionResult } from './fixtures.ts';

describe('runRecordSchema', () => {
  it('accepts a run that reached a limit, or ended with a refusal, as not fixed whatever its parts', () => {
    const ended = {
      'the time limit, with no result': session({
        exitCode: null,
        limit: 'time',
        usageLimits: null,
        result: null,
      }),
      'the cost limit': session({
        exitCode: 1,
        limit: 'cost',
        result: sessionResult({
          subtype: 'error_max_budget_usd',
          isError: true,
          terminalReason: 'budget_exhausted',
          costUsd: 5.02,
        }),
      }),
      'a refusal': session({
        result: sessionResult({ stopReason: 'refusal', safetyStops: 1 }),
      }),
    };
    for (const [name, agent] of Object.entries(ended)) {
      expect(problems(record({ agent, grade: grade({ fixed: false }) })), name).toEqual([]);
      expect(problems(record({ agent })), name).toEqual(['grade.fixed']);
    }
    expect(problems(record({ agent: session({ limit: 'turns' as 'time' }) }))).toEqual([
      'agent.limit',
    ]);
  });

  it('accepts a fix in a run whose responses the safety classifier cut off, if it went on', () => {
    const stopped = session({ result: sessionResult({ safetyStops: 2 }) });
    expect(problems(record({ agent: stopped }))).toEqual([]);
  });

  it('counts a task as fixed only if every part passed', () => {
    for (const part of ['expectedFailures', 'regressions', 'build', 'unitTests', 'lint'] as const) {
      for (const result of ['failed', 'not-run'] as const) {
        const parts = { ...grade().parts, [part]: result };
        expect(problems(record({ grade: grade({ parts }) })), `${part} ${result}`).toEqual([
          'grade.fixed',
        ]);
        expect(problems(record({ grade: grade({ fixed: false, parts }) }))).toEqual([]);
      }
    }
  });

  it('counts a run with an infrastructure failure as not fixed', () => {
    const cut = record({
      infrastructureFailure: { type: 'usage-limit', detail: 'the weekly limit' },
    });
    expect(problems(cut)).toEqual(['grade.fixed']);
  });

  it('leaves a run with no session only to a failure before the agent', () => {
    for (const failure of [null, { type: 'session' as const, detail: 'no init event' }]) {
      expect(
        problems(record({ agent: null, infrastructureFailure: failure, grade: null })),
      ).toContain('agent');
    }
  });

  it('calls a session with no init event, or with no result and no timeout, a failure', () => {
    const sessions = [
      session({ mcpServers: null }),
      session({ result: null }),
      session({ limit: 'cost', result: null }),
      session({ mcpServers: null, result: null }),
    ];
    for (const agent of sessions) {
      expect(problems(record({ agent, grade: grade({ fixed: false }) }))).toEqual([
        'infrastructureFailure',
      ]);
    }
  });

  it('refuses a session whose servers or MCP tools are not those of its condition', () => {
    const otherTool = 'mcp__mcp-accessibility-scanner__scan_page';
    const cases: [name: string, value: RunRecord, paths: string[]][] = [
      [
        "A with B's server",
        record({ condition: 'A', agent: session({}, 'B') }),
        ['agent.mcpServers', 'agent.toolCalls.mcp__wcag-evidence-mcp__audit_route'],
      ],
      [
        "C with B's server",
        record({ condition: 'C', agent: session({}, 'B') }),
        ['agent.mcpServers', 'agent.toolCalls.mcp__wcag-evidence-mcp__audit_route'],
      ],
      ['B with no server', record({ agent: session({ mcpServers: [] }) }), ['agent.mcpServers']],
      [
        'B with two servers',
        record({
          agent: session({
            mcpServers: [
              { name: 'wcag-evidence-mcp', status: 'connected' },
              { name: 'mcp-accessibility-scanner', status: 'connected' },
            ],
          }),
        }),
        ['agent.mcpServers'],
      ],
      [
        'B with its server not connected',
        record({
          agent: session({ mcpServers: [{ name: 'wcag-evidence-mcp', status: 'pending' }] }),
        }),
        ['agent.mcpServers.0.status'],
      ],
      [
        "B calling C's tool",
        record({ agent: session({ toolCalls: { [otherTool]: 1 } }) }),
        [`agent.toolCalls.${otherTool}`],
      ],
      [
        'A calling an MCP tool with no init event',
        record({
          condition: 'A',
          agent: session({ mcpServers: null, toolCalls: { [otherTool]: 1 }, result: null }),
          infrastructureFailure: { type: 'session', detail: 'no init event' },
          grade: null,
        }),
        [`agent.toolCalls.${otherTool}`],
      ],
    ];
    for (const [name, value, paths] of cases) {
      expect(problems(value), name).toEqual(paths);
      const before = { type: 'before-agent' as const, detail: 'isolation fault' };
      expect(problems({ ...value, infrastructureFailure: before, grade: null }), name).toEqual([]);
    }
  });

  it('grades every run with no infrastructure failure, and none that failed before the agent, in the session or in the grader', () => {
    expect(problems(record({ grade: null }))).toEqual(['grade']);
    for (const type of ['before-agent', 'session', 'grader'] as const) {
      const failed = record({ infrastructureFailure: { type, detail: 'a detail' } });
      expect(problems({ ...failed, grade: grade({ fixed: false }) }), type).toEqual(['grade']);
    }
    expect(problems(record({ infrastructureFailure: { type: 'session', detail: '' } }))).toContain(
      'infrastructureFailure.detail',
    );
  });
});
