// Tests of the check of a session against its condition, on `init` events written by hand in the
// shape that Claude Code 2.1.296 wrote in rea-lab's runs.

import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { parseStreamJson } from '../../src/agent/transcript.ts';
import { checkIsolation, MCP_RESOURCE_TOOLS } from '../../src/conditions/isolation.ts';
import {
  CONDITION_SERVERS,
  CONDITIONS,
  conditionProblems,
  type Condition,
} from '../../src/runs/record.ts';

const B_TOOLS = [
  'mcp__wcag-evidence-mcp__audit_route',
  'mcp__wcag-evidence-mcp__explain_criterion',
];
const C_TOOLS = ['mcp__mcp-accessibility-scanner__scan_page'];

/** What a clean session of `condition` loads. */
function loaded(condition: Condition) {
  const server = CONDITION_SERVERS[condition];
  return {
    tools: [...AGENT_TOOLS, ...(condition === 'B' ? B_TOOLS : condition === 'C' ? C_TOOLS : [])],
    mcp_servers: server === null ? [] : [{ name: server, status: 'connected' }],
    plugins: [{ name: 'review', source: 'review@builtin' }],
  };
}

/** A session's transcript: its `init` event, unless null, and one call of each tool given. */
function session(init: Record<string, unknown> | null, calls: string[] = []) {
  const events: unknown[] = [];
  if (init !== null) {
    events.push({ type: 'system', subtype: 'init', session_id: 's1', ...init });
  }
  events.push({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: 'm1',
      model: 'claude-sonnet-5-5',
      content: calls.map((name, index) => ({
        type: 'tool_use',
        id: `t${String(index)}`,
        name,
        input: {},
      })),
    },
  });
  return parseStreamJson(events.map((event) => JSON.stringify(event)));
}

const check = (condition: Condition, init: Record<string, unknown> | null, calls: string[] = []) =>
  checkIsolation(session(init, calls), condition, AGENT_TOOLS);

describe('checkIsolation', () => {
  it("passes a session that loaded its condition's server, connected, and called its tools", () => {
    for (const condition of CONDITIONS) {
      const calls = ['Read', ...(condition === 'B' ? B_TOOLS : condition === 'C' ? C_TOOLS : [])];
      expect(check(condition, loaded(condition), calls)).toEqual({ started: true, problems: [] });
    }
  });

  it('fails a session that loaded another server, or no server where its condition has one', () => {
    expect(
      check('A', {
        ...loaded('A'),
        mcp_servers: [{ name: 'wcag-evidence-mcp', status: 'connected' }],
      }).problems,
    ).toEqual(['condition A loads no MCP server, not wcag-evidence-mcp']);
    expect(check('B', { ...loaded('B'), mcp_servers: [] }).problems).toEqual([
      'condition B loads wcag-evidence-mcp, not none',
    ]);
    expect(
      check('C', {
        ...loaded('C'),
        mcp_servers: [
          { name: 'mcp-accessibility-scanner', status: 'connected' },
          { name: 'claude.ai Gmail', status: 'connected' },
        ],
      }).problems,
    ).toEqual([
      'condition C loads mcp-accessibility-scanner, not mcp-accessibility-scanner, claude.ai Gmail',
    ]);
  });

  it('fails a server that did not connect, and an entry that Claude Code skipped', () => {
    expect(
      check('B', { ...loaded('B'), mcp_servers: [{ name: 'wcag-evidence-mcp', status: 'failed' }] })
        .problems,
    ).toEqual(['wcag-evidence-mcp did not connect']);
    expect(
      check('C', {
        ...loaded('C'),
        mcp_server_errors: [{ name: 'other', type: 'stdio', message: 'not allowed by policy' }],
      }).problems,
    ).toEqual(['Claude Code skipped the server entry other (stdio)']);
  });

  it('fails a plugin that does not ship inside Claude Code', () => {
    expect(
      check('A', {
        ...loaded('A'),
        plugins: [{ name: 'mine', source: 'mine@market' }, { name: 'x' }],
      }).problems,
    ).toEqual(['the session loaded the plugin mine@market', 'the session loaded the plugin x']);
  });

  it('fails a built-in tool that the run did not ask for, and an MCP tool of another server', () => {
    expect(check('A', { ...loaded('A'), tools: [...AGENT_TOOLS, 'WebFetch'] }).problems).toEqual([
      'the session loaded the built-in tool WebFetch, which the run did not ask for',
    ]);
    expect(
      check('B', { ...loaded('B'), tools: [...AGENT_TOOLS, ...B_TOOLS, ...C_TOOLS] }).problems,
    ).toEqual(['condition B has no tool mcp__mcp-accessibility-scanner__scan_page']);
    // A tool that the run asked for and the session lacks is the probe's to find, not this check's.
    expect(check('A', { ...loaded('A'), tools: ['Read'] }).problems).toEqual([]);
  });

  it('accepts the tools of MCP resources where the condition has a server, and only there', () => {
    expect(MCP_RESOURCE_TOOLS).toEqual(['ListMcpResourcesTool', 'ReadMcpResourceTool']);
    for (const condition of ['B', 'C'] as const) {
      const init = loaded(condition);
      expect(check(condition, { ...init, tools: [...init.tools, ...MCP_RESOURCE_TOOLS] })).toEqual({
        started: true,
        problems: [],
      });
    }
    expect(
      check('A', { ...loaded('A'), tools: [...AGENT_TOOLS, ...MCP_RESOURCE_TOOLS] }).problems,
    ).toEqual(
      MCP_RESOURCE_TOOLS.map(
        (tool) => `the session loaded the built-in tool ${tool}, which the run did not ask for`,
      ),
    );
  });

  it('still fails a server that is pending at the start, as not connected', () => {
    expect(
      check('B', {
        ...loaded('B'),
        mcp_servers: [{ name: 'wcag-evidence-mcp', status: 'pending' }],
      }).problems,
    ).toEqual(['wcag-evidence-mcp did not connect']);
  });

  it('fails a call to a tool of another server, once per tool', () => {
    const other = C_TOOLS[0] ?? '';
    const once = ['condition A has no tool mcp__mcp-accessibility-scanner__scan_page'];
    expect(check('A', loaded('A'), [other, other]).problems).toEqual(once);
    expect(
      check('A', { ...loaded('A'), tools: [...AGENT_TOOLS, other] }, [other]).problems,
    ).toEqual(once);
  });

  it('leaves a session without an init event to the check of the session, unless it called another server', () => {
    expect(check('B', null, ['Read'])).toEqual({ started: false, problems: [] });
    expect(check('B', null, [C_TOOLS[0] ?? ''])).toEqual({
      started: false,
      problems: ['condition B has no tool mcp__mcp-accessibility-scanner__scan_page'],
    });
  });
});

describe('conditionProblems', () => {
  it("is the record's check: the condition's server alone, connected, and its own tools", () => {
    const connected = (name: string) => ({ name, status: 'connected' });
    expect(conditionProblems('B', [connected('wcag-evidence-mcp')], B_TOOLS)).toEqual([]);
    expect(conditionProblems('B', null, ['Bash'])).toEqual([]);
    expect(conditionProblems('C', [connected('wcag-evidence-mcp')], [])).toEqual([
      {
        path: ['agent', 'mcpServers'],
        message: 'condition C loads mcp-accessibility-scanner, not wcag-evidence-mcp',
      },
    ]);
    expect(
      conditionProblems(
        'A',
        [],
        ['mcp__mcp-accessibility-scanner-2__x', 'mcp__mcp-accessibility-scanner-2__x'],
      ),
    ).toEqual([
      {
        path: ['agent', 'toolCalls', 'mcp__mcp-accessibility-scanner-2__x'],
        message: 'condition A has no tool mcp__mcp-accessibility-scanner-2__x',
      },
    ]);
  });
});
