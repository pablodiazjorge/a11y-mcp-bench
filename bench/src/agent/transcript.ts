// Reads the output of `claude -p --output-format stream-json --verbose` into one transcript per
// run (ADR 0014). The reader is tolerant: an event type or a field that it does not know is
// skipped, so that a newer Claude Code that adds fields does not break it, and the raw events,
// which every run keeps, stay the source of truth.
//
// Adapted from `bench/claude.ts` of rea-lab, by the same author, under the MIT license:
// https://github.com/pablodiazjorge/rea-lab/blob/13a760555d14a322bdcdb9a6697899dfa351e011/bench/claude.ts
// Changes: camel-case fields; new here are the entries of the MCP configuration that the session
// skipped, the cost by model, the reports of the subscription's use, the retries of the API, the
// errors of a failed session and the server of each tool call. rea-lab's first request's usage,
// which only its comparison of skills needed, is left out.

/** Tokens of a request or of a session, as Claude Code counts them. */
export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
}

/** The tokens and the cost of one model in a session, subagents and compaction included. */
export interface ModelUsage extends TokenUsage {
  /** Claude Code's estimate at list price, not money spent. */
  readonly costUsd: number | null;
}

/** What a tool call returned. */
export interface ToolResult {
  readonly isError: boolean;
  readonly text: string;
}

/** One tool call of the main agent. */
export interface ToolCall {
  readonly id: string;
  readonly name: string;
  /** The MCP server of the tool, from its name `mcp__<server>__<tool>`; null for a built-in one. */
  readonly server: string | null;
  readonly input: unknown;
  /** The main agent's turn, from 1, in which the call was made. */
  readonly turn: number;
  /** Null until a result with the call's id arrives. */
  result: ToolResult | null;
}

/** An MCP server as the session's first event lists it. */
export interface McpServerState {
  readonly name: string;
  readonly status: string;
}

/** An entry of `--mcp-config` that Claude Code skipped at start, so that it never loaded. */
export interface McpServerSkipped {
  readonly name: string;
  readonly type: string;
  readonly message: string;
}

/** The use of one window of the subscription's limits, as a share from 0 to 1. */
export interface LimitWindow {
  readonly utilization: number | null;
  /** When the window renews, in seconds since 1970. */
  readonly resetsAt: number | null;
}

/** A report of the subscription's use, which Claude Code sends during a run. */
export interface RateLimitReport {
  /** For example `allowed`, `allowed_warning` or `rejected`. */
  readonly status: string | null;
  readonly rateLimitType: string | null;
  readonly utilization: number | null;
  readonly resetsAt: number | null;
  readonly fiveHour: LimitWindow | null;
  readonly sevenDay: LimitWindow | null;
}

/** A failed call to the API that Claude Code retries. */
export interface ApiRetry {
  readonly attempt: number | null;
  readonly maxRetries: number | null;
  readonly errorStatus: number | null;
  /** The category of the error, such as `rate_limit`, `overloaded` or `server_error`. */
  readonly error: string | null;
}

/** A tool call that the permission rules denied. */
export interface PermissionDenial {
  readonly toolName: string | null;
  readonly toolUseId: string | null;
  /** What Claude Code told the agent, which says why; null when the event gives none. */
  readonly message: string | null;
  /** What denied it, such as `rule`, `mode` or `safetyCheck`; null when the event gives none. */
  readonly decisionReasonType: string | null;
}

/** The session's final event. */
export interface SessionResult {
  /**
   * `success`, or an error such as `error_max_budget_usd` or `error_during_execution`; null when
   * the event gives none.
   */
  readonly subtype: string | null;
  /** A session can fail and still report `success` as its subtype, so this is what to read. */
  readonly isError: boolean;
  readonly numTurns: number | null;
  readonly durationMs: number | null;
  readonly durationApiMs: number | null;
  /** Claude Code's estimate at list price, not money spent. */
  readonly totalCostUsd: number | null;
  /** The main agent's tokens only; `modelUsage` counts subagents too. */
  readonly usage: TokenUsage | null;
  readonly modelUsage: Readonly<Record<string, ModelUsage>>;
  /** The denials that the final event lists; the transcript's own list holds them all. */
  readonly permissionDenials: readonly PermissionDenial[];
  /** Why the session ended, such as `completed`, `api_error` or `budget_exhausted`. */
  readonly terminalReason: string | null;
  readonly stopReason: string | null;
  readonly errors: readonly string[];
  readonly text: string | null;
}

/** What one run of Claude Code did, read from its events. */
export interface Transcript {
  readonly sessionId: string | null;
  /** The model that the session started with. */
  readonly model: string | null;
  readonly claudeCodeVersion: string | null;
  /** Where the credential came from, as Claude Code reports it. */
  readonly apiKeySource: string | null;
  readonly permissionMode: string | null;
  /** The tools that the session loaded, MCP tools included. */
  readonly tools: readonly string[];
  readonly mcpServers: readonly McpServerState[];
  readonly mcpServerErrors: readonly McpServerSkipped[];
  /**
   * Plugins loaded at start, by their source, such as `review@builtin`, or by their name when the
   * event gives no source; and skills; to show that nothing leaked in.
   */
  readonly plugins: readonly string[];
  readonly skills: readonly string[];
  /** The models that answered the main agent, in order of first use. */
  readonly servedModels: readonly string[];
  readonly toolCalls: readonly ToolCall[];
  /**
   * The calls that the permission rules denied during the session, from its `permission_denied`
   * events, so that a session without a final event, such as one cut at its time cap, has them too.
   * In 713 runs of rea-lab they matched the final event's list in every run.
   */
  readonly permissionDenials: readonly PermissionDenial[];
  readonly assistantTurns: number;
  /** The text blocks of the last message of the main agent that had text. */
  readonly finalText: string | null;
  readonly result: SessionResult | null;
  readonly rateLimits: readonly RateLimitReport[];
  readonly apiRetries: readonly ApiRetry[];
  /** Lines that were not valid JSON, kept for diagnosis. */
  readonly invalidLines: number;
  /** Messages that Claude Code wrote itself, such as an authentication error. */
  readonly syntheticMessages: number;
  /** Model messages that stopped with `stop_reason: "refusal"`. */
  readonly refusals: number;
  /** Responses that the safety classifier cut off; the larger of the two counts that report them. */
  readonly safetyStops: number;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** The MCP server of a tool, from Claude Code's name for it, `mcp__<server>__<tool>`. */
export function toolServer(name: string): string | null {
  return /^mcp__(.+?)__.+$/.exec(name)?.[1] ?? null;
}

function tokenUsage(value: unknown): TokenUsage | null {
  if (!isObject(value)) return null;
  const field = (name: string) => numberOrNull(value[name]) ?? 0;
  return {
    inputTokens: field('input_tokens'),
    outputTokens: field('output_tokens'),
    cacheCreationInputTokens: field('cache_creation_input_tokens'),
    cacheReadInputTokens: field('cache_read_input_tokens'),
  };
}

function modelUsage(value: unknown): Record<string, ModelUsage> {
  const models: Record<string, ModelUsage> = {};
  if (!isObject(value)) return models;
  for (const [model, entry] of Object.entries(value)) {
    if (!isObject(entry)) continue;
    const field = (name: string) => numberOrNull(entry[name]) ?? 0;
    models[model] = {
      inputTokens: field('inputTokens'),
      outputTokens: field('outputTokens'),
      cacheCreationInputTokens: field('cacheCreationInputTokens'),
      cacheReadInputTokens: field('cacheReadInputTokens'),
      costUsd: numberOrNull(entry.costUSD),
    };
  }
  return models;
}

function limitWindow(value: unknown): LimitWindow | null {
  if (!isObject(value)) return null;
  return { utilization: numberOrNull(value.utilization), resetsAt: numberOrNull(value.resetsAt) };
}

function rateLimitReport(value: unknown): RateLimitReport | null {
  if (!isObject(value)) return null;
  const windows = isObject(value.unifiedWindows) ? value.unifiedWindows : {};
  return {
    status: stringOrNull(value.status),
    rateLimitType: stringOrNull(value.rateLimitType),
    utilization: numberOrNull(value.utilization),
    resetsAt: numberOrNull(value.resetsAt),
    fiveHour: limitWindow(windows.five_hour),
    sevenDay: limitWindow(windows.seven_day),
  };
}

/** Joins the text of a tool result, which is either a string or a list of content blocks. */
export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return objects(content)
    .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .filter((text) => text.length > 0)
    .join('\n');
}

function denial(entry: Json): PermissionDenial {
  return {
    toolName: stringOrNull(entry.tool_name),
    toolUseId: stringOrNull(entry.tool_use_id),
    message: stringOrNull(entry.message),
    decisionReasonType: stringOrNull(entry.decision_reason_type),
  };
}

function sessionResult(event: Json): SessionResult {
  return {
    subtype: stringOrNull(event.subtype),
    isError: event.is_error === true,
    numTurns: numberOrNull(event.num_turns),
    durationMs: numberOrNull(event.duration_ms),
    durationApiMs: numberOrNull(event.duration_api_ms),
    totalCostUsd: numberOrNull(event.total_cost_usd),
    usage: tokenUsage(event.usage),
    modelUsage: modelUsage(event.modelUsage),
    permissionDenials: objects(event.permission_denials).map(denial),
    terminalReason: stringOrNull(event.terminal_reason),
    stopReason: stringOrNull(event.stop_reason),
    errors: strings(event.errors),
    text: stringOrNull(event.result),
  };
}

/** Reads the lines of a run's events into its transcript. */
export function parseStreamJson(lines: Iterable<string>): Transcript {
  let init: Json | null = null;
  let result: SessionResult | null = null;
  const servedModels: string[] = [];
  const toolCalls: ToolCall[] = [];
  const callsById = new Map<string, ToolCall>();
  const rateLimits: RateLimitReport[] = [];
  const apiRetries: ApiRetry[] = [];
  const permissionDenials: PermissionDenial[] = [];
  let assistantTurns = 0;
  let finalText: string | null = null;
  let invalidLines = 0;
  let syntheticMessages = 0;
  let refusals = 0;
  let safetyStops = 0;
  let lastMessageId: string | null = null;
  let lastStopReason: string | null = null;

  for (const line of lines) {
    if (line.trim() === '') continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      invalidLines++;
      continue;
    }
    if (!isObject(event)) continue;
    // Subagents' messages carry the id of the call that started them; only the main agent counts.
    const fromSubagent = typeof event.parent_tool_use_id === 'string';

    if (event.type === 'system' && event.subtype === 'init') {
      init = event;
    } else if (event.type === 'system' && event.subtype === 'api_retry') {
      apiRetries.push({
        attempt: numberOrNull(event.attempt),
        maxRetries: numberOrNull(event.max_retries),
        errorStatus: numberOrNull(event.error_status),
        error: stringOrNull(event.error),
      });
    } else if (event.type === 'system' && event.subtype === 'permission_denied') {
      permissionDenials.push(denial(event));
    } else if (event.type === 'rate_limit_event') {
      const report = rateLimitReport(event.rate_limit_info);
      if (report !== null) rateLimits.push(report);
    } else if (event.type === 'assistant' && isObject(event.message) && !fromSubagent) {
      const message = event.message;
      // Claude Code reports its own errors, such as a failed login, as messages of no model.
      if (message.model === '<synthetic>') {
        syntheticMessages++;
        continue;
      }
      if (typeof message.model === 'string' && !servedModels.includes(message.model)) {
        servedModels.push(message.model);
      }
      // One message of the API can arrive split over several events that share its id.
      const messageId = stringOrNull(message.id);
      if (messageId === null || messageId !== lastMessageId) assistantTurns++;
      lastMessageId = messageId;
      if (message.stop_reason === 'refusal') refusals++;
      if (typeof message.stop_reason === 'string') lastStopReason = message.stop_reason;
      const content = objects(message.content);
      const texts = content
        .filter((block) => block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text as string);
      if (texts.length > 0) finalText = texts.join('\n');
      for (const block of content) {
        const name = block.name;
        if (block.type !== 'tool_use' || typeof block.id !== 'string' || typeof name !== 'string') {
          continue;
        }
        const call: ToolCall = {
          id: block.id,
          name,
          server: toolServer(name),
          input: block.input,
          turn: assistantTurns,
          result: null,
        };
        callsById.set(call.id, call);
        toolCalls.push(call);
      }
    } else if (event.type === 'user' && isObject(event.message) && !fromSubagent) {
      if (typeof event.refused_message_id === 'string') safetyStops++;
      for (const block of objects(event.message.content)) {
        if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
        const call = callsById.get(block.tool_use_id);
        if (call)
          call.result = { isError: block.is_error === true, text: toolResultText(block.content) };
      }
    } else if (event.type === 'result') {
      result = sessionResult(event);
      safetyStops = Math.max(safetyStops, numberOrNull(event.safety_stops) ?? 0);
    }
  }

  return {
    sessionId: stringOrNull(init?.session_id),
    model: stringOrNull(init?.model),
    claudeCodeVersion: stringOrNull(init?.claude_code_version),
    apiKeySource: stringOrNull(init?.apiKeySource),
    permissionMode: stringOrNull(init?.permissionMode),
    tools: strings(init?.tools),
    // An entry without the fields it needs is skipped, never read as the text `undefined`.
    mcpServers: objects(init?.mcp_servers).flatMap(({ name, status }) =>
      typeof name === 'string' && typeof status === 'string' ? [{ name, status }] : [],
    ),
    mcpServerErrors: objects(init?.mcp_server_errors).flatMap(({ name, type, message }) =>
      typeof name === 'string' && typeof type === 'string' && typeof message === 'string'
        ? [{ name, type, message }]
        : [],
    ),
    plugins: objects(init?.plugins).flatMap((plugin) => {
      const label = stringOrNull(plugin.source) ?? stringOrNull(plugin.name);
      return label === null ? [] : [label];
    }),
    skills: strings(init?.skills),
    servedModels,
    toolCalls,
    permissionDenials,
    assistantTurns,
    finalText,
    // A refusal shows in the stop reason; when the final event gives none, the main agent's last
    // message does.
    result: result?.stopReason === null ? { ...result, stopReason: lastStopReason } : result,
    rateLimits,
    apiRetries,
    invalidLines,
    syntheticMessages,
    refusals,
    safetyStops,
  };
}

function tally(names: Iterable<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}

/** How many times the main agent called each tool, by its name. */
export function callsByTool(transcript: Transcript): Record<string, number> {
  return tally(transcript.toolCalls.map((call) => call.name));
}

/** How many times the main agent called the tools of each MCP server. */
export function callsByServer(transcript: Transcript): Record<string, number> {
  return tally(transcript.toolCalls.flatMap((call) => (call.server === null ? [] : [call.server])));
}

/**
 * How many calls of each tool the permission rules denied during the session, by tool name, so
 * that a run's row holds no path and no command; the raw events keep what each call asked for.
 */
export function denialsByTool(transcript: Transcript): Record<string, number> {
  return tally(transcript.permissionDenials.map((entry) => entry.toolName ?? 'unknown'));
}

/** The use of one window of the subscription's limits, with its renewal as a date. */
export interface WindowUse {
  readonly utilization: number;
  readonly resetsAt: string;
}

/** The use of the subscription's two limits that a run reports. */
export interface UsageLimits {
  readonly fiveHour: WindowUse | null;
  readonly weekly: WindowUse | null;
}

function windowUse(window: LimitWindow | null): WindowUse | null {
  const utilization = window?.utilization ?? null;
  const resetsAt = window?.resetsAt ?? null;
  if (utilization === null || resetsAt === null) return null;
  return { utilization, resetsAt: new Date(resetsAt * 1_000).toISOString() };
}

/** The use of the subscription's limits in the run's last report of it, or null with none. */
export function usageLimits(transcript: Transcript): UsageLimits | null {
  const report = transcript.rateLimits.at(-1);
  if (report === undefined) return null;
  return { fiveHour: windowUse(report.fiveHour), weekly: windowUse(report.sevenDay) };
}
