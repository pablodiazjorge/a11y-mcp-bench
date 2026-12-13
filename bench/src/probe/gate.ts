// The gate of the pilot and of the study on the probe (ADR 0014, section 8): the runner starts only
// after a probe that passed with the same settings file, the same Claude Code, the same commit of
// the checkout and on the same platform, whose result the probe writes to `result.json` in its
// folder of the outputs. On Windows, the fallback of ADR 0014, the probe runs in its Windows mode,
// and only a probe in that mode lets a run start there; on Linux, only a full probe does.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The probe's folder in a study's outputs, and its result there. */
export const probeFolder = (outputs: string): string => join(outputs, 'probe');
export const probeResult = (outputs: string): string => join(probeFolder(outputs), 'result.json');

/** The SHA-256 of a settings file's bytes, which the probe's result holds. */
export const settingsSha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** How a probe runs: in full, or without what needs the sandbox, on Windows. */
export type ProbeMode = 'full' | 'windows';

export const probeMode = (platform: NodeJS.Platform): ProbeMode =>
  platform === 'win32' ? 'windows' : 'full';

/** What a probe ran with, and what a run must start with to rely on it. */
export interface ProbeTarget {
  readonly settingsSha256: string;
  readonly claudeCode: string;
  /** The commit of the checkout, so that a change of the code asks for a new probe. */
  readonly head: string;
  readonly platform: NodeJS.Platform;
}

/** What the gate reads of the probe's result. */
export interface ProbeStamp extends ProbeTarget {
  readonly passed: boolean;
  readonly mode: ProbeMode;
}

/**
 * Why a study whose outputs are in `outputs` may not start with `target`, or null when a probe
 * passed there with the same target, in the mode of its platform.
 */
export function probeRefusal(outputs: string, target: ProbeTarget): string | null {
  const file = probeResult(outputs);
  const run = 'run `npm run study -- probe` with the same options first';
  if (!existsSync(file)) return `no probe has run for these outputs: ${run}`;
  let stamp: Partial<ProbeStamp>;
  try {
    stamp = JSON.parse(readFileSync(file, 'utf8')) as Partial<ProbeStamp>;
  } catch {
    return `${file} cannot be read: ${run}`;
  }
  if (stamp.passed !== true) return `the last probe did not pass: see its report, then ${run}`;
  if (stamp.settingsSha256 !== target.settingsSha256) {
    return `the settings file changed since the probe: ${run}`;
  }
  if (stamp.claudeCode !== target.claudeCode) {
    return `the probe ran with Claude Code ${String(stamp.claudeCode)}, not ${target.claudeCode}: ${run}`;
  }
  if (stamp.head !== target.head) {
    return `the code changed since the probe, which ran on commit ${String(stamp.head)}: ${run}`;
  }
  if (stamp.platform !== target.platform || stamp.mode !== probeMode(target.platform)) {
    return `the probe ran on ${String(stamp.platform)} in its ${String(stamp.mode)} mode, not on ${target.platform}: ${run}`;
  }
  return null;
}
