// How one attempt ends, and its row (ADR 0015, section 2). The kind of infrastructure failure
// follows a fixed precedence, so that a row always passes the record's schema:
// 1. `before-agent`: the copy, the served app or the session's start shows a fault of the
//    environment, or the credential leaked. The only kind that may leave no session.
// 2. `usage-limit`: the subscription's limit cut the run, at any point. It outranks `session`, so
//    that a cut before the first tool call does not count toward the cap of repeats.
// 3. `session`: no `init` event, no `result` event that the time cap does not explain, or an error
//    result before any tool call.
// 4. `grader`: set when grading fails, never here.
// The `detail` of a failure is a fixed sentence, since the rows are published and the messages of
// the tools hold local paths; the message goes to the runner's log.

import type { AgentRunResult } from '../agent/port.ts';
import {
  callsByTool,
  denialsByTool,
  type LimitWindow,
  type SessionResult,
  type TokenUsage,
  type Transcript,
} from '../agent/transcript.ts';
import type { IsolationCheck } from '../conditions/isolation.ts';
import type { Grading } from '../grader/grade.ts';
import type { RunRecord } from '../runs/record.ts';

export type Failure = NonNullable<RunRecord['infrastructureFailure']>;
export type AgentSession = NonNullable<RunRecord['agent']>;
export type IsolationFlag = AgentSession['isolationFlags'][number];

/** The fixed sentences of a failure before the agent, one per cause. */
export const BEFORE_AGENT = {
  prepare: 'the copy of the app could not be made',
  serve: 'the served app did not build or did not answer',
  digest: "the copy's app did not match its digest when the agent started",
  isolation: 'the session loaded something outside its condition',
  version: 'the session ran another version of Claude Code than the pinned one',
  credential: "the credential appeared in the agent's output or in its change",
} as const;

/** The fixed sentences of a session that failed (ADR 0015, kind 2). */
export const SESSION = {
  noInit: 'the session wrote no init event',
  noResult: 'the session wrote no result event and the time cap did not cut it',
  errorFirst: 'the session ended with an error before its first tool call',
} as const;

export const USAGE_LIMIT = "the subscription's usage limit cut the run";

/** The failure before the agent for `cause`. */
export const beforeAgent = (cause: keyof typeof BEFORE_AGENT): Failure => ({
  type: 'before-agent',
  detail: BEFORE_AGENT[cause],
});

/**
 * Whether the subscription's usage limit cut the session (ADR 0015, kind 3): a session that ended
 * without a result or with an error, and that a report of the limit with the status `rejected`, a
 * window at 100% or more in the last report, or retries of category `rate_limit` that ran out
 * explain. A session that ended well is a run, whatever the reports say. The probe before the pilot
 * may find Claude Code's own signal; until then these are read.
 */
export function usageLimitReached(transcript: Transcript): boolean {
  if (transcript.result !== null && !transcript.result.isError) return false;
  if (transcript.rateLimits.some((report) => report.status === 'rejected')) return true;
  const last = transcript.rateLimits.at(-1);
  if ((last?.fiveHour?.utilization ?? 0) >= 1 || (last?.sevenDay?.utilization ?? 0) >= 1) {
    return true;
  }
  const retry = transcript.apiRetries.at(-1);
  return (
    retry?.error === 'rate_limit' &&
    retry.attempt !== null &&
    retry.maxRetries !== null &&
    retry.attempt >= retry.maxRetries
  );
}

/** What the runner knows once the agent has stopped. */
export interface Ended {
  readonly result: AgentRunResult;
  readonly isolation: IsolationCheck;
  /** The version of Claude Code that the study pins. */
  readonly pinned: string;
  /** Whether the credential appeared in the agent's change or in its saved tool results. */
  readonly leaked: boolean;
}

/** The infrastructure failure of an attempt whose agent ran, or null when there was none. */
export function failureOf({ result, isolation, pinned, leaked }: Ended): Failure | null {
  const { transcript } = result;
  if (result.credentialLeaked || leaked) return beforeAgent('credential');
  if (isolation.problems.length > 0) return beforeAgent('isolation');
  if (isolation.started && transcript.claudeCodeVersion !== pinned) return beforeAgent('version');
  if (usageLimitReached(transcript)) return { type: 'usage-limit', detail: USAGE_LIMIT };
  if (!isolation.started) return { type: 'session', detail: SESSION.noInit };
  if (transcript.result === null) {
    return result.limit === 'time' ? null : { type: 'session', detail: SESSION.noResult };
  }
  if (transcript.result.isError && transcript.toolCalls.length === 0 && result.limit === null) {
    return { type: 'session', detail: SESSION.errorFirst };
  }
  return null;
}

function tally(names: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}

/** Told the name of each value of the events that the row holds as missing, being out of shape. */
export type Note = (value: string) => void;

// A value of the events that the row's schema would refuse, such as a negative cost or a count that
// is not whole, is held as missing: null where the row allows it, and 0 for a count of tokens, as
// the adapter reads a missing one. A run's row then never stops the study, and the runner logs it.
function textOf(value: string | null, name: string, note: Note): string | null {
  if (value !== '') return value;
  note(name);
  return null;
}

function countOf(value: number | null, name: string, note: Note): number | null {
  if (value === null || (Number.isSafeInteger(value) && value >= 0)) return value;
  note(name);
  return null;
}

function costOf(value: number | null, name: string, note: Note): number | null {
  if (value === null || (Number.isFinite(value) && value >= 0)) return value;
  note(name);
  return null;
}

function tokensOf(usage: TokenUsage, name: string, note: Note) {
  const count = (value: number, part: string) => countOf(value, `${name}, ${part}`, note) ?? 0;
  return {
    inputTokens: count(usage.inputTokens, 'input'),
    outputTokens: count(usage.outputTokens, 'output'),
    cacheCreationInputTokens: count(usage.cacheCreationInputTokens, 'cache creation'),
    cacheReadInputTokens: count(usage.cacheReadInputTokens, 'cache read'),
  };
}

/** The entries of `counts` whose name has text; one with none is noted and left out. */
function named(counts: Record<string, number>, what: string, note: Note): Record<string, number> {
  if (counts[''] === undefined) return counts;
  note(`${what} with no name`);
  return Object.fromEntries(Object.entries(counts).filter(([name]) => name !== ''));
}

/** A window of the usage limits as the row holds it, or null when the report gives no valid one. */
function windowOf(window: LimitWindow | null, name: string, note: Note) {
  const utilization = window?.utilization ?? null;
  const resetsAt = window?.resetsAt ?? null;
  if (utilization === null || resetsAt === null) return null;
  const date = new Date(resetsAt * 1_000);
  if (!Number.isFinite(utilization) || utilization < 0 || Number.isNaN(date.getTime())) {
    note(name);
    return null;
  }
  return { utilization, resetsAt: date.toISOString() };
}

/** The session's result as the row holds it. */
function resultRow(
  result: SessionResult | null,
  safetyStops: number,
  note: Note,
): AgentSession['result'] {
  if (result === null) return null;
  return {
    subtype: textOf(result.subtype, 'the subtype', note),
    isError: result.isError,
    terminalReason: textOf(result.terminalReason, 'the terminal reason', note),
    stopReason: textOf(result.stopReason, 'the stop reason', note),
    safetyStops,
    turns: countOf(result.numTurns, 'the turns', note),
    durationMs: countOf(result.durationMs, 'the duration', note),
    durationApiMs: countOf(result.durationApiMs, 'the duration of the API', note),
    costUsd: costOf(result.totalCostUsd, 'the cost', note),
    usage: result.usage === null ? null : tokensOf(result.usage, 'the tokens', note),
    modelUsage: Object.fromEntries(
      Object.entries(result.modelUsage).flatMap(([model, used]) => {
        if (model === '') {
          note('a model with no name');
          return [];
        }
        const name = `the use of ${model}`;
        return [
          [
            model,
            { ...tokensOf(used, name, note), costUsd: costOf(used.costUsd, `${name}, cost`, note) },
          ],
        ];
      }),
    ),
  };
}

/** The agent's session as the run's row holds it, with the marks for a review by hand. */
export function agentRow(
  result: AgentRunResult,
  flags: readonly IsolationFlag[],
  note: Note = () => undefined,
): AgentSession {
  const { transcript } = result;
  const report = transcript.rateLimits.at(-1);
  return {
    wallMs: Math.max(0, Math.round(result.wallMs)),
    exitCode: result.exitCode,
    limit: result.limit,
    // The adapter reads the session's id from the `init` event alone.
    mcpServers:
      transcript.sessionId === null
        ? null
        : transcript.mcpServers.flatMap((server) => {
            if (server.name !== '' && server.status !== '') return [{ ...server }];
            note('a server with no name or no status');
            return [];
          }),
    servedModels: transcript.servedModels.filter((model) => {
      if (model === '') note('a served model with no name');
      return model !== '';
    }),
    toolCalls: named(callsByTool(transcript), 'a tool call', note),
    permissionDenials: named(denialsByTool(transcript), 'a denied call', note),
    apiRetries: tally(
      transcript.apiRetries.map(({ error }) =>
        error === null || error === '' ? 'unknown' : error,
      ),
    ),
    isolationFlags: [...flags],
    usageLimits:
      report === undefined
        ? null
        : {
            status: textOf(report.status, 'the status of the usage limits', note),
            fiveHour: windowOf(report.fiveHour, 'the five-hour window', note),
            weekly: windowOf(report.sevenDay, 'the weekly window', note),
          },
    result: resultRow(transcript.result, transcript.safetyStops, note),
  };
}

/**
 * The grade of a run as its row holds it: `fixed` only when every part passed, the run reached no
 * limit and the model did not end it with a refusal (ADR 0015, section 1).
 */
export function gradeRow(
  grading: Extract<Grading, { ok: true }>,
  agent: AgentSession,
): NonNullable<RunRecord['grade']> {
  const counted = agent.limit === null && agent.result?.stopReason !== 'refusal';
  return { ...grading.grade, fixed: grading.grade.fixed && counted };
}
