// The isolation of the steps of grading that run the agent's code in Node: the unit tests, which
// import the app's components under jsdom. The build and the lint read that code without running
// it, and the files that they read as configuration are put back (`agent-diff.ts`).
//
// On Linux, where the study runs, the unit tests run in bubblewrap (`bwrap`), as unprivileged
// namespaces allow it. It mounts only what it knows the step needs, and nothing else exists inside:
// the system's programs and libraries and a few files of `/etc`, read-only; Node and the clone's
// installed packages, read-only; the unit tests' copy and a temporary folder of their own,
// writable. No network, no other process, and no environment but what the step needs. An
// isolation check finds all this inside bubblewrap before the unit tests run. Elsewhere, on Windows or macOS,
// they run with no isolation: a limit that `THREAT_MODEL.md` states.

import { homedir } from 'node:os';
import { dirname, posix } from 'node:path';

/** Where an isolated step runs: the repository, the copy that it may write, and its own folders. */
export interface Isolated {
  /** The root of the repository's clone, hidden but for its installed packages. */
  readonly root: string;
  /** The copy that the step may write, the only one. */
  readonly copy: string;
  /** A temporary folder of the step's own, which it may write, as its home too. */
  readonly tmp: string;
  /** The folder where the command starts. */
  readonly cwd: string;
}

/** A command as it runs: its file and arguments, with the isolation around it. */
export interface Command {
  readonly file: string;
  readonly args: readonly string[];
  /**
   * The whole environment of the process that runs `file`, when it must not inherit the grader's;
   * absent, it does.
   */
  readonly env?: Readonly<Record<string, string>>;
}

/** An isolation: whether it isolates, and how it wraps a command given as its file and arguments. */
export interface Isolation {
  readonly isolates: boolean;
  readonly wrap: (command: readonly string[], where: Isolated) => Command;
}

/** What `bwrapArgs` needs from this machine, beyond where the step runs. */
export interface Machine {
  /** The home folder, which does not exist inside. */
  readonly home: string;
  /** The folder of the Node that runs the step, with its `bin`: it may lie in a home. */
  readonly node: string;
  /** The `PATH` that the step gets. */
  readonly path: string;
}

/** The system's folders of programs and libraries, read-only; those that do not exist are skipped. */
const SYSTEM = ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32'];

/**
 * The files of `/etc` that Node and its libraries read: the users and groups, the names of hosts,
 * the time zone, the dynamic linker's cache and configuration, the certificates and Debian's
 * alternatives. Those that do not exist are skipped; the rest of `/etc` does not exist inside.
 */
const ETC = [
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
];

/**
 * The arguments of `bwrap` around `command`. Order matters: a later mount covers an earlier one, and
 * the root, an empty `tmpfs` that bubblewrap makes, is made read-only once every mount is in place.
 * - `--unshare-all`: no network, the loopback aside, and no other process: a fresh `/proc` shows
 *   only the step's own, so that it cannot read another's environment or reach the machine's files
 *   through `/proc/<pid>/root`; `--die-with-parent` and `--new-session`, so that the step ends with
 *   the grader and cannot write to its terminal;
 * - read-only, only `/usr`, the other folders of programs and libraries, the files of `/etc` above,
 *   the clone's installed packages, which the copy links to, and the Node that runs the step;
 *   nothing else of the machine exists inside, such as the home folder, the rest of the clone,
 *   `/mnt` with the disks of Windows in WSL2, the sockets of `/run`, or the other copies;
 * - writable, only the copy and the temporary folder, and `/dev` and `/tmp`, two `tmpfs` of the
 *   step's own, empty, which go away with it: a tool may write to `/tmp` without asking `TMPDIR`;
 * - no environment but `PATH`, a home and a temporary folder in that folder, and no analytics of
 *   the Angular CLI, so that a token of the machine does not reach the agent's code.
 */
export function bwrapArgs(command: readonly string[], where: Isolated, machine: Machine): string[] {
  // bubblewrap runs on Linux, where a path has `/`.
  const packages = posix.join(where.root, 'node_modules');
  return [
    '--die-with-parent',
    '--new-session',
    '--unshare-all',
    '--ro-bind',
    '/usr',
    '/usr',
    ...[...SYSTEM, ...ETC].flatMap((path) => ['--ro-bind-try', path, path]),
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    '--ro-bind',
    packages,
    packages,
    '--ro-bind',
    machine.node,
    machine.node,
    '--bind',
    where.copy,
    where.copy,
    '--bind',
    where.tmp,
    where.tmp,
    '--remount-ro',
    '/',
    '--clearenv',
    '--setenv',
    'PATH',
    machine.path,
    '--setenv',
    'HOME',
    where.tmp,
    '--setenv',
    'TMPDIR',
    where.tmp,
    '--setenv',
    'NG_CLI_ANALYTICS',
    'false',
    '--chdir',
    where.cwd,
    '--',
    ...command,
  ];
}

/** This machine, as `bwrapArgs` needs it: Node's folder is the one above its `bin`. */
export function thisMachine(): Machine {
  return {
    home: homedir(),
    node: dirname(dirname(process.execPath)),
    path: process.env.PATH ?? '/usr/bin:/bin',
  };
}

/**
 * Bubblewrap around a command, on Linux. bubblewrap itself starts with `PATH` alone: inside, it is
 * process 1, whose `/proc/1/environ` the step can read, and `--clearenv` clears only the step's
 * environment. Observed on 2026-12-09 in WSL2 (Ubuntu 24.04, bubblewrap 0.9.0): started with the
 * grader's environment, `/proc/1/environ` showed it, the home folder and the user's name included.
 */
export const BWRAP: Isolation = {
  isolates: true,
  wrap: (command, where) => {
    const machine = thisMachine();
    return { file: 'bwrap', args: bwrapArgs(command, where, machine), env: { PATH: machine.path } };
  },
};

/** No isolation, where bubblewrap does not exist: on Windows and macOS. */
export const NO_ISOLATION: Isolation = {
  isolates: false,
  wrap: ([file = '', ...args]) => ({ file, args }),
};

/** The isolation of this platform: bubblewrap on Linux, none elsewhere. */
export function platformIsolation(platform: NodeJS.Platform = process.platform): Isolation {
  return platform === 'linux' ? BWRAP : NO_ISOLATION;
}

/** What the isolation check checks, as paths of the inside. */
export interface IsolationCheckSpec {
  /** Folders that hold nothing but the way to a shown folder, or do not exist. */
  readonly hidden: readonly string[];
  /** The folders mounted inside, which a hidden folder may lead to. */
  readonly shown: readonly string[];
  /** Folders where the step must write. */
  readonly writable: readonly string[];
  /** Folders where it must not. */
  readonly readOnly: readonly string[];
  /** Where the processes are listed. */
  readonly proc: string;
  /** The names of the variables that a process inside may have, bubblewrap's own included. */
  readonly environment: readonly string[];
}

/** What the isolation check reads of the inside: the real one in the script, doubles in the tests. */
export interface IsolationCheckIo {
  readonly list: (folder: string) => readonly string[];
  readonly canWrite: (folder: string) => boolean;
  readonly interfaces: () => readonly { readonly name?: string; readonly internal: boolean }[];
  /** The names of the variables of a process, or null when they cannot be read. */
  readonly environ: (pid: number) => readonly string[] | null;
  readonly pid: number;
}

/**
 * What the isolation check of `spec` finds wrong inside, as plain lines; none when the inside is
 * isolated. The script of the check holds this function's own source, so it uses nothing but its arguments.
 */
export function isolationProblems(spec: IsolationCheckSpec, io: IsolationCheckIo): string[] {
  const problems: string[] = [];
  const external = io.interfaces().filter((found) => !found.internal);
  if (external.length > 0) {
    problems.push(`a network interface besides the loopback: ${String(external.length)}`);
  }
  for (const hidden of spec.hidden) {
    let names: readonly string[];
    try {
      names = io.list(hidden);
    } catch {
      continue;
    }
    const prefix = hidden.endsWith('/') ? hidden : `${hidden}/`;
    const ways = spec.shown
      .filter((shown) => shown.startsWith(prefix))
      .map((shown) => shown.slice(prefix.length).split('/')[0]);
    const extra = names.filter((name) => !ways.includes(name));
    if (extra.length > 0) problems.push(`${hidden} shows ${extra.join(', ')}`);
  }
  let pids: number[] | null = null;
  try {
    pids = io
      .list(spec.proc)
      .filter((name) => /^\d+$/.test(name))
      .map(Number);
  } catch {
    problems.push(`cannot list ${spec.proc}`);
  }
  if (pids !== null) {
    const others = pids.filter((pid) => pid !== 1 && pid !== io.pid);
    if (others.length > 0) {
      problems.push(`${spec.proc} shows other processes: ${String(others.length)}`);
    }
    // The names only: a value could be a token, which the log must not show.
    for (const pid of pids) {
      const names = io.environ(pid) ?? [];
      const extra = names.filter((name) => !spec.environment.includes(name));
      if (extra.length > 0) {
        problems.push(`process ${String(pid)} has other variables: ${extra.join(', ')}`);
      }
    }
  }
  for (const folder of spec.writable) {
    if (!io.canWrite(folder)) problems.push(`cannot write in ${folder}`);
  }
  for (const folder of spec.readOnly) {
    if (io.canWrite(folder)) problems.push(`can write in ${folder}`);
  }
  return problems;
}

/** What the isolation check checks for a step at `where` on `machine`. */
export function isolationCheckSpec(where: Isolated, machine: Machine): IsolationCheckSpec {
  const packages = posix.join(where.root, 'node_modules');
  return {
    hidden: [machine.home, '/mnt', '/run', '/var', where.root, posix.dirname(where.copy)],
    shown: [packages, machine.node, where.copy, where.tmp],
    writable: [where.copy, where.tmp],
    readOnly: ['/', '/usr', '/etc', packages, machine.node],
    proc: '/proc',
    // What the step gets, and the `PWD` that `--chdir` sets.
    environment: ['PATH', 'HOME', 'TMPDIR', 'NG_CLI_ANALYTICS', 'PWD'],
  };
}

/**
 * The script of the isolation check, for `node -e`: `isolationProblems` with the real file system, network
 * and process, which prints what it finds wrong and exits with 1 when it finds anything.
 */
export function isolationCheckScript(spec: IsolationCheckSpec): string {
  return [
    "const fs = require('node:fs');",
    "const os = require('node:os');",
    'const io = {',
    '  list: (folder) => fs.readdirSync(folder),',
    '  canWrite: (folder) => {',
    "    const file = folder + '/.isolation-check-' + String(process.pid);",
    '    try {',
    "      fs.writeFileSync(file, '');",
    '      fs.rmSync(file);',
    '      return true;',
    '    } catch {',
    '      return false;',
    '    }',
    '  },',
    '  interfaces: () => Object.values(os.networkInterfaces()).flat(),',
    '  environ: (pid) => {',
    '    try {',
    `      const text = fs.readFileSync(${JSON.stringify(spec.proc)} + '/' + String(pid) + '/environ', 'utf8');`,
    "      return text.split('\\0').filter(Boolean).map((entry) => entry.split('=')[0]);",
    '    } catch {',
    '      return null;',
    '    }',
    '  },',
    '  pid: process.pid,',
    '};',
    `const problems = (${isolationProblems.toString()})(${JSON.stringify(spec)}, io);`,
    "if (problems.length > 0) console.log(problems.join('\\n'));",
    'process.exitCode = problems.length > 0 ? 1 : 0;',
  ].join('\n');
}
