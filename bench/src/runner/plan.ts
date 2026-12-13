// The plan of a study or a pilot (ADR 0002, rule 2; ADR 0015, section 3): every task under every
// condition, as many times as the settings say, in one order shuffled from a seed, so that a
// change over time, in the service or on the machine, does not fall on one condition.

import type { Stratum } from '../defects/schema.ts';
import { xoshiro128StarStar, type Uint32Source } from '../random.ts';
import { CONDITIONS, type Condition } from '../runs/record.ts';

/** A task of the plan: a defect's id and its stratum. */
export interface PlanTask {
  readonly id: string;
  readonly stratum: Stratum;
}

/** One run of the plan, before any attempt. */
export interface PlannedRun {
  readonly task: string;
  readonly stratum: Stratum;
  readonly condition: Condition;
  /** Which of the task's runs under its condition this is, from 1. */
  readonly repetition: number;
  /** Its place in the shuffled order, from 1. */
  readonly position: number;
}

/** A uniform integer in [0, n), with no bias: a draw past the last whole multiple of n is redrawn. */
export function randomBelow(source: Uint32Source, n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) {
    throw new RangeError(`no integer below ${String(n)}`);
  }
  const limit = Math.floor(2 ** 32 / n) * n;
  for (;;) {
    const draw = source();
    if (draw < limit) return draw % n;
  }
}

/**
 * The plan of `tasks` under the three conditions, `repetitions` times each, shuffled by
 * Fisher-Yates from `seed`. The tasks are sorted by id first, so that the plan depends on the set
 * of tasks and the seed, not on the order in which the catalog lists them.
 */
export function planRuns(
  tasks: readonly PlanTask[],
  repetitions: number,
  seed: number,
): PlannedRun[] {
  if (!Number.isInteger(repetitions) || repetitions < 1) {
    throw new RangeError(`repetitions must be a whole number from 1, not ${String(repetitions)}`);
  }
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError(`no seed ${String(seed)}`);
  const ids = tasks.map((task) => task.id);
  if (new Set(ids).size !== ids.length) throw new Error('a task appears twice in the plan');
  // By code unit, not by locale, so that the order is the same on every machine.
  const sorted = [...tasks].sort((one, other) =>
    one.id < other.id ? -1 : one.id > other.id ? 1 : 0,
  );
  const runs: Omit<PlannedRun, 'position'>[] = [];
  for (const task of sorted) {
    for (const condition of CONDITIONS) {
      for (let repetition = 1; repetition <= repetitions; repetition++) {
        runs.push({ task: task.id, stratum: task.stratum, condition, repetition });
      }
    }
  }
  const source = xoshiro128StarStar(BigInt(seed));
  for (let last = runs.length - 1; last > 0; last--) {
    const other = randomBelow(source, last + 1);
    // Both indexes are inside the array.
    const drawn = runs[other]!;
    runs[other] = runs[last]!;
    runs[last] = drawn;
  }
  return runs.map((run, index) => ({ ...run, position: index + 1 }));
}
