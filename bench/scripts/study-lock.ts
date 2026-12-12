// The commands of the study lock. `npm run study-lock` at the root runs this file:
// - `write --config <file>`: writes the lock of the inputs that the configuration names, with
//   those in git as they are committed, before the lock file itself is committed with the
//   preregistration;
// - `check --config <file>`: what the runner checks before the first run of a study and whenever
//   it resumes: that the checkout is the preregistration's, and that the inputs are those of the
//   lock; it names what differs.
// `--pilot` uses the pilot's lock file, and skips the preregistration; `--lock <file>` names
// another lock file. Paths are from the root.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBeforeRun, LOCK_FILES } from '../src/study/before-run.ts';
import { gitAt, type Git } from '../src/study/git.ts';
import { readConfig, writeLock, type Mode } from '../src/study/lock.ts';
import {
  GITHUB_REPOSITORY,
  githubUrls,
  lsRemote,
  type ReadRemote,
} from '../src/study/preregistration.ts';

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** What the commands need from the outside, so that tests can give their own. */
export interface Context {
  readonly root: string;
  readonly print: (line: string) => void;
  readonly git: (root: string) => Git;
  readonly readRemote: ReadRemote;
  readonly remoteUrls: readonly string[];
}

export const REAL: Context = {
  root: ROOT,
  print: (line) => {
    console.log(line);
  },
  git: (root) => gitAt(root),
  readRemote: lsRemote,
  remoteUrls: githubUrls(GITHUB_REPOSITORY),
};

const USAGE =
  'usage: npm run study-lock -- write | check --config <file> [--pilot] [--lock <file>]';

/** The options after the command; throws the usage on anything else. */
function options(args: readonly string[]): { config: string; mode: Mode; lockFile?: string } {
  let config: string | undefined;
  let lockFile: string | undefined;
  let mode: Mode = 'study';
  for (let at = 0; at < args.length; at++) {
    const arg = args[at];
    if (arg === '--pilot') mode = 'pilot';
    else if (arg === '--config' && args[at + 1] !== undefined) config = args[++at];
    else if (arg === '--lock' && args[at + 1] !== undefined) lockFile = args[++at];
    else throw new Error(USAGE);
  }
  if (config === undefined) throw new Error(USAGE);
  return { config, mode, ...(lockFile === undefined ? {} : { lockFile }) };
}

/** Runs one command; returns the exit code. */
export function main(args: readonly string[], context: Context = REAL): number {
  const [command, ...rest] = args;
  if (command !== 'write' && command !== 'check') throw new Error(USAGE);
  const { config: configFile, mode, lockFile = LOCK_FILES[mode] } = options(rest);
  const config = readConfig(resolve(context.root, configFile));
  const git = context.git(context.root);
  if (command === 'write') {
    const checkout = { root: context.root, git };
    const lock = writeLock(config, checkout, mode, resolve(context.root, lockFile));
    context.print(`wrote the ${mode} lock of ${String(lock.inputs.length)} inputs to ${lockFile}`);
    return 0;
  }
  const result = checkBeforeRun({
    root: context.root,
    mode,
    config,
    lockFile,
    git,
    readRemote: context.readRemote,
    remoteUrls: context.remoteUrls,
  });
  if (result.ok) {
    context.print(
      `the ${mode} may run: ${mode === 'study' ? "the checkout is the preregistration's, and " : ''}the inputs are those of ${lockFile} (SHA-256 ${result.lockSha256})`,
    );
    return 0;
  }
  for (const { check, message } of result.refusals) context.print(`${check}: ${message}`);
  const count = result.refusals.length;
  context.print(`the ${mode} may not run: ${String(count)} refusal${count === 1 ? '' : 's'}`);
  return 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
