// The inputs of the study's lock that are in git, and the configuration that the runner makes from
// them and the inputs outside git, which only it knows: where Claude Code, Chromium and the app's
// install lie, and which Node it runs on.

import { configSchema, type Entry, type LockConfig } from './lock.ts';

/** An entry in git. */
export type GitEntry = Extract<Entry, { readonly where: 'git' }>;
/** An entry outside git, or a value: what the runner adds. */
export type RunnerEntry = Exclude<Entry, { readonly where: 'git' }>;

const file = (name: string, path: string): GitEntry => ({ name, kind: 'file', where: 'git', path });
const folder = (name: string, path: string): GitEntry => ({
  name,
  kind: 'folder',
  where: 'git',
  path,
});

/**
 * The inputs in git, by path from the root (ADR 0016, decision 1): what decides a run and its
 * grade. The ground truth already holds the hashes of the patches, the defects' own tests and the
 * hidden suite, and its folders are here too, so that a reader sees each by its name. The study's
 * settings file joins them in `lockConfig`, since its name depends on the study.
 */
export const GIT_ENTRIES: readonly GitEntry[] = [
  file('ground-truth', 'fixtures/defects/ground-truth.json'),
  file('tool-contract', 'packages/wcag-evidence-mcp/tools.contract.json'),
  folder('defects', 'fixtures/defects'),
  folder('app', 'fixtures/shop'),
  folder('hidden-suite', 'fixtures/shop-e2e'),
  // The harness: the statement's template, the conditions, the run settings, the grader, the
  // runner and the rest of its code.
  folder('harness', 'bench/src'),
  file('runner-command', 'bench/scripts/study.ts'),
  // The two files of `scripts` that the harness imports.
  file('static-server', 'scripts/static-server.ts'),
  file('browser-lookup', 'scripts/lighthouse.ts'),
  folder('server-b', 'packages/wcag-evidence-mcp'),
  // The manifests, with the override of a dependency of C, the lockfile and npm's settings.
  file('manifest', 'package.json'),
  file('bench-manifest', 'bench/package.json'),
  file('lockfile', 'package-lock.json'),
  file('npm-settings', '.npmrc'),
];

/**
 * The configuration of the lock: the inputs in git, the study's settings file at `settings` when
 * given, and `outside`, those that the runner adds. Throws when two inputs have the same name.
 */
export function lockConfig(outside: readonly RunnerEntry[], settings?: string): LockConfig {
  const study = settings === undefined ? [] : [file('study-settings', settings)];
  return configSchema.parse({ entries: [...GIT_ENTRIES, ...study, ...outside] });
}
