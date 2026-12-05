// Tests that the generated tables in `bench/power/` are what the code gives today. A full run
// takes tens of seconds, so these tests recompute a sample of the rows, check the configuration
// and the version, and check that `tables.md` is the rendering of `tables.json`. When one fails,
// run `npm run gen`, and read the diff of the tables before accepting it.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TABLES_FOLDER, formatAs, writePowerTables } from '../scripts/power.ts';
import { SIMULATION_VERSION } from '../src/power.ts';
import { renderMarkdown, smallestLabel } from '../src/power-markdown.ts';
import {
  POWER_CONFIG,
  difficultyRow,
  falsePositiveRow,
  gridRow,
  gridSmallest,
  scenarioRow,
  twoComparisonsRows,
  type PowerConfig,
  type PowerTables,
} from '../src/power-tables.ts';

// These tests compute exact curves up to 500 tasks or simulate thousands of studies. Alone they
// take about 2 s, but several times longer under coverage beside the other test files, so they get
// more than the default 5 s.
const HEAVY = { timeout: 60_000 };

const read = (name: string): string => readFileSync(join(TABLES_FOLDER, name), 'utf8');
const tables = JSON.parse(read('tables.json')) as PowerTables;

describe('the generated power tables', HEAVY, () => {
  it('come from this version of the simulation and this configuration', () => {
    expect(tables.version).toBe(SIMULATION_VERSION);
    expect(tables.config).toEqual({ ...POWER_CONFIG, seed: POWER_CONFIG.seed.toString() });
  });

  it('render as tables.md', async () => {
    const path = join(TABLES_FOLDER, 'tables.md');
    expect(await formatAs(path, renderMarkdown(tables))).toBe(read('tables.md'));
  });

  it('hold the rows of the grid that the code gives', () => {
    for (const [baseRate, effect, tasks, runs] of [
      [0.5, 0.15, 30, 3],
      [0.7, 0, 20, 5],
      [0.3, 0.3, 50, 1],
    ] as const) {
      const row = tables.grid.find(
        (entry) =>
          entry.baseRate === baseRate &&
          entry.effect === effect &&
          entry.tasks === tasks &&
          entry.runs === runs,
      );
      expect(row).toEqual(gridRow(POWER_CONFIG, baseRate, effect, tasks, runs));
    }
    expect(tables.unreachable).toEqual([{ baseRate: 0.7, effect: 0.3 }]);
  });

  it('hold the smallest numbers of tasks that the code gives', () => {
    expect(tables.smallest.filter((row) => row.baseRate === 0.5 && row.effect === 0.15)).toEqual(
      gridSmallest(POWER_CONFIG, 0.5, 0.15),
    );
    expect(tables.difficulty.find((row) => row.sigma === 2.5 && row.effect === 0.2)).toEqual(
      difficultyRow(POWER_CONFIG, 2.5, 0.2),
    );
  });

  it('hold the rows at the level of two comparisons that the code gives', () => {
    expect(
      tables.twoComparisons.filter((row) => row.baseRate === 0.3 && row.effect === 0.2),
    ).toEqual(twoComparisonsRows(POWER_CONFIG, 0.3, 0.2));
  });

  it('hold the scenario with the controls left out of the test that the code gives', () => {
    const scenario = POWER_CONFIG.scenarios.find(({ strata }) =>
      strata.some(({ tested }) => tested === false),
    );
    const table = tables.scenarios.find((entry) => entry.name === scenario!.name);
    expect(table?.rows.find((row) => row.tasks === 30 && row.runs === 3)).toEqual(
      scenarioRow(POWER_CONFIG, scenario!, 30, 3),
    );
  });

  it('hold the rows of the scenarios and of the false positives that the code gives', () => {
    const [scenario] = POWER_CONFIG.scenarios;
    const table = tables.scenarios.find((entry) => entry.name === scenario!.name);
    expect(table?.rows.find((row) => row.tasks === 24 && row.runs === 5)).toEqual(
      scenarioRow(POWER_CONFIG, scenario!, 24, 5),
    );
    expect(tables.falsePositives.find((row) => row.tau === 1 && row.runs === 5)).toEqual(
      falsePositiveRow(POWER_CONFIG, 1, 5),
    );
  });
});

describe('writePowerTables', () => {
  const folder = mkdtempSync(join(tmpdir(), 'power-tables-'));
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('writes both files for a small configuration, with a cell the model cannot hold', async () => {
    const small: PowerConfig = {
      ...POWER_CONFIG,
      studies: 200,
      maxTasks: 40,
      tasks: [20],
      runs: [1, 3],
      baseRates: [0.7],
      effects: [0, 0.2, 0.3],
      scenarios: [POWER_CONFIG.scenarios[2]!],
      falsePositives: { tasks: 20, baseRate: 0.5, runs: [3], taus: [0] },
      difficulty: { baseRate: 0.7, sigmas: [1.5] },
      twoComparisons: { alpha: 0.025, baseRate: 0.7, runs: [1, 3] },
    };
    await writePowerTables(folder, small);
    const written = JSON.parse(readFileSync(join(folder, 'tables.json'), 'utf8')) as PowerTables;
    expect(written.unreachable).toEqual([{ baseRate: 0.7, effect: 0.3 }]);
    expect(written.grid.map(({ effect, runs }) => [effect, runs])).toEqual([
      [0, 1],
      [0, 3],
      [0.2, 1],
      [0.2, 3],
    ]);
    expect(written.smallest.map(({ effect }) => effect)).toEqual([0.2, 0.2]);
    expect(written.difficulty.map(({ effect }) => effect)).toEqual([0.2]);
    expect(written.twoComparisons.map(({ effect, runs }) => [effect, runs])).toEqual([
      [0.2, 1],
      [0.2, 3],
    ]);
    const markdown = readFileSync(join(folder, 'tables.md'), 'utf8');
    expect(markdown).toContain('n/a');
    expect(markdown).toContain('over 40');
  });
});

describe('smallestLabel', () => {
  it('names a curve that never reaches the target, one that falls again, and one that stays', () => {
    expect(smallestLabel({ reaches: null, stays: null }, 500)).toBe('over 500');
    expect(smallestLabel({ reaches: 30, stays: null }, 500)).toBe('30 (falls under again)');
    expect(smallestLabel({ reaches: 30, stays: 34 }, 500)).toBe('30 (stays from 34)');
    expect(smallestLabel({ reaches: 30, stays: 30 }, 500)).toBe('30');
  });
});
