// Tests that the generated tables of the analyses, `bench/power/analyses.json` and `analyses.md`,
// are what the code gives today. A full run takes tens of seconds, so these tests recompute a
// sample of rows, check the configuration and the version, and check that `analyses.md` is the
// rendering of `analyses.json`. When one fails, run `npm run gen` and read the diff of the tables
// before accepting it.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TABLES_FOLDER, formatAs, writeAnalysesTables } from '../scripts/power.ts';
import { SIMULATION_VERSION } from '../src/power.ts';
import { renderAnalysesMarkdown } from '../src/analyses-markdown.ts';
import {
  ANALYSES_CONFIG,
  analysesRow,
  plannedRow,
  type AnalysesConfig,
  type AnalysesTables,
} from '../src/analyses-tables.ts';
import type { PowerTables } from '../src/power-tables.ts';

// These tests simulate thousands of studies per row: about 2 s alone, several times longer under
// coverage beside the other test files.
const HEAVY = { timeout: 60_000 };

const read = (name: string): string => readFileSync(join(TABLES_FOLDER, name), 'utf8');
const tables = JSON.parse(read('analyses.json')) as AnalysesTables;

describe('the generated tables of the analyses', HEAVY, () => {
  it('come from this version of the simulation and this configuration', () => {
    expect(tables.version).toBe(SIMULATION_VERSION);
    expect(tables.config).toEqual({ ...ANALYSES_CONFIG, seed: ANALYSES_CONFIG.seed.toString() });
  });

  it('render as analyses.md', async () => {
    const path = join(TABLES_FOLDER, 'analyses.md');
    expect(await formatAs(path, renderAnalysesMarkdown(tables))).toBe(read('analyses.md'));
  });

  it('hold the rows that the code gives', () => {
    for (const [baseRate, effect, tau, tasks, runs] of [
      [0.5, 0, 1, 20, 5],
      [0.5, 0.15, 0.5, 48, 5],
      [0.7, 0, 0, 30, 3],
    ] as const) {
      const row = tables.rows.find(
        (entry) =>
          entry.baseRate === baseRate &&
          entry.effect === effect &&
          entry.tau === tau &&
          entry.tasks === tasks &&
          entry.runs === runs,
      );
      expect(row).toEqual(analysesRow(ANALYSES_CONFIG, baseRate, effect, tau, tasks, runs));
    }
  });

  it('hold the planned split that the code gives, with the power quoted for the plan', () => {
    const row = tables.planned.find((entry) => entry.tasks === 48 && entry.runs === 5);
    expect(row).toEqual(plannedRow(ANALYSES_CONFIG, 48, 5));
    expect(row?.allocation).toEqual([19, 17, 7, 5]);
    const at60 = tables.planned.find((entry) => entry.tasks === 60 && entry.runs === 5);
    expect(Math.round((row?.exact.majority ?? 0) * 1_000) / 10).toBe(74.9);
    expect(Math.round((at60?.exact.majority ?? 0) * 1_000) / 10).toBe(86.1);
  });

  it('share the Monte Carlo of the power tables where the cells are the same', () => {
    const power = JSON.parse(read('tables.json')) as PowerTables;
    const shared = power.grid.find(
      (row) => row.baseRate === 0.5 && row.effect === 0.15 && row.tasks === 30 && row.runs === 5,
    );
    const row = tables.rows.find(
      (entry) =>
        entry.baseRate === 0.5 &&
        entry.effect === 0.15 &&
        entry.tau === 0.5 &&
        entry.tasks === 30 &&
        entry.runs === 5,
    );
    expect(row?.monteCarlo.seed).toBe(shared?.monteCarlo.seed);
    expect(row?.monteCarlo.power.majority).toEqual(shared?.monteCarlo.power.majority);
    expect(row?.exact.majority).toBe(shared?.exact.majority);
  });
});

describe('writeAnalysesTables', () => {
  const folder = mkdtempSync(join(tmpdir(), 'analyses-tables-'));
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('writes both files for a small configuration', async () => {
    const small: AnalysesConfig = {
      ...ANALYSES_CONFIG,
      studies: 100,
      tasks: [20],
      runs: [3],
      baseRates: [0.5],
      effects: [0.2],
      taus: [0],
      planned: { ...ANALYSES_CONFIG.planned, tasks: [20], runs: [3] },
    };
    await writeAnalysesTables(folder, small);
    const written = JSON.parse(
      readFileSync(join(folder, 'analyses.json'), 'utf8'),
    ) as AnalysesTables;
    expect(written.rows.map(({ effect, tau }) => [effect, tau])).toEqual([
      [0, 0],
      [0.2, 0.5],
    ]);
    expect(written.planned.map(({ allocation }) => allocation)).toEqual([[8, 7, 3, 2]]);
    expect(readFileSync(join(folder, 'analyses.md'), 'utf8')).toContain('## The planned split');
  });
});
