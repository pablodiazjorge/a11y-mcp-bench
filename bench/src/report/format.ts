// How the report writes its numbers and names, shared by its sections: the same rounding
// everywhere, and no locale, so that the report reads the same on every machine.

import { percent } from '../power-markdown.ts';
import type { RunRecord } from '../runs/record.ts';
import { byCodeUnits, type FailureType, type Summary } from './tables.ts';

export const FAILURE_HEADERS: Readonly<Record<FailureType, string>> = {
  'before-agent': 'Failed before the agent',
  session: 'Failed session',
  'usage-limit': 'Cut by the usage limit',
  grader: 'Grader failed',
};

/** `count` of `total` with its percentage, or `none` when there is nothing to count. */
export function share(count: number, total: number): string {
  return total === 0 ? 'none' : `${String(count)}/${String(total)} (${percent(count / total)})`;
}

/** The median of `summary` in `format`, with the values that are unknown. */
export function medianOf(summary: Summary, format: (value: number) => string): string {
  const unknown = summary.unknown > 0 ? ` (${String(summary.unknown)} unknown)` : '';
  return summary.known === 0 ? `n/a${unknown}` : `${format(summary.median)}${unknown}`;
}

export function totalOf(summary: Summary): string {
  const unknown = summary.unknown > 0 ? ` (${String(summary.unknown)} unknown)` : '';
  return summary.known === 0 ? `n/a${unknown}` : `${usd(summary.total)}${unknown}`;
}

export function usd(value: number): string {
  return `${value.toFixed(2)} USD`;
}

export function seconds(ms: number): string {
  return `${String(Math.round(ms / 1000))} s`;
}

/** The distinct values of `pick` over `records`, sorted, as a list in prose. */
export function distinct(
  records: readonly RunRecord[],
  pick: (record: RunRecord) => string[],
): string {
  return [...new Set(records.flatMap(pick))].sort(byCodeUnits).join(', ');
}

/** A run as a reader names it: its task, condition and repetition. */
export function runName(record: RunRecord): string {
  return `\`${record.task}\`, ${record.condition}, repetition ${String(record.repetition)}`;
}
