// Tests of the text of the report in the cases that the reference report does not show: no run,
// a pilot, one condition, the options of a preregistration, and the marks of rare runs.

import { describe, expect, it } from 'vitest';
import { renderReport } from '../../src/report/markdown.ts';
import { parseGroundTruth, readStudy, type ReportOptions } from '../../src/report/outcomes.ts';
import type { RunRecord } from '../../src/runs/record.ts';
import { session } from '../runs/fixtures.ts';
import {
  axeRecords,
  axeTasks,
  EVERY_RUN,
  GROUND_TRUTH_TEXT,
  run,
  studyRecords,
  unreadableRun,
} from './fixtures.ts';

const TASKS = parseGroundTruth(GROUND_TRUTH_TEXT);

function render(records: readonly RunRecord[], options: ReportOptions = EVERY_RUN): string {
  return renderReport(readStudy(records, TASKS, options));
}

/** The lines of the section of `text` under the heading `title`, up to the next heading. */
function section(text: string, title: string): string {
  const start = text.indexOf(`${title}\n`);
  if (start === -1) throw new Error(`no section ${title}`);
  const rest = text.slice(start + title.length + 1);
  const end = rest.search(/^#/m);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('the report', () => {
  it('says that a file with no run holds none', () => {
    expect(render([])).toBe('# Report\n\nThe results file holds no runs.\n');
  });

  it('marks the report of a pilot as one', () => {
    const pilot = run('pilot-heading', 'A', 1, { record: { mode: 'pilot', study: 'pilot-1' } });
    const text = render([pilot]);
    expect(text).toMatch(
      /^# Pilot report of pilot-1\n\nThese are the runs of a pilot\. A pilot's runs never enter the analysis of a study \(ADR 0002, rule 5\)\.\n/,
    );
    expect(text).toContain('| `pilot-heading` | `control` | neither | 1/1 fixed |');
  });

  it("gives a pilot's report no paired analysis and no p-value, and says why", () => {
    const pilot = { mode: 'pilot', study: 'pilot-1' } as const;
    const records = [
      run('pilot-heading', 'A', 1, { fixed: false, record: pilot }),
      run('pilot-heading', 'B', 1, { record: pilot }),
    ];
    const text = render(records, { ...EVERY_RUN, repetitions: 1 });
    expect(text).toContain(
      "Since a pilot's runs never enter an analysis, this report gives only the descriptive tables: no paired analysis and no p-value.",
    );
    expect(text).not.toContain('## Paired comparisons');
    expect(text).not.toMatch(/p-value \||analys(is|es)\)|`majority`/);
    expect(text).not.toContain('Strata in the paired analyses');
    expect(text).toContain(
      '- **Runs planned per task and condition:** 1. A task with fewer runs that count under a condition is incomplete there.',
    );
    // A study's report has them.
    expect(render(studyRecords())).toContain('## Paired comparisons');
  });

  it("shows in a pilot's report the verdicts that a new grade changed", () => {
    const pilot = { mode: 'pilot', study: 'pilot-1' } as const;
    const once = render([run('pilot-heading', 'A', 1, { record: pilot })]);
    expect(section(once, '## Verdicts graded again').trim()).toMatch(
      /No attempt was graded more than once\.$/,
    );
    const same = render([1, 2].map(() => run('pilot-heading', 'A', 1, { record: pilot })));
    expect(section(same, '## Verdicts graded again')).toContain(
      'Of the 1 attempts graded more than once, none changed its verdict.',
    );
    const flipped = render([
      run('pilot-heading', 'A', 1, { record: pilot }),
      run('pilot-heading', 'A', 1, { fixed: false, record: pilot }),
      run('pilot-heading', 'B', 1, { record: pilot }),
      run('pilot-heading', 'B', 1, { record: pilot }),
    ]);
    expect(section(flipped, '## Verdicts graded again')).toContain(
      'Of the 2 attempts graded more than once, 1 changed verdict:\n\n| Run | Attempt | Earlier verdicts | Last verdict |\n| --- | --- | --- | --- |\n| `pilot-heading`, A, repetition 1 | 1 | fixed | not fixed |',
    );
    expect(render(studyRecords())).not.toContain('## Verdicts graded again');
  });

  it('prints the options that it was given', () => {
    const options: ReportOptions = {
      repetitions: 3,
      pairedStrata: ['control', 'axe-core'],
      otherModel: 'leave-out',
      costCapUsd: 10,
    };
    const text = section(render(studyRecords(), options), '## Options');
    expect(text).toContain(
      '- **Runs planned per task and condition:** 3. A task with fewer runs that count under a condition is incomplete there, and leaves the paired analyses.',
    );
    expect(text).toContain('- **Strata in the paired analyses:** `axe-core`, `control`.');
    expect(text).toContain(
      '- **Runs that a model other than the one asked for answered:** they do not count.',
    );
    expect(text).toContain(
      '- **Cost cap of a run:** 10.00 USD, which the sensitivity analysis of cost gives to the runs that report no cost.',
    );
  });

  it('notes the runs that do not count, and lists the tasks that leave a comparison', () => {
    const records = studyRecords().filter(
      (record) => !(record.task === 'focus-ring' && record.condition === 'C'),
    );
    const text = render(records, { ...EVERY_RUN, repetitions: 3, otherModel: 'leave-out' });
    expect(section(text, '## By task')).toContain(
      '| `alt-text` | `axe-core` | axe-core | 1/3 not fixed | 2/2 incomplete (1 by another model) | 2/3 fixed |',
    );
    expect(section(text, '## By task')).toContain('| none |');
    expect(section(text, '### C against A')).toContain(
      '- Incomplete under C: `tab-order`.\n- No run that counts under C: `focus-ring`.',
    );
    expect(section(text, '## Models')).toContain(
      '- `alt-text`, B, repetition 2: `claude-haiku-5-5`; it does not count.',
    );
  });

  it('reads with one condition alone, and says what it cannot give', () => {
    const records = studyRecords().filter((record) => record.condition === 'A');
    const text = render(records);
    expect(section(text, '### B against A').trim()).toBe('No run of B, so no pair.');
    expect(section(text, '### C against A').trim()).toBe('No run of C, so no pair.');
    expect(section(text, '## MCP servers').trim()).toBe(
      'No run of a condition with an MCP server.',
    );
    expect(section(text, '## Models')).toContain(
      'No run was answered by a model other than the one asked for.',
    );
    expect(text).toMatch(/## Runs flagged for review\n\nNo run marks a path outside its folder/);
  });

  it('lists a run whose change git could not read for review, with its other marks', () => {
    const flaggedToo = unreadableRun('alt-text', 'B', 1, {
      isolationFlags: [{ kind: 'command', event: 4 }],
    });
    const text = render([run('alt-text', 'A', 1), flaggedToo]);
    expect(section(text, '## Runs flagged for review')).toContain(
      '- `alt-text`, B, repetition 1: command at event 4, a change that git could not read, whose app is saved in place of the diff.',
    );
  });

  it('marks a tie under both conditions, and a statistic that every equal difference makes infinite', () => {
    // alt-text: 1 of 2 under A and under B; focus-ring and tab-order: 0 of 1 under A, 1 of 1
    // under B, so the differences are 0, 1 and 1.
    const records = [
      run('alt-text', 'A', 1),
      run('alt-text', 'A', 2, { fixed: false }),
      run('alt-text', 'B', 1),
      run('alt-text', 'B', 2, { fixed: false }),
      run('focus-ring', 'A', 1, { fixed: false }),
      run('focus-ring', 'B', 1),
      run('tab-order', 'A', 1, { fixed: false }),
      run('tab-order', 'B', 1),
    ];
    const text = section(render(records), '### B against A');
    expect(text).toContain(
      '- A tie, which the majority analysis leaves out: `alt-text` (A and B).',
    );
    // Both tasks that differ favor B by the whole share: 0, 1 and 1 have a standard error of 1/3.
    expect(text).toContain(
      '| Paired t (`paired-t`) | sensitivity | 3 | 3 | 0 | 2 | t = 2.000 | 0.1835 |',
    );
    const flat = render([records[4]!, records[5]!, records[6]!, records[7]!]);
    expect(section(flat, '### B against A')).toContain('t = +∞ | < 0.0001 |');
    // Two differences of 1: no interval, since every difference is the same.
    expect(section(flat, '### B against A')).toContain(
      'B minus A: +100.0 points, no interval (every difference is the same).',
    );
    const against = render([
      run('focus-ring', 'A', 1),
      run('focus-ring', 'B', 1, { fixed: false }),
      run('tab-order', 'A', 1),
      run('tab-order', 'B', 1, { fixed: false }),
    ]);
    expect(section(against, '### B against A')).toContain('t = -∞');
  });

  it('says when no run called a tool of its server, and when a cost is unknown', () => {
    const quiet = session({ toolCalls: { Read: 3 }, result: null, limit: 'time' }, 'B');
    const text = render([run('alt-text', 'B', 1, { fixed: false, session: quiet })]);
    expect(section(text, '## MCP servers')).toContain(
      'No run that counts called a tool of its server.',
    );
    expect(section(text, '## Runs by condition')).toContain(
      '| n/a (1 unknown) | n/a (1 unknown) |',
    );
  });

  it('gives no mean difference when no task enters a comparison', () => {
    const records = [run('alt-text', 'A', 1), run('alt-text', 'B', 1)];
    const text = render(records, { ...EVERY_RUN, repetitions: 2 });
    expect(section(text, '### B against A')).toContain(
      'Tasks that enter: 0. Mean difference in the share of fixed runs, B minus A: n/a, no task.\n\n- Incomplete under A: `alt-text`.',
    );
  });

  it('prints n/a for the calls of a server with no run that counts', () => {
    const failed = run('alt-text', 'C', 1, {
      record: {
        agent: null,
        infrastructureFailure: { type: 'before-agent', detail: 'the server did not connect' },
        grade: null,
      },
    });
    expect(section(render([failed]), '## MCP servers')).toContain(
      '| C | `mcp-accessibility-scanner` | 0 | none | 0 | n/a |',
    );
  });

  it('marks the primary comparisons that hold, and keeps C in the family when it has no run', () => {
    // Seven tasks that B fixes and A does not: p = 2 / 2^7, doubled by Holm to 0.0313.
    const seven = renderReport(readStudy(axeRecords(7, ['A', 'B', 'C']), axeTasks(7), EVERY_RUN));
    expect(section(seven, '### The primary test')).toContain(
      '| B against A | 7 | 0 | 7 | W+ = 28 | 0.0156 | 0.0313 | yes |',
    );
    // Without C, its comparison has no p-value and counts as 1: B's is still doubled.
    const alone = renderReport(readStudy(axeRecords(7, ['A', 'B']), axeTasks(7), EVERY_RUN));
    const primary = section(alone, '### The primary test');
    expect(primary).toContain('| B against A | 7 | 0 | 7 | W+ = 28 | 0.0156 | 0.0313 | yes |');
    expect(primary).toContain('| C against A | 0 | 0 | 0 |  | n/a | n/a | n/a |');
    expect(section(alone, '### C against A').trim()).toBe('No run of C, so no pair.');
    expect(section(alone, '### B against C').trim()).toBe('No run of C, so no pair.');
    const none = render(studyRecords().filter(({ condition }) => condition === 'A'));
    expect(section(none, '### Controls')).toContain(
      'No comparison against A has runs of both conditions.',
    );
    expect(section(none, '## Cost and time')).toContain(
      'No comparison against A has runs of both conditions.',
    );
  });

  it('says when more than 4 tasks leave a primary comparison', () => {
    // Seven tasks, five of them with no run under B.
    const records = axeRecords(7, ['A', 'B']).filter(
      ({ task, condition }) => condition === 'A' || ['t1', 't2'].includes(task),
    );
    const text = section(
      renderReport(readStudy(records, axeTasks(7), EVERY_RUN)),
      '### B against A',
    );
    expect(text).toContain(
      '- More than 4 tasks leave this primary comparison (ADR 0017, decision 4). The causes are above, and the analysis does not change.',
    );
    const four = axeRecords(7, ['A', 'B']).filter(
      ({ task, condition }) => condition === 'A' || ['t1', 't2', 't3'].includes(task),
    );
    expect(renderReport(readStudy(four, axeTasks(7), EVERY_RUN))).not.toContain('More than 4');
  });

  it('reads the controls as a sign of one more tool when they reach half of the gain', () => {
    // label-control: A 0/1, B 1/1, a difference of +1, as for the tested tasks.
    const records = [
      run('alt-text', 'A', 1, { fixed: false }),
      run('alt-text', 'B', 1),
      run('label-control', 'A', 1, { fixed: false }),
      run('label-control', 'B', 1),
    ];
    const options: ReportOptions = { ...EVERY_RUN, pairedStrata: ['axe-core'] };
    expect(section(render(records, options), '### Controls')).toContain(
      '| B against A | `label-control` +100.0 | +100.0 points, no interval (one task) | +100.0 points | at least half, in the same direction: part of the gain may come from having one more tool, not from its evidence |',
    );
    // With no tested task, there is nothing to read the controls against.
    const controlsOnly = records.filter(({ task }) => task === 'label-control');
    expect(section(render(controlsOnly, options), '### Controls')).toContain(
      '| B against A | `label-control` +100.0 | +100.0 points, no interval (one task) | n/a | n/a |',
    );
    expect(section(render(records.slice(0, 2), options), '### Controls')).toContain(
      '| B against A | none | n/a, no task | +100.0 points | n/a |',
    );
  });

  it('gives a condition with no decided task no share, and the other choice for another model', () => {
    const records = [run('alt-text', 'A', 1), run('alt-text', 'A', 2, { fixed: false })];
    const text = render(records, { ...EVERY_RUN, otherModel: 'leave-out' });
    expect(section(text, '### Tasks fixed by the majority of their runs')).toContain(
      '| A | 0 | none | n/a |',
    );
    const both = render(studyRecords(), { ...EVERY_RUN, otherModel: 'leave-out' });
    expect(section(both, '### B against A')).toContain(
      '| Wilcoxon signed-rank, runs of another model counted | sensitivity |',
    );
  });

  it('gives the interval of a ratio from 6 tasks, and says when no cap is given', () => {
    const records = axeRecords(6, ['A', 'B']);
    const text = section(
      renderReport(readStudy(records, axeTasks(6), { ...EVERY_RUN, costCapUsd: null })),
      '## Cost and time',
    );
    // Every task costs 0.40 USD under B and 0.20 under A: ratios of 2, and an interval of 2 to 2.
    expect(text).toContain('| B/A, cost | secondary | 6 | 0 | 2.00 | 2.00 to 2.00 | 0.0313 |');
    expect(text).toContain(
      'a sensitivity analysis gives them the cost cap of a run, which the options do not give.',
    );
    const noCost = run('alt-text', 'B', 1, { session: session({ result: null }, 'B') });
    const without = section(render([run('alt-text', 'A', 1), noCost]), '## Cost and time');
    expect(without).toContain('| B/A, cost | secondary | 0 | 1 | n/a | n/a | n/a |');
    expect(without).toContain('Runs with no cost, B against A: A 0 of 1, B 1 of 1.');
  });
});
