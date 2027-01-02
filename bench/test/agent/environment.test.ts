import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  childEnvironment,
  credentialValue,
  isKept,
  RUN_VARIABLES,
  withoutFoldersOf,
} from '../../src/agent/environment.ts';
import { runFiles } from '../../src/agent/files.ts';

// Joined at run time, so that the repository's checks do not read these test values as secrets.
const TOKEN = ['test', 'subscription', 'token'].join('-');
const KEY = ['test', 'api', 'key'].join('-');
const files = runFiles(resolve('/runs/r1'));

describe('isKept', () => {
  it('keeps what a shell, Node and the browser need, in any case', () => {
    for (const name of [
      'PATH',
      'Path',
      'HOME',
      'LANG',
      'LC_ALL',
      'TERM',
      'TMPDIR',
      'TMP',
      'TEMP',
      'SystemRoot',
      'windir',
      'ComSpec',
      'PATHEXT',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
    ]) {
      expect(isKept(name), name).toBe(true);
    }
  });

  it('keeps nothing else: no credential, socket, proxy, database or configuration', () => {
    for (const name of [
      'CLAUDE_CODE_OAUTH_TOKEN',
      'CLAUDE_CODE_EFFORT_LEVEL',
      'ANTHROPIC_API_KEY',
      'DISABLE_MICROCOMPACT',
      'API_TIMEOUT_MS',
      'NODE_OPTIONS',
      'npm_config_cache',
      'GITHUB_TOKEN',
      'GH_TOKEN',
      'SSH_AUTH_SOCK',
      'HTTPS_PROXY',
      'https_proxy',
      'DATABASE_URL',
      'KUBECONFIG',
      'PLAYWRIGHT_MCP_EXECUTABLE_PATH',
      'PATH_EXTRA',
      'MYPATH',
      // WSL's interop with Windows, and what WSL passes between the two systems.
      'WSL_INTEROP',
      'WSLENV',
      'WSL_DISTRO_NAME',
    ]) {
      expect(isKept(name), name).toBe(false);
    }
  });
});

describe('withoutFoldersOf', () => {
  it("drops the folders under Windows's drives that WSL2 appends to the search path, and keeps the rest", () => {
    const path = [
      '/usr/local/bin',
      '/mnt/c/Windows/System32',
      '/usr/bin',
      '/mnt/c',
      '/mnt/cdrom/bin',
      '/d/Program Files/nodejs',
      '/mnt/wsl/bin',
    ].join(':');
    expect(withoutFoldersOf(path, ['/mnt/c', '/d'])).toBe(
      '/usr/local/bin:/usr/bin:/mnt/cdrom/bin:/mnt/wsl/bin',
    );
    expect(withoutFoldersOf(path, [])).toBe(path);
  });
});

describe('childEnvironment', () => {
  const parent = {
    PATH: '/usr/bin',
    HOME: '/home/runner',
    UNSET: undefined,
    TMP: undefined,
    CLAUDE_CODE_OAUTH_TOKEN: 'inherited',
    ANTHROPIC_API_KEY: 'inherited',
    HTTPS_PROXY: 'http://user:password@proxy:3128',
  };

  it('gives a run the kept variables, its own folders, the run settings and the token alone', () => {
    expect(childEnvironment(parent, files, { kind: 'subscription', token: TOKEN })).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/runner',
      ...RUN_VARIABLES,
      CLAUDE_CONFIG_DIR: files.configDir,
      npm_config_cache: files.npmCache,
      npm_config_userconfig: files.npmUserConfig,
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
    });
  });

  it("gives the agent in WSL2 a search path with no folder of Windows's drives, and nothing of its interop", () => {
    const wsl = {
      PATH: '/usr/bin:/mnt/c/Windows/System32',
      WSL_INTEROP: '/run/WSL/1_interop',
    };
    const credential = { kind: 'subscription', token: TOKEN } as const;
    const env = childEnvironment(wsl, files, credential, ['/mnt/c']);
    expect(env.PATH).toBe('/usr/bin');
    expect(env).not.toHaveProperty('WSL_INTEROP');
    // Elsewhere, with no drive, the search path stays as it is.
    expect(childEnvironment(wsl, files, credential).PATH).toBe('/usr/bin:/mnt/c/Windows/System32');
  });

  it('gives a run an API key alone, never the inherited token', () => {
    const env = childEnvironment(parent, files, { kind: 'api-key', key: KEY });
    expect(env.ANTHROPIC_API_KEY).toBe(KEY);
    expect(env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
  });

  it('sets what every run shares', () => {
    expect(RUN_VARIABLES).toEqual({
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      ENABLE_TOOL_SEARCH: 'true',
    });
  });
});

describe('credentialValue', () => {
  it('accepts one line and refuses an empty or a broken credential', () => {
    expect(credentialValue({ kind: 'subscription', token: TOKEN })).toBe(TOKEN);
    expect(credentialValue({ kind: 'api-key', key: KEY })).toBe(KEY);
    expect(() => credentialValue({ kind: 'subscription', token: '  ' })).toThrow(
      /one non-empty line/,
    );
    expect(() => credentialValue({ kind: 'api-key', key: `${KEY}\n` })).toThrow(/api-key/);
  });
});
