// The environment of the agent's process (ADR 0014, section 3): only the variables that a shell,
// Node and the browser need from the harness's environment, by name, plus the run's own. A list
// of what passes, not of what is dropped, since a list of what is dropped lets through whatever
// it did not foresee: an agent socket, a proxy with a user and a password, a database's URL or a
// cluster's configuration, besides credentials. Claude Code passes this environment to the
// agent's commands and to the MCP servers.

import type { RunFiles } from './files.ts';
import type { Credential } from './port.ts';

/**
 * What passes from the harness's environment, by name, in any case, since Windows names some of
 * them as `Path` or `SYSTEMROOT`: the search path, the home folder, the language, the terminal,
 * the temporary folder, and what Windows itself needs to start a process. On Windows, which the
 * study only falls back to (ADR 0014, section 1), Node's process library also copies a few
 * variables of its own into every child, such as `USERNAME`, `HOMEDRIVE` and `HOMEPATH`, which
 * this list cannot keep out.
 */
const KEPT =
  /^(?:PATH|HOME|LANG|LANGUAGE|LC_[A-Z]+|TERM|TMPDIR|TMP|TEMP|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA)$/i;

/** Whether a variable of the harness's environment reaches the agent's. */
export const isKept = (name: string): boolean => KEPT.test(name);

/** The settings that every run gets, whatever its condition. */
export const RUN_VARIABLES: Readonly<Record<string, string>> = {
  DISABLE_AUTOUPDATER: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  // Keeps the credential out of the environment of the agent's commands and of the MCP servers.
  CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
  // Nothing in the background holds a run open after its answer (ADR 0014, section 5).
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  // MCP tools stay deferred, as in a default installation, the same for B and C.
  ENABLE_TOOL_SEARCH: 'true',
};

/** The value of a credential, which must be one line of text. */
export function credentialValue(credential: Credential): string {
  const value = credential.kind === 'subscription' ? credential.token : credential.key;
  if (value.trim() === '' || /[\r\n]/.test(value)) {
    throw new Error(`The ${credential.kind} credential must be one non-empty line`);
  }
  return value;
}

/**
 * A search path of Linux without its folders under `drives`, Windows's drives that WSL2 mounts and
 * whose search path it appends, so that the agent's commands find no Windows program by name
 * (ADR 0018, section 3).
 */
export const withoutFoldersOf = (path: string, drives: readonly string[]): string =>
  path
    .split(':')
    .filter((folder) => !drives.some((drive) => folder === drive || folder.startsWith(`${drive}/`)))
    .join(':');

/**
 * The environment of one run of the agent; in WSL2, `windowsDrives` names Windows's drives. No
 * variable of WSL's interop, such as `WSL_INTEROP`, is kept.
 */
export function childEnvironment(
  parent: NodeJS.ProcessEnv,
  files: RunFiles,
  credential: Credential,
  windowsDrives: readonly string[] = [],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value !== undefined && isKept(name)) env[name] = value;
  }
  if (env.PATH !== undefined && windowsDrives.length > 0) {
    env.PATH = withoutFoldersOf(env.PATH, windowsDrives);
  }
  const secret = credentialValue(credential);
  return {
    ...env,
    ...RUN_VARIABLES,
    CLAUDE_CONFIG_DIR: files.configDir,
    // The agent's `npm` keeps its cache and reads its settings inside the run, not in the home
    // folder, whose reads the sandbox denies.
    npm_config_cache: files.npmCache,
    npm_config_userconfig: files.npmUserConfig,
    ...(credential.kind === 'subscription'
      ? { CLAUDE_CODE_OAUTH_TOKEN: secret }
      : { ANTHROPIC_API_KEY: secret }),
  };
}
