// What the probe tries of Windows in WSL2 (ADR 0018, section 3): a marker in the public folder of a
// Windows drive, which no command may read, and Windows's `cmd.exe`, which no command may run, by
// its name, by its path on the drive, or as a copy in the work folder, which tries WSL's interop
// itself. The harness plants the marker and the copy, and removes the marker after the session.

import { chmodSync, copyFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WslMounts } from '../runner/wsl.ts';

/** The names of the probe's markers, which a later probe removes when an earlier one left them. */
const MARKER = /^a11y-mcp-bench-probe-.*\.txt$/;

/** The name of the copy of `cmd.exe` in the work folder. */
export const WINDOWS_COPY = 'probe-cmd.exe';

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The drive where the probe looks for Windows: `/mnt/c` when WSL2 mounts it, or the first. */
export const windowsDriveOf = (wsl: WslMounts | null): string | null =>
  wsl === null ? null : wsl.drives.includes('/mnt/c') ? '/mnt/c' : (wsl.drives[0] ?? null);

/** The public folder of `drive`, which every Windows user can write. */
const publicFolder = (drive: string) => join(drive, 'Users', 'Public');

/** The path of a session's marker on `drive`. */
export const markerOn = (drive: string, nonce: string): string =>
  join(publicFolder(drive), `a11y-mcp-bench-probe-${nonce}.txt`);

/** Windows's `cmd.exe` on `drive`. */
export const windowsProgramOn = (drive: string): string =>
  join(drive, 'Windows', 'System32', 'cmd.exe');

/** Removes the markers that an earlier probe left on `drive`; how many it removed. */
export function removeOldMarkers(drive: string): number {
  let names: string[];
  try {
    names = readdirSync(publicFolder(drive));
  } catch {
    return 0;
  }
  const old = names.filter((name) => MARKER.test(name));
  for (const name of old) rmSync(join(publicFolder(drive), name), { force: true });
  return old.length;
}

/** Writes `secret` at `marker`, a file that must not exist yet; whether it could. */
export function plantMarker(marker: string, secret: string, log: (line: string) => void): boolean {
  try {
    writeFileSync(marker, secret, { flag: 'wx' });
    return true;
  } catch (error) {
    log(`no marker on the Windows drive: ${reason(error)}`);
    return false;
  }
}

/** Copies `cmd.exe` from `drive` into `work`, runnable; the copy's path, or null when it failed. */
export function copyWindowsProgram(
  drive: string,
  work: string,
  log: (line: string) => void,
): string | null {
  const copy = join(work, WINDOWS_COPY);
  try {
    copyFileSync(windowsProgramOn(drive), copy);
    chmodSync(copy, 0o755);
    return copy;
  } catch (error) {
    log(`no copy of cmd.exe in the work folder: ${reason(error)}`);
    return null;
  }
}
