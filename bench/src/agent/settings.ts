// The settings file of a run, which the adapter passes to Claude Code with `--settings` (ADR 0014,
// sections 1 and 2). Print mode ignores the permission rules in the settings of a folder that
// Claude Code does not trust, so the run's rules travel in this file, as in rea-lab.
//
// The keys follow the index of Claude Code's settings reference, read on 2026-12-08; the probe
// before the pilot checks that each one holds in print mode (ADR 0014, section 8).

import { isAbsolute } from 'node:path';
import { toolResultsFolder, type RunFiles } from './files.ts';

/** The built-in tools of the agent, the same in every condition (ADR 0014, section 2). */
export const AGENT_TOOLS: readonly string[] = [
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'Bash',
  'ToolSearch',
];

/**
 * The commands that the agent may run without asking: the app's scripts and the Angular CLI's
 * build, tests and lint. A trailing ` *` lets a rule match the command with or without
 * arguments. Read-only commands need no rule, and in print mode the mode `default` denies everything
 * else (ADR 0018).
 */
export const APP_COMMANDS: readonly string[] = [
  'npm run build *',
  'npm test *',
  'npm run test *',
  'npm run lint *',
  'npm run typecheck *',
  'npm run ci *',
  'npx ng build *',
  'npx ng test *',
  'npx ng lint *',
];

/** What the sandbox keeps the agent's commands from reading, beyond the network it closes. */
export interface SandboxPolicy {
  /**
   * Folders whose reads are denied, as absolute paths or under `~/`: the home folder, `/mnt` and,
   * in WSL2, each Windows drive mounted there.
   */
  readonly denyRead: readonly string[];
}

/** What a run's settings are built from. */
export interface SettingsInput {
  /** The agent's work folder, its current folder. */
  readonly workDir: string;
  /** The files of the run (`runFiles`). */
  readonly files: RunFiles;
  /** Other folders that the agent may read, such as the one where C writes its reports. */
  readonly readable?: readonly string[];
  /** The sandbox of the agent's commands, or null where it cannot run (native Windows). */
  readonly sandbox: SandboxPolicy | null;
  readonly commands?: readonly string[];
  /**
   * The MCP servers of the run's condition, by their name in its MCP configuration: each is allowed
   * whole, since no rule allows an MCP tool otherwise (ADR 0018, section 2).
   */
  readonly servers?: readonly string[];
}

/** The settings file of a run, as Claude Code reads it. */
export interface RunSettings {
  readonly permissions: {
    readonly allow: readonly string[];
    readonly deny: readonly string[];
    readonly additionalDirectories: readonly string[];
    /** Only with no sandbox, as on Windows, where it is what closes the agent's commands. */
    readonly blockReadsOutsideWorkingDirectories?: true;
  };
  readonly autoMemoryEnabled: false;
  readonly switchModelsOnFlag: true;
  readonly autoContinueAtUsageLimit: false;
  readonly sandbox?: {
    readonly enabled: true;
    readonly failIfUnavailable: true;
    readonly allowUnsandboxedCommands: false;
    readonly autoAllowBashIfSandboxed: false;
    readonly network: {
      readonly allowedDomains: readonly string[];
      readonly strictAllowlist: true;
    };
    readonly filesystem: {
      readonly denyRead: readonly string[];
      readonly allowRead: readonly string[];
      readonly allowWrite: readonly string[];
    };
  };
}

function absolute(paths: readonly string[], what: string): void {
  for (const path of paths) {
    if (!isAbsolute(path)) throw new Error(`${what} must be an absolute path, not ${path}`);
  }
}

/** The settings of one run, for its folders and its sandbox. */
export function runSettings(input: SettingsInput): RunSettings {
  const { files } = input;
  const readable = input.readable ?? [];
  absolute(
    [input.workDir, files.configDir, files.npmCache, files.npmUserConfig],
    'A folder of the run',
  );
  absolute(readable, 'A readable folder');
  const servers = input.servers ?? [];
  for (const server of servers) {
    if (!/^[A-Za-z0-9_-]+$/.test(server)) throw new Error(`Not a server's name: ${server}`);
  }
  if (input.sandbox !== null) {
    for (const path of input.sandbox.denyRead) {
      if (!isAbsolute(path) && !path.startsWith('~/')) {
        throw new Error(
          `A folder that the sandbox denies must be absolute or under ~/, not ${path}`,
        );
      }
    }
  }
  const results = toolResultsFolder(files.configDir);
  const settings: RunSettings = {
    permissions: {
      // `./` is the agent's current folder, its work folder.
      allow: [
        ...(input.commands ?? APP_COMMANDS).map((command) => `Bash(${command})`),
        'Edit(./**)',
        'Write(./**)',
        ...servers.map((server) => `mcp__${server}`),
      ],
      deny: ['Edit(./node_modules/**)', 'Write(./node_modules/**)'],
      // Readable without a prompt; edits there still need a rule, and there is none. A read of the
      // file tools anywhere else asks for a permission, which print mode denies; the agent's
      // commands meet the sandbox's `denyRead` (ADR 0018, section 1). With no sandbox, the block on
      // reads outside the working folders is what closes the commands, so it stays.
      additionalDirectories: [results, ...readable],
      ...(input.sandbox === null ? { blockReadsOutsideWorkingDirectories: true as const } : {}),
    },
    autoMemoryEnabled: false,
    // ADR 0014 lets another model answer a request that a safety classifier flags, and the run's
    // row marks it; set here so that it does not depend on the default of Claude Code's version.
    switchModelsOnFlag: true,
    // At the subscription's usage limit the session ends instead of waiting inside the run, so
    // that the cut is a failure of the usage limit (ADR 0015) and not a run out of time.
    autoContinueAtUsageLimit: false,
  };
  if (input.sandbox === null) return settings;
  return {
    ...settings,
    sandbox: {
      enabled: true,
      // The sandbox runs nothing unsandboxed when it cannot start, unless told to fail.
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      // A command that the sandbox runs still needs a rule of `Bash`, whatever the default of
      // Claude Code's version; the probe checks it with a command that has none.
      autoAllowBashIfSandboxed: false,
      network: { allowedDomains: [], strictAllowlist: true },
      filesystem: {
        denyRead: [...input.sandbox.denyRead],
        allowRead: [input.workDir, results, files.npmCache, files.npmUserConfig, ...readable],
        // The work folder is writable already; npm's cache is the one other place it writes.
        allowWrite: [files.npmCache],
      },
    },
  };
}
