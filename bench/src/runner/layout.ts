// Where the runner keeps a study's outputs, outside the checkout (ADR 0016) and in a folder that
// the agent's sandbox denies (ADR 0015, section 3): the results file, the agents' diffs, the
// pilot's lock file, the app's install and one folder per attempt. No folder that the agent sees
// names its task: an attempt's folder is named by its place in the order and its attempt.

import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { RunRecord } from '../runs/record.ts';

/** The file that marks a folder as one that the runner made, and so may remove. */
export const RUN_MARKER = '.runner-attempt';

/** The folders and files of a study's outputs under `outputs`. */
export interface Layout {
  readonly outputs: string;
  readonly results: string;
  readonly log: string;
  readonly install: string;
  readonly pilotLock: string;
  /** Where the events of an attempt that a crash left with no row are kept. */
  readonly orphans: string;
  /** The folder of one attempt, by the run's place in the order and the attempt. */
  readonly attempt: (position: number, attempt: number) => string;
  /** The saved diff of one attempt, by the run's key, which the agent never sees. */
  readonly diff: (row: Pick<RunRecord, 'task' | 'condition' | 'repetition' | 'attempt'>) => string;
  /** The app of an attempt whose change git could not read, saved next to where its diff would be. */
  readonly app: (row: Pick<RunRecord, 'task' | 'condition' | 'repetition' | 'attempt'>) => string;
}

export function layout(outputs: string): Layout {
  return {
    outputs,
    results: join(outputs, 'results.jsonl'),
    log: join(outputs, 'runner.log'),
    install: join(outputs, 'install'),
    pilotLock: join(outputs, 'pilot.lock.json'),
    orphans: join(outputs, 'orphans'),
    attempt: (position, attempt) =>
      join(outputs, 'runs', `${String(position).padStart(4, '0')}-${String(attempt)}`),
    diff: ({ task, condition, repetition, attempt }) =>
      join(outputs, 'diffs', task, `${condition}-${String(repetition)}-${String(attempt)}.diff`),
    app: ({ task, condition, repetition, attempt }) =>
      join(outputs, 'diffs', task, `${condition}-${String(repetition)}-${String(attempt)}.app`),
  };
}

/** Throws unless `folder`, when it exists, is one that the runner made. */
function requireMarker(folder: string): void {
  if (existsSync(folder) && !existsSync(join(folder, RUN_MARKER))) {
    throw new Error(`${folder} is not a folder of the runner, so it removes nothing there`);
  }
}

/**
 * A new, empty folder for an attempt at `folder`, with the runner's mark. A folder left by an
 * attempt that did not end, as after a crash, is removed first.
 */
export function freshAttemptFolder(folder: string): void {
  requireMarker(folder);
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, RUN_MARKER), 'A folder of one attempt of the runner.\n');
}

/**
 * Removes what an attempt no longer needs, its copy of the app with its installed packages and the
 * served build, and keeps its events, its settings and the snapshot of the seeded app.
 */
export function cleanAttemptFolder(
  folder: string,
  parts: readonly string[] = ['work', 'build'],
): void {
  requireMarker(folder);
  if (!existsSync(folder)) return;
  for (const part of parts) {
    rmSync(join(folder, part), { recursive: true, force: true, maxRetries: 3 });
  }
}

/**
 * Moves the events of the attempt in `folder` to a new folder under `orphans`, named after the
 * attempt's folder, and returns it. Nothing is removed.
 */
export function setAside(folder: string, files: readonly string[], orphans: string): string {
  let kept = join(orphans, basename(folder));
  for (let copy = 2; existsSync(kept); copy += 1) {
    kept = join(orphans, `${basename(folder)}-${String(copy)}`);
  }
  mkdirSync(kept, { recursive: true });
  for (const file of files) {
    if (existsSync(file)) renameSync(file, join(kept, basename(file)));
  }
  return kept;
}

/** The attempt folders under `outputs` that hold `name`, such as a pending row. */
export function attemptFoldersWith(outputs: string, name: string): string[] {
  const runs = join(outputs, 'runs');
  if (!existsSync(runs)) return [];
  return readdirSync(runs)
    .sort()
    .map((entry) => join(runs, entry))
    .filter((folder) => existsSync(join(folder, name)));
}
