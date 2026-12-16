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
  coverageRow,
  gridRow,
  plannedModel,
  plannedRow,
  type AnalysesConfig,
  type AnalysesTables,
} from '../src/analyses-tables.ts';
import { tenths } from '../src/power-markdown.ts';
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

  it('hold the planned split at the level of Holm, the grid and the coverage that the code gives', () => {
    const holm = tables.plannedHolm.find((entry) => entry.tasks === 48 && entry.runs === 5);
    expect(holm).toEqual(plannedRow({ ...ANALYSES_CONFIG, alpha: 0.025 }, 48, 5));
    const worst = tables.grid.find(
      (row) => row.sigma === 0.5 && row.tau === 1 && row.effect === 0.15,
    );
    expect(worst).toEqual(gridRow(ANALYSES_CONFIG, 0.5, 1, 0.15));
    const [, mixed, , controls] = ANALYSES_CONFIG.coverage.cases;
    expect(tables.coverage[1]).toEqual(coverageRow(ANALYSES_CONFIG, mixed!));
    expect(tables.coverage[3]).toEqual(coverageRow(ANALYSES_CONFIG, controls!));
  });

  it('hold the figures that ADR 0017 cites', () => {
    const percent = (value: number | undefined): number => tenths(value ?? Number.NaN);
    const holm = tables.plannedHolm.find((entry) => entry.tasks === 48 && entry.runs === 5);
    // The mixed effect at 0.025: the majority and the Wilcoxon test.
    expect(percent(holm?.exact.majority)).toBe(65.8);
    expect(percent(holm?.monteCarlo.power.wilcoxon.power)).toBe(95.9);
    const cell = (sigma: number, tau: number, effect: number) =>
      tables.grid.find((row) => row.sigma === sigma && row.tau === tau && row.effect === effect)
        ?.wilcoxon;
    // +15 at the tables' assumptions, and at the worst cell; +20 at the worst cell.
    expect(percent(cell(1.5, 0.5, 0.15)?.alpha.power)).toBe(91.8);
    expect(percent(cell(1.5, 0.5, 0.15)?.holm.power)).toBe(86.5);
    expect(percent(cell(0.5, 1, 0.15)?.alpha.power)).toBe(70.1);
    expect(percent(cell(0.5, 1, 0.15)?.holm.power)).toBe(58.9);
    expect(percent(cell(0.5, 1, 0.2)?.holm.power)).toBe(86.9);
    // The worst cell is the lowest of every row.
    for (const effect of [0.15, 0.2]) {
      const row = tables.grid.filter((entry) => entry.effect === effect);
      const lowest = Math.min(...row.map((entry) => entry.wilcoxon.holm.power));
      expect(cell(0.5, 1, effect)?.holm.power).toBe(lowest);
    }
    // The coverage with 43 tasks and with 5. ADR 0017 quotes 94.8% to 95.4% and 95.4% to 96.3%,
    // computed when it was written against a true difference that was itself simulated; with the
    // exact one, three cases move by a tenth.
    expect(tables.coverage.map((row) => [row.tested, percent(row.coverage)])).toEqual([
      [43, 94.9],
      [43, 95.5],
      [43, 95.4],
      [5, 95.4],
      [5, 95.8],
      [5, 96.4],
    ]);
    expect(tables.coverage.map((row) => percent(row.medianHalfWidth))).toEqual([
      8.7, 9, 11.6, 32.4, 32.4, 39.3,
    ]);
  });

  it('name each worst cell when the rows of the grid disagree', () => {
    // A copy of the tables in which +20 at 0.025 is lowest at sigma 1.5 and tau 0.
    const grid = tables.grid.map((row) =>
      row.effect === 0.2 && row.sigma === 1.5 && row.tau === 0
        ? { ...row, wilcoxon: { ...row.wilcoxon, holm: { ...row.wilcoxon.holm, power: 0.1 } } }
        : row,
    );
    expect(renderAnalysesMarkdown({ ...tables, grid })).toContain(
      'The worst cells of the rows are sigma 0.5, tau 1 and sigma 1.5, tau 0.',
    );
  });

  it('build the planned model with the effect in the tested strata only, in the order of its keys', () => {
    const model = plannedModel(0.5, 1, 0.2);
    expect(model.strata.map((stratum) => stratum.effect)).toEqual([0.2, 0.2, 0.2, 0]);
    expect(Object.keys(model.strata[0]!)).toEqual(['name', 'share', 'baseRate', 'effect']);
    expect(plannedModel(1.5, 0.5).strata).toEqual(ANALYSES_CONFIG.planned.strata);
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
      grid: { sigmas: [0.5, 1.5], taus: [1], effects: [0.2], tasks: 20, runs: 3 },
      coverage: {
        ...ANALYSES_CONFIG.coverage,
        studies: 50,
        cases: ANALYSES_CONFIG.coverage.cases.slice(3, 4),
      },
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
    const markdown = readFileSync(join(folder, 'analyses.md'), 'utf8');
    expect(markdown).toContain('## The planned split');
    expect(markdown).toContain('## The planned split at 0.025');
    expect(written.grid.map(({ sigma, tau }) => [sigma, tau])).toEqual([
      [0.5, 1],
      [1.5, 1],
    ]);
    expect(markdown).toMatch(/The worst cell(s of the rows are| of every row is) sigma/);
    expect(written.coverage.map(({ tested }) => tested)).toEqual([5]);
  });
});
