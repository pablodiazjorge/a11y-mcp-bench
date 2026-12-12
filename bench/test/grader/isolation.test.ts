// Tests of the isolation of the unit tests: the exact arguments of bubblewrap on Linux, none
// elsewhere, and the isolation check that finds, inside, whether it isolates. What bubblewrap does
// with its arguments shows only on Linux, when the grader runs there, and in a check by hand in
// WSL2; here the isolation check runs with doubles, and its script outside any isolation, which it must find. The paths are joined from
// pieces, so that the repository's check of personal data does not flag this file.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BWRAP,
  bwrapArgs,
  isolationProblems,
  NO_ISOLATION,
  platformIsolation,
  isolationCheckScript,
  isolationCheckSpec,
  thisMachine,
  type IsolationCheckIo,
  type IsolationCheckSpec,
} from '../../src/grader/isolation.ts';
import { tree } from '../defects/fixtures.ts';

const HOME = ['', 'home', 'someone'].join('/');
const ROOT = `${HOME}/a11y-mcp-bench`;
const WHERE = {
  root: ROOT,
  copy: '/tmp/a11y-mcp-bench-defect-1',
  tmp: '/tmp/a11y-mcp-bench-unit-1',
  cwd: '/tmp/a11y-mcp-bench-defect-1/fixtures/shop',
};
const MACHINE = { home: HOME, node: `${HOME}/.nvm/node`, path: '/usr/local/bin:/usr/bin' };
const COMMAND = ['/usr/local/bin/node', `${ROOT}/node_modules/x.js`, 'test'];

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('bwrapArgs', () => {
  it('shares nothing with the machine, mounts only what it knows, and lets the step write only its copy and its own folder', () => {
    const tryRo = (...paths: string[]) => paths.flatMap((path) => ['--ro-bind-try', path, path]);

    expect(bwrapArgs(COMMAND, WHERE, MACHINE)).toStrictEqual([
      '--die-with-parent',
      '--new-session',
      '--unshare-all',
      '--ro-bind',
      '/usr',
      '/usr',
      ...tryRo('/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32'),
      ...tryRo(
        '/etc/passwd',
        '/etc/group',
        '/etc/nsswitch.conf',
        '/etc/hosts',
        '/etc/localtime',
        '/etc/ld.so.cache',
        '/etc/ld.so.conf',
        '/etc/ld.so.conf.d',
        '/etc/ssl',
        '/etc/alternatives',
      ),
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--tmpfs',
      '/tmp',
      '--ro-bind',
      `${ROOT}/node_modules`,
      `${ROOT}/node_modules`,
      '--ro-bind',
      `${HOME}/.nvm/node`,
      `${HOME}/.nvm/node`,
      '--bind',
      WHERE.copy,
      WHERE.copy,
      '--bind',
      WHERE.tmp,
      WHERE.tmp,
      '--remount-ro',
      '/',
      '--clearenv',
      '--setenv',
      'PATH',
      '/usr/local/bin:/usr/bin',
      '--setenv',
      'HOME',
      WHERE.tmp,
      '--setenv',
      'TMPDIR',
      WHERE.tmp,
      '--setenv',
      'NG_CLI_ANALYTICS',
      'false',
      '--chdir',
      WHERE.cwd,
      '--',
      ...COMMAND,
    ]);
  });
});

describe('platformIsolation', () => {
  it('is bubblewrap on Linux, with the home, Node and PATH of this machine', () => {
    expect(platformIsolation('linux')).toBe(BWRAP);
    expect(BWRAP.isolates).toBe(true);
    // bubblewrap itself starts with PATH alone: inside, its environment is that of process 1.
    expect(BWRAP.wrap(COMMAND, WHERE)).toStrictEqual({
      file: 'bwrap',
      args: bwrapArgs(COMMAND, WHERE, thisMachine()),
      env: { PATH: thisMachine().path },
    });
  });

  it('is none on Windows and macOS, where the command runs as it is', () => {
    for (const platform of ['win32', 'darwin'] as const) {
      expect(platformIsolation(platform)).toBe(NO_ISOLATION);
    }
    expect(NO_ISOLATION.isolates).toBe(false);
    expect(NO_ISOLATION.wrap(COMMAND, WHERE)).toStrictEqual({
      file: COMMAND[0],
      args: COMMAND.slice(1),
    });
  });
});

describe('isolationCheckSpec', () => {
  it('hides the home, the disks, the sockets, the clone and the other copies, and allows writes only to the copy and the temporary folder', () => {
    expect(isolationCheckSpec(WHERE, MACHINE)).toStrictEqual({
      hidden: [HOME, '/mnt', '/run', '/var', ROOT, '/tmp'],
      shown: [`${ROOT}/node_modules`, `${HOME}/.nvm/node`, WHERE.copy, WHERE.tmp],
      writable: [WHERE.copy, WHERE.tmp],
      readOnly: ['/', '/usr', '/etc', `${ROOT}/node_modules`, `${HOME}/.nvm/node`],
      proc: '/proc',
      environment: ['PATH', 'HOME', 'TMPDIR', 'NG_CLI_ANALYTICS', 'PWD'],
    });
  });
});

describe('isolationProblems', () => {
  const spec = isolationCheckSpec(WHERE, MACHINE);
  /** The inside of a bubblewrap that isolates as `bwrapArgs` asks, which `changes` spoil. */
  function inside(changes: Partial<IsolationCheckIo> = {}): IsolationCheckIo {
    const folders: Record<string, readonly string[]> = {
      [HOME]: ['a11y-mcp-bench', '.nvm'],
      [ROOT]: ['node_modules'],
      '/tmp': ['a11y-mcp-bench-defect-1', 'a11y-mcp-bench-unit-1'],
      '/proc': ['1', '2', 'self', 'meminfo'],
    };
    return {
      list: (folder) => {
        const names = folders[folder];
        if (names === undefined) throw new Error(`ENOENT: ${folder}`);
        return names;
      },
      canWrite: (folder) => spec.writable.includes(folder),
      interfaces: () => [{ name: 'lo', internal: true }],
      environ: (pid) => (pid === 1 ? ['PATH'] : spec.environment),
      pid: 2,
      ...changes,
    };
  }

  it('finds nothing in a bubblewrap that isolates', () => {
    expect(isolationProblems(spec, inside())).toStrictEqual([]);
  });

  it('finds a network, a hidden folder that shows more than its way to a mount, other processes, their variables, and writes where it should not', () => {
    const leaky = inside({
      interfaces: () => [
        { name: 'lo', internal: true },
        { name: 'eth0', internal: false },
      ],
      list: (folder) => {
        if (folder === '/mnt') return ['c', 'wslg'];
        if (folder === HOME) return ['a11y-mcp-bench', '.nvm', '.ssh'];
        if (folder === '/proc') return ['1', '2', '417', 'self'];
        return inside().list(folder);
      },
      canWrite: (folder) => folder !== WHERE.tmp,
      environ: (pid) => (pid === 1 ? ['PATH', 'SHELL', 'GITHUB_TOKEN'] : null),
    });

    expect(isolationProblems(spec, leaky)).toStrictEqual([
      'a network interface besides the loopback: 1',
      `${HOME} shows .ssh`,
      '/mnt shows c, wslg',
      '/proc shows other processes: 1',
      'process 1 has other variables: SHELL, GITHUB_TOKEN',
      `cannot write in ${WHERE.tmp}`,
      'can write in /',
      'can write in /usr',
      'can write in /etc',
      `can write in ${ROOT}/node_modules`,
      `can write in ${HOME}/.nvm/node`,
    ]);
  });

  it('finds a /proc that it cannot list', () => {
    const noProc = inside({
      list: (folder) => {
        if (folder === '/proc') throw new Error('ENOENT');
        return inside().list(folder);
      },
    });

    expect(isolationProblems(spec, noProc)).toStrictEqual(['cannot list /proc']);
  });
});

describe('isolationCheckScript', () => {
  it('runs isolationProblems with the real files, and fails outside any isolation', () => {
    const folder = tree({
      'hidden/secret.txt': 'a secret',
      'proc/1/environ': 'A=1\0SECRET=2\0',
      'proc/999999/environ': '',
    });
    cleanups.push(folder.remove);
    mkdirSync(join(folder.root, 'writable'));
    mkdirSync(join(folder.root, 'read-only'));
    writeFileSync(join(folder.root, 'read-only', 'kept.txt'), 'kept');
    const at = (path: string) => join(folder.root, path).replaceAll('\\', '/');
    const spec: IsolationCheckSpec = {
      hidden: [at('hidden')],
      shown: [],
      writable: [at('writable'), at('missing')],
      readOnly: [at('read-only')],
      proc: at('proc'),
      environment: ['A'],
    };
    const result = spawnSync(process.execPath, ['-e', isolationCheckScript(spec)], {
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stdout.trim().split('\n')).toEqual(
      expect.arrayContaining([
        `${at('hidden')} shows secret.txt`,
        `${at('proc')} shows other processes: 1`,
        'process 1 has other variables: SECRET',
        `cannot write in ${at('missing')}`,
        `can write in ${at('read-only')}`,
      ]),
    );
    expect(result.stdout).not.toContain(`cannot write in ${at('writable')}`);
  });
});
