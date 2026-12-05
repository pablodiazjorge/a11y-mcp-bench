// Writes the power tables, `bench/power/tables.json` and `tables.md`, and the tables of the
// analyses, `analyses.json` and `analyses.md`, formatted as Prettier formats them so that the
// format check of `npm run ci` passes. `npm run power --workspace bench` runs it,
// and so does `npm run gen` at the root.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import { renderAnalysesMarkdown } from '../src/analyses-markdown.ts';
import {
  ANALYSES_CONFIG,
  buildAnalysesTables,
  type AnalysesConfig,
} from '../src/analyses-tables.ts';
import { renderMarkdown } from '../src/power-markdown.ts';
import { POWER_CONFIG, buildTables, type PowerConfig } from '../src/power-tables.ts';

/** The folder of the generated tables. */
export const TABLES_FOLDER = fileURLToPath(new URL('../power/', import.meta.url));

/** Formats `text` as Prettier formats a file at `path`. */
export async function formatAs(path: string, text: string): Promise<string> {
  const options = await prettier.resolveConfig(path);
  return prettier.format(text, { ...options, filepath: path });
}

/** Computes the tables of `config` and writes `tables.json` and `tables.md` into `folder`. */
export async function writePowerTables(folder: string, config: PowerConfig): Promise<void> {
  const tables = buildTables(config);
  mkdirSync(folder, { recursive: true });
  const json = join(folder, 'tables.json');
  const markdown = join(folder, 'tables.md');
  writeFileSync(json, await formatAs(json, JSON.stringify(tables)));
  writeFileSync(markdown, await formatAs(markdown, renderMarkdown(tables)));
}

/** Computes the tables of the analyses and writes `analyses.json` and `analyses.md` into `folder`. */
export async function writeAnalysesTables(folder: string, config: AnalysesConfig): Promise<void> {
  const tables = buildAnalysesTables(config);
  mkdirSync(folder, { recursive: true });
  const json = join(folder, 'analyses.json');
  const markdown = join(folder, 'analyses.md');
  writeFileSync(json, await formatAs(json, JSON.stringify(tables)));
  writeFileSync(markdown, await formatAs(markdown, renderAnalysesMarkdown(tables)));
}

if (import.meta.main) {
  await writePowerTables(TABLES_FOLDER, POWER_CONFIG);
  await writeAnalysesTables(TABLES_FOLDER, ANALYSES_CONFIG);
}
