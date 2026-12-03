// Runs Lighthouse on the production build of the reference app and checks the budgets of
// ADR 0010 (decision 5). Each route runs three times on the desktop profile and three on the
// mobile one, and each figure is the median of its three runs. The desktop figures block:
// accessibility 100, performance 90 or more, LCP under 2.5 s and CLS under 0.1. The mobile
// figures are only reported. The browser is the Chrome Headless Shell that `playwright-core`
// pins, given to Lighthouse's launcher in `CHROME_PATH`, which would otherwise fall back to any
// Chrome on the machine without a word.

import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { promisify } from 'node:util';
import { serveStatic } from './static-server.ts';

/** Every route that a user reaches at load, the cart's dialog included (ADR 0010, decision 7). */
export const ROUTES = [
  '/catalog',
  '/product/linen-shirt',
  '/cart?mock=cart',
  '/cart/added?mock=cart',
  '/checkout?mock=cart',
] as const;

/**
 * Runs per route and profile: three, as ADR 0010 decides; in its trial, runs with the same browser
 * varied by at most 0.01 in performance and 150 ms in LCP.
 */
const RUNS = 3;

export type Profile = 'desktop' | 'mobile';

/** What a run measures: two scores out of 100, LCP in milliseconds and CLS, which has no unit. */
export interface Scores {
  readonly accessibility: number;
  readonly performance: number;
  readonly lcp: number;
  readonly cls: number;
}

/** The middle value, or the mean of the two middle ones for an even count. */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('no value to take the median of');
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/**
 * The median of each figure on its own, across the runs, so that one slow run does not set every
 * figure; the medians may then come from different runs.
 */
export function medianScores(runs: readonly Scores[]): Scores {
  return {
    accessibility: median(runs.map((run) => run.accessibility)),
    performance: median(runs.map((run) => run.performance)),
    lcp: median(runs.map((run) => run.lcp)),
    cls: median(runs.map((run) => run.cls)),
  };
}

/** What the desktop profile must reach (ADR 0010, decision 5). */
export const BUDGET = { accessibility: 100, performance: 90, lcp: 2_500, cls: 0.1 } as const;

/** The budgets that `scores` misses, each said in a few words; empty when it meets them all. */
export function missedBudgets(scores: Scores): string[] {
  const missed: string[] = [];
  if (scores.accessibility < BUDGET.accessibility) {
    missed.push(`accessibility ${String(scores.accessibility)}, under 100`);
  }
  if (scores.performance < BUDGET.performance) {
    missed.push(`performance ${String(scores.performance)}, under 90`);
  }
  if (scores.lcp >= BUDGET.lcp)
    missed.push(`LCP ${String(Math.round(scores.lcp))} ms, not under 2,500`);
  if (scores.cls >= BUDGET.cls) missed.push(`CLS ${scores.cls.toFixed(3)}, not under 0.1`);
  return missed;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the figures of one Lighthouse report, and fails on a report it does not know. */
export function scoresOf(report: unknown): Scores {
  if (!isRecord(report)) throw new Error('the Lighthouse report is not an object');
  if (report.runtimeError !== undefined) {
    throw new Error(`Lighthouse failed: ${JSON.stringify(report.runtimeError)}`);
  }
  const { categories, audits } = report;
  const score = (name: string): number => {
    const category = isRecord(categories) ? categories[name] : undefined;
    const value = isRecord(category) ? category.score : undefined;
    if (typeof value !== 'number') throw new Error(`the report has no ${name} score`);
    return Math.round(value * 100);
  };
  const measured = (name: string): number => {
    const audit = isRecord(audits) ? audits[name] : undefined;
    const value = isRecord(audit) ? audit.numericValue : undefined;
    if (typeof value !== 'number') throw new Error(`the report has no value for ${name}`);
    return value;
  };
  return {
    accessibility: score('accessibility'),
    performance: score('performance'),
    lcp: measured('largest-contentful-paint'),
    cls: measured('cumulative-layout-shift'),
  };
}

/** The machine that Playwright downloaded its browsers on. */
export interface Machine {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly cwd: string;
}

// The shell's folder and file inside its download, per system, as `playwright-core` 1.65.1
// names them. An upgrade of `playwright-core` must check that it still names them so: a change
// shows as a missing shell, not as another browser.
const SHELL_FILES: Readonly<Record<string, readonly [string, string]>> = {
  'linux-x64': ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
  'linux-arm64': ['chrome-headless-shell-linux-arm64', 'chrome-headless-shell'],
  'darwin-x64': ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
  'darwin-arm64': ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
  'win32-x64': ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
};

/**
 * The folder where Playwright keeps its browsers, as `playwright-core` 1.65.1 decides it:
 * `PLAYWRIGHT_BROWSERS_PATH`, or the system's cache folder. An upgrade of `playwright-core` must
 * check that it still decides it so: a change shows as a missing shell, not as another browser.
 */
export function browsersFolder(machine: Machine, packageRoot: string): string {
  const path = machine.platform === 'win32' ? win32 : posix;
  const named = machine.env.PLAYWRIGHT_BROWSERS_PATH;
  if (named === '0') return path.join(packageRoot, '.local-browsers');
  if (named !== undefined && named !== '') {
    const from = machine.env.INIT_CWD;
    return path.resolve(from !== undefined && from !== '' ? from : machine.cwd, named);
  }
  const cache = machine.env.XDG_CACHE_HOME;
  const local = machine.env.LOCALAPPDATA;
  switch (machine.platform) {
    case 'linux':
      return path.join(
        cache !== undefined && cache !== '' ? cache : path.join(machine.home, '.cache'),
        'ms-playwright',
      );
    case 'darwin':
      return path.join(machine.home, 'Library', 'Caches', 'ms-playwright');
    case 'win32':
      return path.join(
        local !== undefined && local !== '' ? local : path.join(machine.home, 'AppData', 'Local'),
        'ms-playwright',
      );
    default:
      throw new Error(`Playwright keeps no browsers on ${machine.platform}`);
  }
}

/** The pinned shell: where its file is, and its version, from `browsers.json`. */
export interface Shell {
  readonly path: string;
  readonly version: string;
}

/**
 * Where the Chrome Headless Shell that `browsers.json` pins lies in `folder`. It fails on a
 * `browsers.json` without the shell, or with a shape it does not know, rather than guess.
 */
export function headlessShell(browsers: unknown, folder: string, machine: Machine): Shell {
  const entries: unknown = isRecord(browsers) ? browsers.browsers : undefined;
  const shell: unknown = Array.isArray(entries)
    ? entries.find((entry: unknown) => isRecord(entry) && entry.name === 'chromium-headless-shell')
    : undefined;
  if (!isRecord(shell)) {
    throw new Error('browsers.json of playwright-core names no chromium-headless-shell');
  }
  const { revision, browserVersion, revisionOverrides } = shell;
  if (typeof revision !== 'string' || typeof browserVersion !== 'string') {
    throw new Error('browsers.json gives the shell no revision or no version');
  }
  if (revisionOverrides !== undefined) {
    throw new Error(
      'browsers.json gives the shell a revision per system, which this script does not read',
    );
  }
  const file = SHELL_FILES[`${machine.platform}-${machine.arch}`];
  if (file === undefined) {
    throw new Error(`no Chrome Headless Shell for ${machine.platform} on ${machine.arch}`);
  }
  const path = machine.platform === 'win32' ? win32 : posix;
  return {
    path: path.join(folder, `chromium_headless_shell-${revision}`, ...file),
    version: browserVersion,
  };
}

/** Fails when the shell's file is not there, so that the launcher never takes another Chrome. */
export function requireShell(shell: Shell, exists: (path: string) => boolean = existsSync): Shell {
  if (!exists(shell.path)) {
    throw new Error(
      `Chrome Headless Shell ${shell.version} is not at ${shell.path}: run npm run browser:install`,
    );
  }
  return shell;
}

/** One line of the results: a route on a profile, its medians, and the budgets it misses. */
export interface Result {
  readonly route: string;
  readonly profile: Profile;
  readonly scores: Scores;
  readonly missed: readonly string[];
}

/** The results as a Markdown table, for the terminal and for the summary of a CI job. */
export function table(results: readonly Result[]): string {
  const lines = [
    '| Route | Profile | Accessibility | Performance | LCP (ms) | CLS | Budgets |',
    '| --- | --- | --: | --: | --: | --: | --- |',
  ];
  for (const { route, profile, scores, missed } of results) {
    const verdict =
      profile === 'mobile' ? 'reported only' : missed.length === 0 ? 'met' : missed.join('; ');
    lines.push(
      `| \`${route}\` | ${profile} | ${String(scores.accessibility)} | ${String(scores.performance)} | ${String(Math.round(scores.lcp))} | ${scores.cls.toFixed(3)} | ${verdict} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

const run = promisify(execFile);

/**
 * The arguments of one run of Lighthouse's command line. `--no-enable-error-reporting` overrides
 * any preference that an earlier interactive run saved in the user's home: without it, Lighthouse
 * could send an error report off the machine.
 */
export function lighthouseArgs(cli: string, url: string, profile: Profile): string[] {
  return [
    cli,
    url,
    '--output=json',
    '--output-path=stdout',
    '--quiet',
    '--no-enable-error-reporting',
    '--only-categories=accessibility,performance',
    ...(profile === 'desktop' ? ['--preset=desktop'] : []),
  ];
}

/** One Lighthouse run, through its command line, on the shell that `CHROME_PATH` names. */
async function lighthouse(
  cli: string,
  url: string,
  profile: Profile,
  shell: Shell,
): Promise<Scores> {
  const { stdout } = await run(process.execPath, lighthouseArgs(cli, url, profile), {
    env: { ...process.env, CHROME_PATH: shell.path },
    maxBuffer: 256 * 1024 * 1024,
    timeout: 180_000,
  });
  const report: unknown = JSON.parse(stdout);
  // The launcher names the browser it started in the report: it must be the pinned shell.
  const agent =
    isRecord(report) && isRecord(report.environment) ? report.environment.hostUserAgent : undefined;
  if (typeof agent !== 'string' || !agent.includes(shell.version)) {
    throw new Error(
      `Lighthouse ran in ${String(agent)}, not in Chrome Headless Shell ${shell.version}`,
    );
  }
  return scoresOf(report);
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  const require = createRequire(import.meta.url);
  const playwright = dirname(require.resolve('playwright-core/package.json'));
  const machine: Machine = {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    home: homedir(),
    cwd: process.cwd(),
  };
  const browsers: unknown = JSON.parse(readFileSync(join(playwright, 'browsers.json'), 'utf8'));
  const shell = requireShell(headlessShell(browsers, browsersFolder(machine, playwright), machine));
  const lighthousePackage = dirname(require.resolve('lighthouse/package.json'));
  const cli = join(lighthousePackage, 'cli', 'index.js');

  const server = await serveStatic(join(root, 'fixtures', 'shop', 'dist', 'shop', 'browser'));
  const results: Result[] = [];
  try {
    for (const route of ROUTES) {
      for (const profile of ['desktop', 'mobile'] as const) {
        // One at a time: runs side by side would slow each other down.
        const runs: Scores[] = [];
        for (let count = 0; count < RUNS; count += 1) {
          runs.push(await lighthouse(cli, `${server.origin}${route}`, profile, shell));
        }
        const scores = medianScores(runs);
        results.push({
          route,
          profile,
          scores,
          missed: profile === 'desktop' ? missedBudgets(scores) : [],
        });
        console.log(`${route}, ${profile}: done`);
      }
    }
  } finally {
    await server.close();
  }

  const report = table(results);
  console.log(
    `\nLighthouse, the median of ${String(RUNS)} runs, in Chrome Headless Shell ${shell.version}\n`,
  );
  console.log(report);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary !== undefined && summary !== '') {
    appendFileSync(
      summary,
      `## Lighthouse\n\nThe median of ${String(RUNS)} runs per route and profile. The desktop budgets block; the mobile figures are reported only.\n\n${report}`,
    );
  }
  const failed = results.filter(({ missed }) => missed.length > 0);
  if (failed.length > 0) {
    console.error(`${String(failed.length)} desktop routes miss their budgets`);
    process.exitCode = 1;
  }
}
