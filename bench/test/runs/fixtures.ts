// What the tests of the run record and its store share: a valid record of each kind of run, made
// from parts that each test changes, and the problems that the schema finds in a value.

import {
  CONDITION_SERVERS,
  runRecordSchema,
  type Condition,
  type RunRecord,
} from '../../src/runs/record.ts';

type Session = NonNullable<RunRecord['agent']>;
type Grade = NonNullable<RunRecord['grade']>;

/** A tool of each condition's server. */
const SERVER_TOOL = { A: null, B: 'audit_route', C: 'scan_page' } as const;

/** The `result` event of a session that ended by itself, with `changes`. */
export function sessionResult(
  changes: Partial<NonNullable<Session['result']>> = {},
): NonNullable<Session['result']> {
  return {
    subtype: 'success',
    isError: false,
    terminalReason: 'completed',
    stopReason: 'end_turn',
    safetyStops: 0,
    turns: 24,
    durationMs: 181_200,
    durationApiMs: 140_500,
    costUsd: 0.42,
    usage: {
      inputTokens: 40,
      outputTokens: 6_100,
      cacheCreationInputTokens: 52_000,
      cacheReadInputTokens: 910_000,
    },
    modelUsage: {
      'claude-sonnet-5-5': {
        inputTokens: 40,
        outputTokens: 6_100,
        cacheCreationInputTokens: 52_000,
        cacheReadInputTokens: 910_000,
        costUsd: 0.42,
      },
    },
    ...changes,
  };
}

/**
 * A session of `condition` that ended by itself, with its server connected and used when it has
 * one, with `changes`.
 */
export function session(changes: Partial<Session> = {}, condition: Condition = 'B'): Session {
  const server = CONDITION_SERVERS[condition];
  const tool = SERVER_TOOL[condition];
  return {
    wallMs: 183_000,
    exitCode: 0,
    limit: null,
    mcpServers: server === null ? [] : [{ name: server, status: 'connected' }],
    servedModels: ['claude-sonnet-5-5'],
    toolCalls: {
      Read: 9,
      Edit: 2,
      Bash: 4,
      ToolSearch: 1,
      ...(server === null || tool === null ? {} : { [`mcp__${server}__${tool}`]: 3 }),
    },
    permissionDenials: { Bash: 1 },
    apiRetries: {},
    isolationFlags: [],
    usageLimits: {
      status: 'allowed',
      fiveHour: { utilization: 0.05, resetsAt: '2026-12-09T15:00:00Z' },
      weekly: { utilization: 0.31, resetsAt: '2026-12-10T22:00:00Z' },
    },
    result: sessionResult(),
    ...changes,
  };
}

/** The grade of a change that fixed the task, with `changes`. */
export function grade(changes: Partial<Grade> = {}): Grade {
  return {
    fixed: true,
    parts: {
      expectedFailures: 'passed',
      regressions: 'passed',
      build: 'passed',
      unitTests: 'passed',
      lint: 'passed',
    },
    restored: [],
    outsideSrc: [],
    diffSha256: 'a'.repeat(64),
    ...changes,
  };
}

/** The record of a graded run of a study, by default under condition B, with `changes`. */
export function record(changes: Partial<RunRecord> = {}): RunRecord {
  const condition = changes.condition ?? 'B';
  return {
    format: 1,
    study: 'study-1',
    mode: 'study',
    task: 'example-description-contrast',
    stratum: 'axe-core',
    condition,
    repetition: 1,
    attempt: 1,
    order: { seed: 1209, position: 7 },
    versions: {
      claudeCode: '2.1.332',
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      node: '26.1.0',
      chromium: '140.0.7339.16',
      mcpServers: { 'wcag-evidence-mcp': '0.1.0+7f4ea92', 'mcp-accessibility-scanner': '6.0.0' },
    },
    startedAt: '2026-12-09T10:00:00Z',
    lockSha256: 'c'.repeat(64),
    agent: session({}, condition),
    infrastructureFailure: null,
    grade: grade(),
    ...changes,
  };
}

/** The path of each problem that the schema finds in `value`, joined with dots. */
export function problems(value: unknown): string[] {
  const parsed = runRecordSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
}

/** `base` with `value` at the dotted `path`, which may name a field that does not exist. */
export function changed(path: string, value: unknown, base: RunRecord = record()): unknown {
  const copy = structuredClone(base) as unknown as Record<string, unknown>;
  const keys = path.split('.');
  const last = keys.pop() ?? '';
  let target = copy;
  for (const key of keys) target = target[key] as Record<string, unknown>;
  target[last] = value;
  return copy;
}
