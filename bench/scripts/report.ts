// The report of a results file (see `src/report/markdown.ts`). `npm run report -- <results file>`
// at the root runs this file and prints the report, or writes it to a file with `--out <file>`,
// formatted as Prettier formats it so that a published report passes the format check of
// `npm run ci`. The options are those of `ReportOptions` in `src/report/outcomes.ts`, which the
// preregistration fixes:
// - `--repetitions <n>`: the runs planned per task and condition;
// - `--strata <stratum,…>`: the strata in the paired analyses;
// - `--other-model count|leave-out`: whether a run that another model answered counts;
// - `--cost-cap <usd>`: the cost cap of a run, for the sensitivity analysis of cost.
// A study's report needs all four, from these flags or from the study's settings file,
// `bench/study/<study>.json`, which holds them (ADR 0017, decision 12), and has no default, since
// choosing one would be the report's own decision. A pilot's report takes `PILOT_OPTIONS` for those
// not given. `--ground-truth <file>` reads another ground truth than the repository's, such as the
// one at the tag of a preregistration.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUND_TRUTH } from '../src/defects/ground-truth.ts';
import { STRATA, type Stratum } from '../src/defects/schema.ts';
import {
  parseGroundTruth,
  PILOT_OPTIONS,
  readStudy,
  type ReportOptions,
} from '../src/report/outcomes.ts';
import { renderReport } from '../src/report/markdown.ts';
import { readStudySettings, type StudySettings } from '../src/runner/settings.ts';
import { readRuns } from '../src/runs/store.ts';
import { formatAs } from './power.ts';

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** What the command needs from the outside, so that tests can give their own. */
export interface Context {
  readonly root: string;
  /** The folder that relative paths start from. */
  readonly cwd: string;
  readonly print: (text: string) => void;
  /**
   * The options that the preregistration of `study`, such as `study-1`, fixes, or null when it has
   * none. A flag may repeat one of them, never contradict it.
   */
  readonly preregistered: (study: string) => Partial<ReportOptions> | null;
}

/**
 * The options of the report that a study's settings file fixes (ADR 0017, decision 12): its runs
 * planned, its paired strata, whether a run of another model counts, and the cost cap of a run.
 * Null for a pilot's settings, which fix none.
 */
export function reportOptionsOf(settings: StudySettings): ReportOptions | null {
  const { mode, repetitions, pairedStrata, otherModel, maxBudgetUsd } = settings;
  if (mode !== 'study' || pairedStrata === undefined || otherModel === undefined) return null;
  return { repetitions, pairedStrata, otherModel, costCapUsd: maxBudgetUsd };
}

/**
 * The options that the settings file of `study` in `root` fixes, or null when the study has no
 * settings file. A file that is not the study's own is an error: the report cannot choose.
 */
export function settingsOptions(root: string, study: string): ReportOptions | null {
  // The name comes from the results file, whose rows hold lowercase words joined by hyphens.
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(study)) throw new Error(`not a study's name: ${study}`);
  const path = join(root, 'bench', 'study', `${study}.json`);
  if (!existsSync(path)) return null;
  const settings = readStudySettings(path);
  if (settings.study !== study) {
    throw new Error(`bench/study/${study}.json holds the settings of ${settings.study}`);
  }
  return reportOptionsOf(settings);
}

export const REAL: Context = {
  root: ROOT,
  // `npm run` runs a workspace's script in the workspace's folder, and keeps in `INIT_CWD` the
  // folder that called it: the root, where `npm run report` calls the workspace. So a relative
  // path starts from the root, wherever the command is typed.
  cwd: process.env.INIT_CWD ?? process.cwd(),
  print: (text) => {
    console.log(text);
  },
  preregistered: (study) => settingsOptions(ROOT, study),
};

const USAGE =
  'usage: npm run report -- <results file> [--out <file>] [--ground-truth <file>] [--repetitions <n>] [--strata <stratum,…>] [--other-model count|leave-out] [--cost-cap <usd>]';

/** The arguments of the command, read strictly: an unknown or repeated flag is an error. */
export interface Arguments {
  readonly results: string;
  readonly out: string | null;
  readonly groundTruth: string | null;
  /** The options that the flags give, and no other. */
  readonly options: Partial<ReportOptions>;
}

function strataOf(value: string): Stratum[] {
  const known: readonly string[] = STRATA;
  const strata = value.split(',');
  for (const stratum of strata) {
    if (!known.includes(stratum)) {
      throw new Error(`--strata takes strata among ${STRATA.join(', ')}, not "${stratum}"`);
    }
  }
  return strata as Stratum[];
}

function repetitionsOf(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`--repetitions takes a positive whole number, not "${value}"`);
  }
  return Number(value);
}

function costCapOf(value: string): number {
  if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0) {
    throw new Error(`--cost-cap takes a positive number of USD, not "${value}"`);
  }
  return Number(value);
}

function otherModelOf(value: string): ReportOptions['otherModel'] {
  if (value !== 'count' && value !== 'leave-out') {
    throw new Error(`--other-model takes count or leave-out, not "${value}"`);
  }
  return value;
}

export function parseArguments(args: readonly string[]): Arguments {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const value = args[index + 1];
    const known = [
      '--out',
      '--ground-truth',
      '--repetitions',
      '--strata',
      '--other-model',
      '--cost-cap',
    ];
    if (!known.includes(arg) || value === undefined || flags.has(arg)) throw new Error(USAGE);
    flags.set(arg, value);
    index++;
  }
  const [results] = positional;
  if (results === undefined || positional.length > 1) throw new Error(USAGE);
  const options: { -readonly [K in keyof ReportOptions]?: ReportOptions[K] } = {};
  const repetitions = flags.get('--repetitions');
  if (repetitions !== undefined) options.repetitions = repetitionsOf(repetitions);
  const strata = flags.get('--strata');
  if (strata !== undefined) options.pairedStrata = strataOf(strata);
  const otherModel = flags.get('--other-model');
  if (otherModel !== undefined) options.otherModel = otherModelOf(otherModel);
  const costCap = flags.get('--cost-cap');
  if (costCap !== undefined) options.costCapUsd = costCapOf(costCap);
  return {
    results,
    out: flags.get('--out') ?? null,
    groundTruth: flags.get('--ground-truth') ?? null,
    options,
  };
}

/** Each option with its flag, in the order of the usage. */
const OPTION_FLAGS = {
  repetitions: '--repetitions',
  pairedStrata: '--strata',
  otherModel: '--other-model',
  costCapUsd: '--cost-cap',
} as const satisfies Record<keyof ReportOptions, string>;

/** An option's value as a flag would give it; strata in any order are the same choice. */
function asFlag(value: ReportOptions[keyof ReportOptions]): string {
  return Array.isArray(value) ? value.toSorted().join(',') : String(value);
}

/**
 * The options of a report: each from its flag or from the study's preregistration, which must not
 * disagree. A study's report fails when one is missing from both; a pilot's, and the report of an
 * empty file, take `PILOT_OPTIONS` for those.
 */
export function resolveOptions(
  mode: 'study' | 'pilot' | null,
  given: Partial<ReportOptions>,
  preregistered: Partial<ReportOptions> | null,
): ReportOptions {
  const missing: string[] = [];
  const pick = <K extends keyof ReportOptions>(key: K): ReportOptions[K] => {
    const flag = given[key];
    const fixed = preregistered?.[key];
    if (flag !== undefined && fixed !== undefined && asFlag(flag) !== asFlag(fixed)) {
      throw new Error(
        `${OPTION_FLAGS[key]} ${asFlag(flag)} contradicts the preregistration, which fixes ${asFlag(fixed)}`,
      );
    }
    const value = flag ?? fixed;
    if (value !== undefined) return value;
    if (mode === 'study') missing.push(OPTION_FLAGS[key]);
    return PILOT_OPTIONS[key];
  };
  const options: ReportOptions = {
    repetitions: pick('repetitions'),
    pairedStrata: pick('pairedStrata'),
    otherModel: pick('otherModel'),
    costCapUsd: pick('costCapUsd'),
  };
  if (missing.length > 0) {
    throw new Error(
      `a study's report takes no default for what its preregistration fixes: give ${missing.join(', ')}, or a preregistration that fixes ${missing.length === 1 ? 'it' : 'them'}`,
    );
  }
  return options;
}

/** Writes or prints the report that `args` asks for; resolves with the exit code. */
export async function main(args: readonly string[], context: Context = REAL): Promise<number> {
  const { results, out, groundTruth, options } = parseArguments(args);
  const groundTruthFile =
    groundTruth === null ? join(context.root, GROUND_TRUTH) : resolve(context.cwd, groundTruth);
  const records = readRuns(resolve(context.cwd, results));
  // The store keeps one study in one mode per file, so its first record names both.
  const [first] = records;
  const preregistered = first?.mode === 'study' ? context.preregistered(first.study) : null;
  const study = readStudy(
    records,
    parseGroundTruth(readFileSync(groundTruthFile, 'utf8')),
    resolveOptions(first?.mode ?? null, options, preregistered),
  );
  // Prettier reads its settings from the folder of the file; a printed report takes the root's.
  const target = out === null ? join(context.root, 'report.md') : resolve(context.cwd, out);
  const markdown = await formatAs(target, renderReport(study));
  if (out === null) {
    context.print(markdown.trimEnd());
    return 0;
  }
  writeFileSync(target, markdown);
  context.print(`wrote ${out}, from ${String(study.latest.length)} runs`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
