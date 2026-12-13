// The agent port: what the runner asks of the agent under test, and what it gets back (ADR 0014).
// The runner depends on this contract only, so that its tests can use a fake agent. Today one
// adapter implements it, the one of Claude Code in `claude-code.ts`.

import type { EFFORTS, LIMITS } from '../runs/record.ts';
import type { RunFiles } from './files.ts';
import type { RunSettings } from './settings.ts';
import type { Transcript } from './transcript.ts';

/** The effort levels that Claude Code accepts for the models of the study, as the run's row lists them. */
export type Effort = (typeof EFFORTS)[number];

/**
 * The credential of a run, passed to the agent's process alone: the subscription's long-lived
 * token, or an API key. A run never gets both, so it cannot fall back from one to the other.
 */
export type Credential =
  | { readonly kind: 'subscription'; readonly token: string }
  | { readonly kind: 'api-key'; readonly key: string };

/** The MCP configuration of a run, as `--mcp-config` reads it; no server in condition A. */
export interface McpConfig {
  readonly mcpServers: Readonly<Record<string, unknown>>;
}

/** One run of the agent on one task under one condition. */
export interface AgentRunRequest {
  /**
   * The run's own folder, which must exist: the adapter writes the run's settings, its MCP
   * configuration, its events and the agent's configuration folder there.
   */
  readonly runDir: string;
  /**
   * Where the agent works: the copy of the app. ADR 0014 puts it inside the run's folder, beside
   * the files that the adapter writes there, which the agent cannot read.
   */
  readonly workDir: string;
  /** The task's statement, with the harness's fixed sentences. */
  readonly prompt: string;
  readonly mcpConfig: McpConfig;
  /** The run's settings file (`runSettings`), built for this run's folders. */
  readonly settings: RunSettings;
  /** The model's full id, never an alias, which changes over time. */
  readonly model: string;
  readonly effort: Effort;
  /** The built-in tools that the agent may use; MCP tools come with the servers. */
  readonly tools: readonly string[];
  /** The cap on the list-price equivalent cost of the run, in USD. */
  readonly maxBudgetUsd: number;
  /** The cap on the run's wall time, after which the whole process tree ends. */
  readonly timeoutMs: number;
  readonly credential: Credential;
  /**
   * Told the agent's process id once it starts, which outside Windows also names its process group,
   * so that a runner that crashes can end that group when it resumes.
   */
  readonly onStart?: (pid: number) => void;
}

/**
 * The caps of a run (ADR 0014, section 5), as the run's row lists them: its wall time and its
 * list-price equivalent cost.
 */
export type Limit = (typeof LIMITS)[number];

/** What one run of the agent gave. */
export interface AgentRunResult {
  /** The process's exit code; null when it did not start, or when the harness ended it. */
  readonly exitCode: number | null;
  /**
   * The cap that the run reached, or null: `time` when the harness ended its whole process tree,
   * `cost` when Claude Code stopped it at its budget. Such a run counts as not fixed.
   */
  readonly limit: Limit | null;
  readonly wallMs: number;
  /** Why the process could not start, such as a missing executable; null when it started. */
  readonly startError: string | null;
  readonly files: RunFiles;
  readonly transcript: Transcript;
  /**
   * The credential appeared in the agent's events or error output. The adapter redacts it from
   * both files before anything reads them, and the run is an isolation fault (ADR 0015).
   */
  readonly credentialLeaked: boolean;
}

/** The agent under test. */
export interface AgentPort {
  readonly run: (request: AgentRunRequest) => Promise<AgentRunResult>;
}
