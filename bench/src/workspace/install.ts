// The app's installed packages for a study: installed once, outside the repository, from the
// app's own lockfile (`lockfile.ts`), and then copied into each run's folder (`builder.ts`). No
// path of the install leads back to the repository, unlike the link to the repository's packages
// that a verification's copy borrows, which would show the agent the hidden suite.
//
// `npm ci` installs exactly what the lockfile pins, checks each package against its hash, and
// runs no install script, as the repository's own install does.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as z from 'zod';
import { run } from '../defects/copy.ts';
import type { StepResult } from '../defects/verify.ts';
import { linksLeaving, newFolderOutside } from './folders.ts';
import { appLockfile } from './lockfile.ts';

/** The app's folder, from the root of the repository. */
export const APP = 'fixtures/shop';

/** Runs npm with `args` in the folder `cwd`. */
export type Npm = (args: readonly string[], cwd: string) => Promise<StepResult>;

/**
 * The arguments of the install. `--include=dev` keeps the app's tools even with `NODE_ENV` set to
 * `production`; `--prefer-offline` takes from npm's cache what the repository's install put there.
 */
export const NPM_CI = [
  'ci',
  '--ignore-scripts',
  '--include=dev',
  '--prefer-offline',
  '--no-audit',
  '--no-fund',
  '--no-update-notifier',
] as const;

/**
 * How to start npm: npm's own script, `npm-cli.js`, when `npm_execpath` names it, as `npm run`
 * and `npx` set it, run with the same Node; or `npm` itself where the system can start it without
 * a shell. On Windows, `npm` is a batch file, which Node starts only through a shell. Any other
 * script that the variable names, such as `npx-cli.js`, is not npm: `npx ci` would fetch and run a
 * package named `ci`.
 */
export function npmCommand(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): [command: string, args: string[]] {
  const script = env.npm_execpath;
  if (script !== undefined && basename(script) === 'npm-cli.js') {
    return [process.execPath, [script]];
  }
  if (platform === 'win32')
    throw new Error('start the harness with `npm run`, so that it finds npm');
  return ['npm', []];
}

/** npm, as `npmCommand` starts it. */
export const npm: Npm = (args, cwd) => {
  const [command, prefix] = npmCommand();
  return run(command, [...prefix, ...args], cwd);
};

const manifestSchema = z.looseObject({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

/**
 * Installs the packages of the app of the repository at `root` in `folder`, which must be outside
 * the repository and missing or empty, and returns its real path. It writes the app's
 * `package.json` and its lockfile there, runs `npm ci`, and checks that each package that the app
 * names has the version that it pins.
 */
export async function installApp(root: string, folder: string, runNpm: Npm = npm): Promise<string> {
  const target = newFolderOutside(root, folder, 'the folder of the install');
  const manifest = readFileSync(join(root, APP, 'package.json'), 'utf8');
  const lockfile = appLockfile(
    JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')),
    JSON.parse(manifest),
    APP,
  );
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'package.json'), manifest);
  writeFileSync(join(target, 'package-lock.json'), `${JSON.stringify(lockfile, null, 2)}\n`);
  const installed = await runNpm(NPM_CI, target);
  if (!installed.ok) {
    throw new Error(`npm ci failed in ${target}:\n${installed.output.trimEnd().slice(-2_000)}`);
  }
  const pinned = manifestSchema.parse(JSON.parse(manifest));
  for (const [name, version] of Object.entries({
    ...pinned.dependencies,
    ...pinned.devDependencies,
  })) {
    const file = join(target, 'node_modules', name, 'package.json');
    let found: unknown;
    try {
      found = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }).version;
    } catch {
      found = 'nothing';
    }
    if (found !== version) {
      throw new Error(`the install holds ${String(found)} for ${name}, not ${version}`);
    }
  }
  // Checked here, once per study, and not in each run's copy: a relative link that stays among the
  // packages stays among them in every copy, which keeps links as they are written.
  const packages = join(target, 'node_modules');
  const links = linksLeaving(packages, { absolute: true });
  if (links.length > 0) {
    throw new Error(`links in ${packages} are absolute or lead out of it: ${links.join(', ')}`);
  }
  return target;
}
