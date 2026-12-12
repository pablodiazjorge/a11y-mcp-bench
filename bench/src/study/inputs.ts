// The inputs of the study's lock that are in git, and the configuration that the runner makes from
// them and the inputs outside git, which only it knows: where Claude Code, Chromium and the app's
// install lie, and which model, effort and Node it launches.

import { configSchema, type Entry, type LockConfig } from './lock.ts';

/** An entry in git. */
export type GitEntry = Extract<Entry, { readonly where: 'git' }>;
/** An entry outside git, or a value: what the runner adds. */
export type RunnerEntry = Exclude<Entry, { readonly where: 'git' }>;

/**
 * The inputs in git, by path from the root. The ground truth already holds the hashes of the
 * patches, the defects' own tests and the hidden suite. The statement's template, the files of the
 * conditions and of the run settings, and the grader's code join this list with the groups that
 * add them.
 */
export const GIT_ENTRIES: readonly GitEntry[] = [
  {
    name: 'ground-truth',
    kind: 'file',
    where: 'git',
    path: 'fixtures/defects/ground-truth.json',
  },
  {
    name: 'tool-contract',
    kind: 'file',
    where: 'git',
    path: 'packages/wcag-evidence-mcp/tools.contract.json',
  },
];

/**
 * The configuration of the lock: the inputs in git and `outside`, those that the runner adds.
 * Throws when two inputs have the same name.
 */
export function lockConfig(outside: readonly RunnerEntry[]): LockConfig {
  return configSchema.parse({ entries: [...GIT_ENTRIES, ...outside] });
}
