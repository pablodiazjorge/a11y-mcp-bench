// The commands for the defects in `fixtures/defects` (see its README). `npm run defects` at the
// root runs this file:
// - `list`: every defect, with its kind, stratum, criteria and route;
// - `check`: every metadata file and the rules of the catalog that need no build;
// - `apply <id>`: a clean copy of the app outside the repository, with the defect applied;
// - `remove <folder>`: removes a copy that `apply` made;
// - `verify <id>…`, or `verify --all`, or one part of it with `--shard k/n`: the validator, on a
//   clean copy of the app per defect, compared with one run of the hidden suite on the clean app.

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFECT_FILES, loadCatalog, type Catalog, type Defect } from '../src/defects/catalog.ts';
import { copyTools, makeCopy, removeCopy } from '../src/defects/copy.ts';
import {
  cleanBaseline,
  verifyDefect,
  type Baseline,
  type CopyTools,
  type StepResult,
  type Verdict,
} from '../src/defects/verify.ts';

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** What the commands need from the outside, so that tests can give their own. */
export interface Context {
  readonly root: string;
  readonly print: (line: string) => void;
  readonly makeCopy: (root: string) => string;
  readonly removeCopy: (copy: string) => void;
  readonly tools: (root: string, copy: string, patch: string) => CopyTools;
}

export const REAL: Context = {
  root: ROOT,
  print: (line) => {
    console.log(line);
  },
  makeCopy,
  removeCopy,
  tools: copyTools,
};

const USAGE =
  'usage: npm run defects -- list | check | apply <id> | remove <folder> | verify <id>… | verify --all [--shard k/n]';

/** The defect named `id`, or an error that lists the catalog's problems, which may hide it. */
function find(catalog: Catalog, id: string): Defect {
  const defect = catalog.defects.find(({ metadata }) => metadata.id === id);
  if (defect === undefined) {
    throw new Error(
      `no well-formed defect named ${id}${catalog.problems.length > 0 ? `; the catalog has problems, which may be why it is missing:\n${catalog.problems.join('\n')}` : ''}`,
    );
  }
  return defect;
}

/**
 * Removes a copy after a failure, which stays the error to report: a failure to remove the copy
 * too is printed, with the copy's folder, and does not hide the first one.
 */
function removeAfterFailure(context: Context, copy: string): void {
  try {
    context.removeCopy(copy);
  } catch (removal) {
    context.print(`the copy in ${copy} could not be removed: ${String(removal)}`);
  }
}

/**
 * The hidden suite on a clean copy of the app, made once for every defect that one command
 * verifies, on a copy of its own that is removed afterwards. Each defect's copy is checked to hold
 * the same app (`verifyDefect`).
 */
async function baselineOnce(context: Context): Promise<Baseline> {
  const copy = context.makeCopy(context.root);
  let baseline: Baseline;
  try {
    // The clean copy gets no patch, so its tools are given none.
    baseline = await cleanBaseline(context.tools(context.root, copy, ''));
  } catch (error) {
    removeAfterFailure(context, copy);
    throw error;
  }
  context.removeCopy(copy);
  return baseline;
}

/** Verifies one defect on a copy of its own, which is removed afterwards. */
async function verifyOne(context: Context, defect: Defect, baseline: Baseline): Promise<Verdict> {
  const copy = context.makeCopy(context.root);
  let verdict: Verdict;
  try {
    const patch = join(context.root, defect.folder, DEFECT_FILES.patch);
    verdict = await verifyDefect(defect, context.tools(context.root, copy, patch), baseline);
  } catch (error) {
    removeAfterFailure(context, copy);
    throw error;
  }
  context.removeCopy(copy);
  return verdict;
}

/**
 * The `k`-th of `n` parts of `ids`, as `--shard k/n` asks, so that CI can verify the catalog in
 * parallel jobs: the ids at positions k, k + n, k + 2n…, counted from 1, which spreads the defects
 * evenly whatever their order. Every id falls in exactly one part.
 */
export function shard(ids: readonly string[], value: string): string[] {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const k = Number(match?.[1]);
  const n = Number(match?.[2]);
  if (match === null || n < 1 || k < 1 || k > n)
    throw new Error(`--shard takes k/n, with n at least 1 and k from 1 to n, not "${value}"`);
  return ids.filter((_, index) => index % n === k - 1);
}

/**
 * The defects that `verify` names: its ids, or the catalog's with `--all`, in one part of it with
 * `--shard k/n`.
 */
function idsToVerify(catalog: Catalog, args: readonly string[]): string[] {
  if (args[0] !== '--all') {
    if (args.length === 0 || args.includes('--shard')) throw new Error(USAGE);
    return [...args];
  }
  const all = catalog.defects.map(({ metadata }) => metadata.id);
  if (args.length === 1) return all;
  if (args.length !== 3 || args[1] !== '--shard') throw new Error(USAGE);
  return shard(all, args[2] ?? '');
}

/** Runs one command; resolves with the exit code. */
export async function main(args: readonly string[], context: Context = REAL): Promise<number> {
  const [command, ...rest] = args;
  const catalog = loadCatalog(context.root);
  switch (command) {
    case 'list':
      for (const { metadata } of catalog.defects) {
        context.print(
          `${metadata.id}  ${metadata.kind}  ${metadata.stratum}  ${metadata.criteria.join(', ')}  ${metadata.route}`,
        );
      }
      context.print(`${String(catalog.defects.length)} defects`);
      return 0;
    case 'check':
      for (const problem of catalog.problems) context.print(problem);
      context.print(
        catalog.problems.length === 0
          ? 'the catalog passes its checks'
          : `${String(catalog.problems.length)} problems`,
      );
      return catalog.problems.length === 0 ? 0 : 1;
    case 'apply': {
      const defect = find(catalog, rest[0] ?? '');
      const copy = context.makeCopy(context.root);
      let applied: StepResult;
      try {
        applied = await context
          .tools(context.root, copy, join(context.root, defect.folder, DEFECT_FILES.patch))
          .applyPatch();
      } catch (error) {
        // A failure of the tools, such as a CR in a patched file, leaves no copy behind.
        removeAfterFailure(context, copy);
        throw error;
      }
      if (!applied.ok) {
        context.removeCopy(copy);
        context.print(applied.output);
        return 1;
      }
      context.print(`${defect.metadata.id} applied to a copy of the app in ${copy}`);
      context.print(`remove it with: npm run defects -- remove "${copy}"`);
      return 0;
    }
    case 'remove':
      context.removeCopy(rest[0] ?? '');
      return 0;
    case 'verify': {
      const ids = idsToVerify(catalog, rest);
      const defects = ids.map((id) => find(catalog, id));
      const cleanStarted = Date.now();
      const baseline = await baselineOnce(context);
      const cleanSeconds = Math.round((Date.now() - cleanStarted) / 1000);
      context.print(
        `the clean app passes its ${String(baseline.tests.size)} hidden tests, in ${String(cleanSeconds)} s`,
      );
      let rejected = 0;
      for (const defect of defects) {
        const id = defect.metadata.id;
        const started = Date.now();
        const verdict = await verifyOne(context, defect, baseline);
        const seconds = Math.round((Date.now() - started) / 1000);
        context.print(
          `${id}: ${verdict.accepted ? 'accepted' : 'rejected'} in ${String(seconds)} s`,
        );
        for (const problem of verdict.problems) context.print(`  ${problem}`);
        for (const test of verdict.failed) context.print(`  fails: ${test}`);
        if (!verdict.accepted) rejected++;
      }
      return rejected === 0 ? 0 : 1;
    }
    default:
      throw new Error(USAGE);
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
