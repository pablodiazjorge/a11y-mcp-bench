// The check of what a session loaded against its condition, adapted from `checkIsolation` in
// rea-lab's `bench/grade.ts` (MIT, https://github.com/pablodiazjorge/rea-lab, commit
// 13a760555d14a322bdcdb9a6697899dfa351e011). A session that loaded anything outside its
// condition, or whose server did not connect, is an infrastructure failure before the agent
// (ADR 0015, kind 1): fixed and repeated, with no cap, and never counted as a run.

import { toolServer, type Transcript } from '../agent/transcript.ts';
import { CONDITION_SERVERS, conditionProblems, type Condition } from '../runs/record.ts';

/**
 * The built-in tools with which Claude Code can read the resources of an MCP server, such as
 * B's `criterion://`: part of a condition with a server, even though the run does not ask for them.
 */
export const MCP_RESOURCE_TOOLS: readonly string[] = [
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
];

/** What the check found in one session. */
export interface IsolationCheck {
  /**
   * False when the session wrote no `init` event: a session that failed before its first tool
   * call (ADR 0015, kind 2), which this check cannot judge, unless it also found a problem.
   */
  readonly started: boolean;
  /** Each thing outside the condition; any one makes the run a failure before the agent. */
  readonly problems: readonly string[];
}

/**
 * What the session's `init` event and its calls show outside `condition`. Beyond the record's
 * check, it fails a server entry that Claude Code skipped, a plugin that does not ship inside
 * Claude Code, a built-in tool that the run did not ask for (`tools`, the request's list) other
 * than the tools of resources in a condition with a server, and an MCP tool of another server,
 * even one that the agent never called.
 */
export function checkIsolation(
  transcript: Transcript,
  condition: Condition,
  tools: readonly string[],
): IsolationCheck {
  // The adapter reads the session's id from the `init` event alone.
  const started = transcript.sessionId !== null;
  const calls = transcript.toolCalls.map((call) => call.name);
  const problems = conditionProblems(condition, started ? transcript.mcpServers : null, calls).map(
    (problem) => problem.message,
  );
  if (!started) return { started, problems };
  for (const skipped of transcript.mcpServerErrors) {
    problems.push(`Claude Code skipped the server entry ${skipped.name} (${skipped.type})`);
  }
  for (const plugin of transcript.plugins) {
    // Plugins that ship inside the pinned Claude Code are part of the client in every condition.
    if (!plugin.endsWith('@builtin')) problems.push(`the session loaded the plugin ${plugin}`);
  }
  const server = CONDITION_SERVERS[condition];
  for (const tool of transcript.tools) {
    const owner = toolServer(tool);
    const resources = server !== null && MCP_RESOURCE_TOOLS.includes(tool);
    if (owner === null && !tools.includes(tool) && !resources) {
      problems.push(`the session loaded the built-in tool ${tool}, which the run did not ask for`);
    } else if (owner !== null && owner !== server) {
      problems.push(`condition ${condition} has no tool ${tool}`);
    }
  }
  return { started, problems: [...new Set(problems)] };
}
