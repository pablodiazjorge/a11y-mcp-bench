// The runner's loop as its tests run it: a plan of two tasks, a study in a temporary folder, a fake
// agent and a harness of doubles.

import { planRuns } from '../../src/runner/plan.ts';
import { runSession } from '../../src/runner/runner.ts';
import type { RunRecord } from '../../src/runs/record.ts';
import { appender, fakeAgent, harness, study, type Play } from './support.ts';

const TASKS = ['alpha', 'beta'];
export const planOf = (seed = 7, tasks = TASKS) =>
  planRuns(
    tasks.map((id) => ({ id, stratum: 'control' as const })),
    1,
    seed,
  );

/** Runs a session of the tests, and what it wrote and saw. */
export async function session(
  play: Play = () => ({}),
  changes: Parameters<typeof harness>[1] = {},
  options: {
    settings?: Parameters<typeof study>[0];
    rows?: RunRecord[];
    sleeps?: number[];
    /** Gives the rows a version that the schema refuses. */
    broken?: boolean;
  } = {},
) {
  const base = study(options.settings);
  const made =
    options.broken === true ? { ...base, versions: { ...base.versions, node: 'bad' } } : base;
  const agent = fakeAgent(play);
  const { harness: tools, seen } = harness(agent, changes);
  const written = appender();
  const sleeps = options.sleeps ?? [];
  const rows = [...(options.rows ?? [])];
  const end = await runSession(
    made,
    tools,
    {
      append: written.append,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    },
    planOf(made.settings.seed),
    rows,
  );
  return { end, rows: written.rows, seen, agent, study: made, sleeps };
}
