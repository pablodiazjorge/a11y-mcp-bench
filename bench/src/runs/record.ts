// The record of one run: what the harness keeps of one attempt of the agent at one task under one
// condition, as one line of a study's results file (`store.ts`). It is the contract between the
// parts of the harness: the adapter fills in the agent's session, the grader the grade and the
// runner the rest, and the report reads nothing else. What a part could not read is null, never a
// guess, so that a run with no result or no grade still has its record.
//
// Adapted from the record that `bench/run.ts` of rea-lab, by the same author, appends to its
// results file, under the MIT license:
// https://github.com/pablodiazjorge/rea-lab/blob/dc8459f10183e306bc04a0aae2bcbb418e9ede55/bench/run.ts
// What changed:
// - a zod schema checks every record, which rea-lab wrote as a plain object and read unchecked;
// - names in camelCase, with the agent's session and the grade in fields of their own;
// - an infrastructure failure has one of four types, where rea-lab only said whether there was one,
//   and the schema ties it to what the session shows: a session with no `init` event, or that
//   loaded a server outside its condition, cannot pass for a run of the agent;
// - the limit that a run reached is its time or its cost, where rea-lab kept only a timeout, and a
//   refusal is read from the session's stop reason, with no field of its own;
// - new fields: the stratum, the attempt, the place in the shuffled order, the versions of Node,
//   Chromium and the MCP servers, the models that answered and their usage, the retries of the
//   API, the usage of the subscription's limits, the marks for a review of isolation and the grade
//   by parts;
// - no field of free text holds a path, since the records are published;
// - the fields of rea-lab's own tasks, such as the answer and its evidence, are gone.

import * as z from 'zod';
import { defectId, STRATA } from '../defects/schema.ts';

/**
 * The conditions of a study (ADR 0001): A with no MCP server, B with this project's, C with a
 * third party's.
 */
export const CONDITIONS = ['A', 'B', 'C'] as const;

export type Condition = (typeof CONDITIONS)[number];

/**
 * The MCP server of each condition, by its name in the configuration that the harness writes for
 * each run. The session's `init` event lists the servers by these names, and Claude Code names a
 * server's tools `mcp__<name>__<tool>`.
 */
export const CONDITION_SERVERS = {
  A: null,
  B: 'wcag-evidence-mcp',
  C: 'mcp-accessibility-scanner',
} as const satisfies Record<Condition, string | null>;

/** A run of a study, or of a pilot, whose runs never enter an analysis (ADR 0002, rule 5). */
export const MODES = ['study', 'pilot'] as const;

/**
 * The four types of infrastructure failure: a run that failed because of its environment, not
 * because of the agent, which the runner repeats or grades again. Any other failure, such as a
 * timeout, a fix that does not build or an error of an MCP tool, counts as not fixed.
 * - `before-agent`: the agent could not begin the task, because the copy does not match its
 *   digest, the app does not answer, or the session's `init` event shows an MCP server that is not
 *   connected or anything that the condition does not include;
 * - `session`: the session failed before its first tool call, with no `init` event, no `result`
 *   event, or an error result and no tool call;
 * - `usage-limit`: the subscription's usage limit cut the run, at any point;
 * - `grader`: the grader failed, for example because the clean app fails its hidden suite or
 *   Chromium does not start; the run is graded again from its saved diff.
 */
export const INFRASTRUCTURE_FAILURES = [
  'before-agent',
  'session',
  'usage-limit',
  'grader',
] as const;

/**
 * How a part of the grade ended: `not-run` when it could not run, such as the hidden suite of an
 * app that does not build.
 */
export const PART_RESULTS = ['passed', 'failed', 'not-run'] as const;

/** Claude Code's levels of effort: how much the model reasons at each step. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** The limits of a run: its wall time and its equivalent cost. */
export const LIMITS = ['time', 'cost'] as const;

/**
 * What a check of isolation found for a person to review: a path outside the run's folder, a
 * command, or an access to the network.
 */
export const ISOLATION_FLAGS = ['path', 'command', 'network'] as const;

/** The SHA-256 of no bytes, the hash of the diff of a change that could not be read. */
export const NO_BYTES_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const count = z.int().nonnegative();
const version = z.string().regex(/^\d+(\.\d+)+$/, 'a version such as `2.1.332`');
const name = z.string().min(1);

/**
 * A local path that a published text must not hold: a backslash, a drive letter, a home folder as
 * `~/`, a `file:` URL, or a path of two or more folders that starts with `/`. An address with a
 * host, such as `http://127.0.0.1:4321/cart`, and a single route, such as `/checkout`, pass.
 */
const LOCAL_PATH =
  /\\|(?<![A-Za-z0-9])[A-Za-z]:\/|(?:^|[\s"'`(=,;[{])~\/|file:\/\/|(?:^|[\s"'`(=,;[{])\/[^\s/]+\//;

/**
 * A model's full id, such as `claude-sonnet-5-5` or `claude-opus-4-5-20251101`: never an alias,
 * such as `sonnet`, `default` or one that ends in `latest`, since an alias can change what it
 * names. The adapter checks the model that it asks for with the same expression.
 */
export const MODEL_ID = /^(?!.*-latest(?:-|$))claude-(?=[a-z0-9-]*\d)[a-z0-9]+(-[a-z0-9]+)*$/;

/** Text that the harness writes in its own words, with no local path. */
const harnessText = name.refine(
  (text) => !LOCAL_PATH.test(text),
  'words of the harness, with no local path, since the records are published',
);

/** A path from the agent's folder, with `/`, that stays inside it: the records are published. */
const relativePath = z
  .string()
  .regex(
    /^(?![a-zA-Z]:|\/)(?!(?:[^/]*\/)*\.\.(?:\/|$))[^\\]+$/,
    'a relative path with `/` and no `..`, such as `src/app/app.ts`',
  );

/** Tokens as Claude Code counts them: cache writes and reads apart from the rest of the input. */
const tokens = z.strictObject({
  inputTokens: count,
  outputTokens: count,
  cacheCreationInputTokens: count,
  cacheReadInputTokens: count,
});

/** The usage of one of the subscription's limits that a run reports. */
const limitWindow = z.strictObject({
  /** The share of the limit used, as Claude Code reports it: 0.05 is 5% of the limit. */
  utilization: z.number().nonnegative(),
  /** When the limit renews. */
  resetsAt: z.iso.datetime(),
});

/** The session's `result` event, which Claude Code writes when the session ends. */
const sessionResult = z.strictObject({
  /**
   * `success` or an error subtype, such as `error_max_budget_usd`; null when the event gives none,
   * as the adapter reads it.
   */
  subtype: name.nullable(),
  isError: z.boolean(),
  /**
   * Why the session ended, such as `completed` or `api_error`: a failed session can still report
   * `success`.
   */
  terminalReason: name.nullable(),
  /** Why the model's last message stopped, such as `end_turn`; `refusal` if the model refused. */
  stopReason: name.nullable(),
  /** How many of the model's responses its safety classifier cut off. */
  safetyStops: count,
  turns: count.nullable(),
  durationMs: count.nullable(),
  durationApiMs: count.nullable(),
  /**
   * The equivalent cost: what Claude Code computes at list price. With the subscription, no money
   * is spent.
   */
  costUsd: z.number().nonnegative().nullable(),
  /** The tokens of the main loop. */
  usage: tokens.nullable(),
  /**
   * Tokens and cost by model, with subagents and compaction: every model that answered. The cost is
   * null when the event does not give it.
   */
  modelUsage: z.record(
    name,
    z.strictObject({ ...tokens.shape, costUsd: z.number().nonnegative().nullable() }),
  ),
});

/** What the agent's session did, as the adapter reads it from Claude Code's output. */
const agentSession = z.strictObject({
  /** From the start of the agent's process to its end, without preparing the copy or grading. */
  wallMs: count,
  /** Null when the process did not exit by itself, such as when the harness cut it. */
  exitCode: z.int().nullable(),
  /**
   * The limit that the run reached, or null: `time` when the harness cut it, with its whole process
   * tree, and `cost` when Claude Code stopped it at its budget.
   */
  limit: z.enum(LIMITS).nullable(),
  /**
   * Each MCP server with its status at the session's start, such as `connected`; null with no
   * `init` event.
   */
  mcpServers: z.array(z.strictObject({ name, status: name })).nullable(),
  /** The models named in the agent's messages, in the order of their first use. */
  servedModels: z.array(name),
  /** Calls by tool name. A tool of an MCP server is named `mcp__<server>__<tool>`. */
  toolCalls: z.record(name, count),
  /**
   * The calls that the permission rules denied, by tool name, counted from the session's events,
   * so that a session with no `result` event keeps them. The run's raw events hold what each call
   * asked for, so that the record holds no path and no command.
   */
  permissionDenials: z.record(name, count),
  /** The retries of a call to the API, by the category of their error, such as `rate_limit`. */
  apiRetries: z.record(name, count),
  /**
   * What a person reviews by hand, each by its event's index in the run's raw events, from 0, where
   * the path or the command is; the record holds neither.
   */
  isolationFlags: z.array(z.strictObject({ kind: z.enum(ISOLATION_FLAGS), event: count })),
  /** The usage of the subscription's limits that the run reports, when it reports it. */
  usageLimits: z
    .strictObject({
      /** The status of the last report, such as `allowed` or `allowed_warning`, if it gives one. */
      status: name.nullable(),
      fiveHour: limitWindow.nullable(),
      weekly: limitWindow.nullable(),
    })
    .nullable(),
  /** Null when the session wrote no `result` event, such as when the harness cut it. */
  result: sessionResult.nullable(),
});

type AgentSession = z.infer<typeof agentSession>;

const part = z.enum(PART_RESULTS);

/**
 * The grade of the agent's change (ADR 0002, rule 3), made from outside the agent's folder. The
 * grader puts back the unit tests and the configuration that the agent changed, and runs the
 * hidden tests, the build, the unit tests and the lint on the result.
 */
const runGrade = z
  .strictObject({
    /**
     * Whether the task counts as fixed: every part passed, the run had no infrastructure failure,
     * reached no limit, and the model did not end it with a refusal. A run that reached a limit or
     * ended with a refusal counts as not fixed, whatever its parts say.
     */
    fixed: z.boolean(),
    parts: z.strictObject({
      /**
       * The hidden tests that the defect makes fail (ADR 0011), from the hidden suite or from the
       * defect's own test: they pass after the change.
       */
      expectedFailures: part,
      /** The rest of the hidden suite, which checks for regressions: it still passes. */
      regressions: part,
      build: part,
      unitTests: part,
      lint: part,
    }),
    /**
     * The files that the agent changed and the grader put back before grading: the unit tests,
     * `package.json`, `angular.json` and the configuration of TypeScript and of the lint.
     */
    restored: z.array(relativePath),
    /** The files that the agent changed outside `src/`. */
    outsideSrc: z.array(relativePath),
    /** The SHA-256 of the agent's diff, saved and published so that anyone can grade it again. */
    diffSha256: z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 in lowercase hexadecimal'),
    /**
     * Present when git could not read the agent's change, as when the agent made a repository of its
     * own inside the app: the run counts as not fixed, with no part run and the hash of no bytes,
     * its app is saved and published in place of the diff, and a person reviews it by hand.
     */
    unreadable: z.literal(true).optional(),
  })
  .refine(({ fixed, parts }) => !fixed || Object.values(parts).every((p) => p === 'passed'), {
    path: ['fixed'],
    message: 'a task is fixed only if every part passed',
  })
  .refine(
    ({ unreadable, fixed, parts, diffSha256 }) =>
      unreadable === undefined ||
      (!fixed &&
        Object.values(parts).every((p) => p === 'not-run') &&
        diffSha256 === NO_BYTES_SHA256),
    {
      path: ['unreadable'],
      message: 'a change that could not be read is not fixed, runs no part and has no diff',
    },
  );

type Issue = (path: (string | number)[], message: string) => void;

/** Something that a session shows outside its condition, by where the row holds it. */
export interface ConditionProblem {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

/**
 * The servers and the MCP tools of a session must be those of its condition, all connected: a
 * session that loaded anything else is a failure before the agent, not a run of the condition.
 * `servers` is null with no `init` event. The row's rule and the runner's check of a session
 * (`conditions/isolation.ts`) both use it, so that a run that the runner lets through is a row
 * that the schema takes.
 */
export function conditionProblems(
  condition: Condition,
  servers: readonly { readonly name: string; readonly status: string }[] | null,
  calledTools: readonly string[],
): ConditionProblem[] {
  const server = CONDITION_SERVERS[condition];
  const problems: ConditionProblem[] = [];
  if (servers !== null) {
    const names = servers.map((loaded) => loaded.name);
    if (names.length !== (server === null ? 0 : 1) || (server !== null && names[0] !== server)) {
      problems.push({
        path: ['agent', 'mcpServers'],
        message: `condition ${condition} loads ${server ?? 'no MCP server'}, not ${names.join(', ') || 'none'}`,
      });
    }
    servers.forEach((loaded, index) => {
      if (loaded.status !== 'connected') {
        problems.push({
          path: ['agent', 'mcpServers', index, 'status'],
          message: `${loaded.name} did not connect`,
        });
      }
    });
  }
  for (const tool of new Set(calledTools)) {
    const own = server !== null && tool.startsWith(`mcp__${server}__`);
    if (tool.startsWith('mcp__') && !own) {
      problems.push({
        path: ['agent', 'toolCalls', tool],
        message: `condition ${condition} has no tool ${tool}`,
      });
    }
  }
  return problems;
}

function checkCondition(condition: Condition, agent: AgentSession, issue: Issue): void {
  const calls = Object.keys(agent.toolCalls);
  for (const { path, message } of conditionProblems(condition, agent.mcpServers, calls)) {
    issue([...path], message);
  }
}

/** The record of one run. */
export const runRecordSchema = z
  .strictObject({
    /** The version of this format. */
    format: z.literal(1),
    /** The study or the pilot that the run belongs to, such as `study-1`. */
    study: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase words joined by hyphens'),
    mode: z.enum(MODES),
    /** The task, by the id of the defect that it seeds. */
    task: defectId,
    stratum: z.enum(STRATA),
    condition: z.enum(CONDITIONS),
    /** Which of the task's runs under its condition this is, from 1. */
    repetition: z.int().min(1),
    /** Which attempt at this repetition this is, from 1: an infrastructure failure is repeated. */
    attempt: z.int().min(1),
    /** The seed of the runs' shuffled order (ADR 0002, rule 2), and the run's place in it. */
    order: z.strictObject({ seed: z.int().nonnegative(), position: z.int().min(1) }),
    /** The versions that the study pins. */
    versions: z.strictObject({
      claudeCode: version,
      /** The model asked for (`MODEL_ID`). */
      model: z
        .string()
        .regex(MODEL_ID, 'a full model id, such as `claude-sonnet-5-5`, not an alias'),
      effort: z.enum(EFFORTS),
      node: version,
      chromium: version,
      /**
       * Each MCP server of the study, by its name: this project's with its package version and the
       * short hash of the commit that it is built from, such as `0.1.0+7f4ea92`, and one from npm
       * with its version, such as `6.0.0`.
       */
      mcpServers: z.record(
        name,
        z
          .string()
          .regex(
            /^\d+(\.\d+)+(\+[0-9a-f]{7,40})?$/,
            'a version such as `6.0.0`, or `0.1.0+7f4ea92` for a build from a commit',
          ),
      ),
    }),
    /** When the attempt started. */
    startedAt: z.iso.datetime(),
    /**
     * The SHA-256 of the lock file that the study or the pilot was checked against when the runner
     * started (ADR 0016), so that a reader can tell which inputs the run had.
     */
    lockSha256: z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 in lowercase hexadecimal'),
    /** Null when the agent did not start. */
    agent: agentSession.nullable(),
    infrastructureFailure: z
      .strictObject({ type: z.enum(INFRASTRUCTURE_FAILURES), detail: harnessText })
      .nullable(),
    /** Null when the run was not graded. */
    grade: runGrade.nullable(),
  })
  .superRefine(({ condition, agent, infrastructureFailure, grade }, context) => {
    const issue: Issue = (path, message) => {
      context.addIssue({ code: 'custom', path, message });
    };
    const failure = infrastructureFailure?.type;
    // A failure before the agent can also come after the session started, when its `init` event
    // shows a server that is not connected, so it may or may not leave a session.
    if (agent === null && failure !== 'before-agent') {
      issue(['agent'], 'only a failure before the agent leaves a run with no session');
    }
    if (agent !== null && failure === undefined) {
      if (agent.mcpServers === null) {
        issue(['infrastructureFailure'], 'a session with no `init` event is a failure');
      } else if (agent.result === null && agent.limit !== 'time') {
        issue(
          ['infrastructureFailure'],
          'a session with no `result` event that the time limit did not cut is a failure',
        );
      }
    }
    if (agent !== null && failure !== 'before-agent') checkCondition(condition, agent, issue);
    if (grade !== null && failure !== undefined && failure !== 'usage-limit') {
      issue(['grade'], `a run with a failure of type \`${failure}\` has no grade`);
    }
    if (grade === null && failure === undefined) {
      issue(['grade'], 'a run with no infrastructure failure is graded');
    }
    if (grade?.fixed !== true) return;
    if (failure !== undefined) {
      issue(['grade', 'fixed'], 'a run with an infrastructure failure counts as not fixed');
    }
    if (agent !== null && agent.limit !== null) {
      issue(['grade', 'fixed'], `a run that reached its ${agent.limit} limit counts as not fixed`);
    }
    if (agent?.result?.stopReason === 'refusal') {
      issue(['grade', 'fixed'], 'a run that ended with a refusal counts as not fixed');
    }
  });

export type RunRecord = z.infer<typeof runRecordSchema>;

/**
 * The key of a run in its results file: its study, task, condition and repetition. A later record
 * with the same key, such as a new attempt or a new grade, replaces the earlier one.
 */
export function runKey(
  record: Pick<RunRecord, 'study' | 'task' | 'condition' | 'repetition'>,
): string {
  return `${record.study}/${record.task}/${record.condition}/${String(record.repetition)}`;
}
