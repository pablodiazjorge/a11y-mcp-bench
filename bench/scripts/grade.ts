// Grades saved diffs again, without running the agent (ADR 0015, section 1). `npm run grade` at the
// root runs this file: `npm run grade -- <task> <diff file>…`, with one or more pairs of a task's
// id and an agent's diff, whose paths are from the root of the repository or absolute. It makes the
// baseline once, grades each diff on a copy of its own, and prints one line of JSON per diff: its
// grade, or the failure of the grader with its message.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../src/defects/catalog.ts';
import {
  REAL_COPIES,
  gradeSavedDiff,
  sessionBaseline,
  type GradingCopies,
} from '../src/grader/tools.ts';

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** What the command needs from the outside, so that tests can give their own. */
export interface Context {
  readonly root: string;
  readonly print: (line: string) => void;
  readonly copies: GradingCopies;
}

export const REAL: Context = {
  root: ROOT,
  print: (line) => {
    console.log(line);
  },
  copies: REAL_COPIES,
};

const USAGE = 'usage: npm run grade -- <task> <diff file> [<task> <diff file>]…';

/** Grades each pair of `args`; returns 0 when every diff was graded, fixed or not, and 1 when not. */
export async function main(args: readonly string[], context: Context = REAL): Promise<number> {
  if (args.length === 0 || args.length % 2 !== 0) throw new Error(USAGE);
  const catalog = loadCatalog(context.root);
  const pairs = [];
  for (let at = 0; at < args.length; at += 2) {
    const task = args[at] ?? '';
    const defect = catalog.defects.find(({ metadata }) => metadata.id === task);
    if (defect === undefined) throw new Error(`no well-formed defect named ${task}`);
    pairs.push({ task, defect, diffFile: resolve(context.root, args[at + 1] ?? '') });
  }
  const session = await sessionBaseline(context.root, context.copies);
  if (!session.ok) {
    context.print(JSON.stringify({ failure: session.failure }));
    context.print(session.message);
    return 1;
  }
  let stopped = 0;
  for (const { task, defect, diffFile } of pairs) {
    const grading = await gradeSavedDiff(
      { root: context.root, defect, diffFile, baseline: session.baseline },
      context.copies,
    );
    if (grading.ok) {
      context.print(JSON.stringify({ task, grade: grading.grade }));
    } else {
      stopped++;
      context.print(JSON.stringify({ task, failure: grading.failure }));
      context.print(grading.message);
    }
  }
  return stopped === 0 ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
