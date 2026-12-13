// Whether a process that a crashed runner left is still the agent of its attempt, checked before the
// runner ends it: after a restart of the machine, the id that the attempt's folder kept may name
// another process. Outside Windows the check reads `/proc`, so on a system without it, such as
// macOS, no process passes and none is ended.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runFiles } from '../agent/files.ts';

/** How the check reads a process; the tests give their own. */
export interface ProcessReader {
  readonly platform: NodeJS.Platform;
  /** The bytes of a file, or null when it cannot be read, as when the process no longer runs. */
  readonly readFile: (path: string) => Buffer | null;
  /** The command line of a process on Windows, or null when it cannot be read. */
  readonly commandLine: (pid: number) => string | null;
}

const SYSTEM: ProcessReader = {
  platform: process.platform,
  readFile: (path) => {
    try {
      return readFileSync(path);
    } catch {
      return null;
    }
  },
  commandLine: (pid) => {
    const found = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter 'ProcessId=${String(pid)}').CommandLine`,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    const line = found.status === 0 ? found.stdout.trim() : '';
    return line === '' ? null : line;
  },
};

/**
 * Whether process `pid` is the agent that Claude Code's `executable` ran for the attempt in
 * `folder`. Outside Windows: its environment names the attempt's configuration folder, which the
 * adapter sets, or its command line starts with the executable, alone or after Node. On Windows,
 * whose processes do not show their environment: its command line holds the executable and the
 * attempt's settings file.
 */
export function isAgentOf(
  pid: number,
  folder: string,
  executable: string,
  reader: ProcessReader = SYSTEM,
): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  const files = runFiles(folder);
  if (reader.platform === 'win32') {
    const line = reader.commandLine(pid);
    if (line === null) return false;
    const plain = (text: string) => text.replaceAll('/', '\\').toLowerCase();
    return plain(line).includes(plain(executable)) && plain(line).includes(plain(files.settings));
  }
  const entries = (name: string) =>
    reader
      .readFile(`/proc/${String(pid)}/${name}`)
      ?.toString('utf8')
      .split('\0') ?? [];
  if (entries('environ').includes(`CLAUDE_CONFIG_DIR=${files.configDir}`)) return true;
  return entries('cmdline').slice(0, 2).includes(executable);
}
