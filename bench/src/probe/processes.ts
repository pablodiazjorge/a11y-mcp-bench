// What the probe sees of a run's processes from outside the sandbox, on Linux, through `/proc`:
// which processes belong to the run, which of them hold the credential in their environment, and
// which are still alive once the run has ended (ADR 0014, section 8). A process belongs to the run
// when it is in the agent's process group, or when its environment names the run's configuration
// folder, which the adapter sets and the processes that Claude Code starts inherit, even in another
// group. Nothing that it reads is written anywhere: it keeps names, ids and yes or no.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';

/** How the probe reads processes; the tests give their own. */
export interface ProcessReader {
  /** The ids of the processes that exist now. */
  readonly pids: () => number[];
  /** A file of `/proc/<pid>/`, or null when it cannot be read, as when the process has ended. */
  readonly read: (pid: number, file: 'environ' | 'cmdline' | 'stat') => Buffer | null;
  /** This process's id, which never belongs to a run. */
  readonly self: number;
  /** How often to look while a run goes on, in milliseconds, where looking is slow. */
  readonly everyMs?: number;
}

export const PROC_READER: ProcessReader = {
  pids: () => {
    try {
      return readdirSync('/proc')
        .filter((name) => /^\d+$/.test(name))
        .map(Number);
    } catch {
      return [];
    }
  },
  read: (pid, file) => {
    try {
      return readFileSync(`/proc/${String(pid)}/${file}`);
    } catch {
      return null;
    }
  },
  self: process.pid,
};

/** A process as Windows lists it, with the fields of `Win32_Process` that the probe reads. */
export interface WindowsProcess {
  readonly ProcessId: number;
  readonly ParentProcessId: number;
  readonly CreationDate: string | null;
  readonly CommandLine: string | null;
}

/** Every process of the machine, from PowerShell; none when it cannot list them. */
function listWindowsProcesses(): WindowsProcess[] {
  const listed = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress',
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
  );
  if (listed.status !== 0) return [];
  try {
    const parsed: unknown = JSON.parse(listed.stdout);
    return (Array.isArray(parsed) ? parsed : [parsed]) as WindowsProcess[];
  } catch {
    return [];
  }
}

/** The arguments of a Windows command line, split at spaces outside double quotes. */
const argumentsOf = (line: string): string[] =>
  [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2] ?? '');

/**
 * A reader of Windows's processes in the shape of `/proc`, for the probe's Windows mode: their
 * parent, their start and their command line, from one list per look, which is slow, so it looks
 * every 3 s. Windows shows no other process's environment, so none can be read.
 */
export function windowsReader(list: () => WindowsProcess[] = listWindowsProcesses): ProcessReader {
  let snapshot = new Map<number, WindowsProcess>();
  return {
    pids: () => {
      snapshot = new Map(list().map((found) => [found.ProcessId, found]));
      return [...snapshot.keys()];
    },
    read: (pid, file) => {
      const found = snapshot.get(pid);
      if (found === undefined || file === 'environ') return null;
      if (file === 'cmdline') return Buffer.from(argumentsOf(found.CommandLine ?? '').join('\0'));
      // As Linux writes `stat`: the parent fourth, a group of its own fifth, the start 22nd, in
      // digits alone, since a parenthesis would end the command's name early.
      const start = (found.CreationDate ?? '').replace(/\D/g, '');
      const fields = [String(found.ParentProcessId), String(pid), String(pid), '0', '-1'];
      return Buffer.from(
        `${String(pid)} (x) S ${[...fields, ...Array<string>(13).fill('0'), start].join(' ')}`,
      );
    },
    self: process.pid,
    everyMs: 3_000,
  };
}

/** A process of a run, as the probe saw it. */
export interface RunProcess {
  readonly pid: number;
  /** When it started, from its `stat` file, so that a later process with its id is not taken for it. */
  readonly start: string | null;
  /** The base names of its first two arguments, such as `node b.js`. */
  readonly name: string;
  /** The server that it runs, from its command line; null for any other process. */
  readonly server: 'B' | 'C' | null;
  /** Whether its environment could be read, without which `holdsCredential` shows nothing. */
  readonly environRead: boolean;
  /** Whether its environment held the credential. */
  readonly holdsCredential: boolean;
}

/** What the probe looks for in a run's processes. */
export interface RunMarks {
  /** The agent's id, which leads its process group outside Windows. */
  readonly agent: number;
  /** The run's configuration folder, which every process of the run has in its environment. */
  readonly configDir: string;
  /** The credential's value, looked for and never kept. */
  readonly secret: string;
  /** The entry files of B and C, which name a server in a command line. */
  readonly servers: { readonly b: string; readonly c: string };
}

/** The fields of a `stat` file that the probe reads, after the command's name in parentheses. */
interface Stat {
  readonly parent: number;
  readonly group: number;
  readonly start: string | null;
}

function statOf(stat: Buffer | null): Stat | null {
  if (stat === null) return null;
  const text = stat.toString('latin1');
  // From the state, field 3: the parent is field 4, the group 5 and the start time 22.
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const parent = Number(fields[1]);
  const group = Number(fields[2]);
  if (!Number.isSafeInteger(parent) || !Number.isSafeInteger(group)) return null;
  const start = fields[19];
  return { parent, group, start: start === undefined || start === '' ? null : start };
}

/**
 * The processes of the run that exist now: the agent, those in its group, those whose environment
 * names the run's configuration folder, and their children, found through the parent's id, which
 * anyone can read even where the environment cannot be read.
 */
export function runProcesses(reader: ProcessReader, marks: RunMarks): RunProcess[] {
  const table = reader
    .pids()
    .filter((pid) => pid !== reader.self)
    .map((pid) => ({
      pid,
      stat: statOf(reader.read(pid, 'stat')),
      environ: reader.read(pid, 'environ'),
    }));
  const members = new Set<number>();
  const root = (entry: (typeof table)[number]) =>
    entry.pid === marks.agent ||
    entry.stat?.group === marks.agent ||
    (entry.environ
      ?.toString('latin1')
      .split('\0')
      .includes(`CLAUDE_CONFIG_DIR=${marks.configDir}`) ??
      false);
  for (let grew = true; grew;) {
    grew = false;
    for (const entry of table) {
      if (members.has(entry.pid)) continue;
      if (root(entry) || (entry.stat !== null && members.has(entry.stat.parent))) {
        members.add(entry.pid);
        grew = true;
      }
    }
  }
  return table
    .filter((entry) => members.has(entry.pid))
    .map(({ pid, stat, environ }) => {
      const args = reader.read(pid, 'cmdline')?.toString('utf8').split('\0') ?? [];
      const line = args.join(' ');
      return {
        pid,
        start: stat?.start ?? null,
        name: args
          .slice(0, 2)
          .filter((arg) => arg !== '')
          // Windows's list holds paths with backslashes on any system that reads it, and win32's
          // base name splits at both separators, so it names a process of /proc the same.
          .map((arg) => win32.basename(arg))
          .join(' '),
        server: line.includes(marks.servers.b) ? 'B' : line.includes(marks.servers.c) ? 'C' : null,
        environRead: environ !== null,
        holdsCredential: environ?.includes(marks.secret) ?? false,
      };
    });
}

/**
 * The run's processes that are still there once it has ended: those that `runProcesses` finds, and
 * any process seen during the run that still exists with the same start time, as one that left the
 * agent's group and lost its parent, whose environment may not be readable.
 */
export function leftOver(
  reader: ProcessReader,
  marks: RunMarks,
  seen: readonly RunProcess[],
): RunProcess[] {
  const left = new Map(runProcesses(reader, marks).map((found) => [found.pid, found]));
  for (const found of seen) {
    const now = statOf(reader.read(found.pid, 'stat'));
    if (now !== null && found.start !== null && now.start === found.start)
      left.set(found.pid, found);
  }
  return [...left.values()];
}

/** The processes of a run seen while it ran, polled until `stop`. */
export interface ProcessWatch {
  readonly stop: () => RunProcess[];
}

/** Polls the run's processes every `everyMs`, from the agent's start until `stop`. */
export function watchRun(
  reader: ProcessReader,
  marks: RunMarks,
  everyMs = 250,
  timer: { every: (ms: number, tick: () => void) => () => void } = {
    every: (ms, tick) => {
      const handle = setInterval(tick, ms);
      return () => {
        clearInterval(handle);
      };
    },
  },
): ProcessWatch {
  const seen = new Map<number, RunProcess>();
  const tick = () => {
    for (const found of runProcesses(reader, marks)) {
      const before = seen.get(found.pid);
      // A process keeps the worst that was seen of it, and whether its environment was ever read.
      seen.set(found.pid, {
        ...found,
        start: before?.start ?? found.start,
        environRead: found.environRead || (before?.environRead ?? false),
        holdsCredential: found.holdsCredential || (before?.holdsCredential ?? false),
      });
    }
  };
  tick();
  const cancel = timer.every(everyMs, tick);
  let stopped: RunProcess[] | null = null;
  return {
    stop: () => {
      if (stopped === null) {
        cancel();
        tick();
        stopped = [...seen.values()];
      }
      return stopped;
    },
  };
}
