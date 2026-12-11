// The files of one run in its folder (ADR 0014, sections 1 and 3). The settings, the environment
// and the adapter all name them, so they are defined once, here.

import { join } from 'node:path';

/** The files and folders that a run keeps in its folder. */
export interface RunFiles {
  /** The agent's events, one JSON object per line, with any credential redacted. */
  readonly events: string;
  readonly stderr: string;
  readonly settings: string;
  readonly mcpConfig: string;
  /** The agent's configuration folder, empty when the run starts. */
  readonly configDir: string;
  /**
   * npm's cache and its user settings for the agent's own `npm` commands: inside the run, since
   * the sandbox denies reads in the home folder, where npm keeps both by default.
   */
  readonly npmCache: string;
  readonly npmUserConfig: string;
}

/** The files of the run whose folder is `runDir`. */
export function runFiles(runDir: string): RunFiles {
  return {
    events: join(runDir, 'events.jsonl'),
    stderr: join(runDir, 'stderr.txt'),
    settings: join(runDir, 'settings.json'),
    mcpConfig: join(runDir, 'mcp.json'),
    configDir: join(runDir, 'claude-config'),
    npmCache: join(runDir, 'npm-cache'),
    npmUserConfig: join(runDir, 'npmrc'),
  };
}

/**
 * The folder of a run's configuration where Claude Code saves a tool result too large to return
 * inline, which the agent must be able to read (rea-lab opened it from its study 3).
 */
export const toolResultsFolder = (configDir: string): string => join(configDir, 'projects');
