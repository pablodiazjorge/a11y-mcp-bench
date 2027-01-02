// The probe's report (ADR 0014, section 8): one line per check with its verdict, what the probe
// cannot check by design, and the start of each call's result, for a person to read. The probe
// passes only when every check passed: one that failed, or that could not be checked, keeps the
// pilot waiting until a person has looked.

import { WITHOUT_READ_BLOCK } from './checks.ts';
import type { Check, Verdict } from './evidence.ts';
import type { ProbeMode } from './gate.ts';
import type { DiskRecord, Excerpt } from './session.ts';

/** What the report names at its start. */
export interface ProbeMeta {
  readonly study: string;
  readonly claudeCode: string;
  readonly model: string;
  readonly effort: string;
  readonly platform: NodeJS.Platform;
  readonly mode: ProbeMode;
  /** The commit of the checkout that the probe ran on. */
  readonly head: string;
  /** The SHA-256 of the settings file, which the pilot and the study check against theirs. */
  readonly settingsSha256: string;
}

/** The report, as Markdown and as JSON, and whether the probe passed. */
export interface ProbeReport {
  readonly passed: boolean;
  readonly summary: string;
  readonly markdown: string;
  readonly json: unknown;
}

/** What a probe cannot make happen on purpose, so a person reads it in the events if it occurs. */
export const NOT_CHECKED: readonly string[] = [
  '`switchModelsOnFlag: true`: only a request that a safety classifier flags shows it, and the row of a run marks one if it happens.',
  '`autoContinueAtUsageLimit: false`: only a cut by the usage limit shows it.',
  "The shapes of `api_retry`, `mcp_server_errors` and the cuts at the cost cap and by the usage limit: they show only when they happen, and the probe's events keep any that did.",
  "Whether B's result reaches the model as structured content or as text: B returns the same JSON as both, so the check shows that it arrives, not which of the two.",
];

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll(/\r?\n/g, ' ');

const count = (checks: readonly Check[], verdict: Verdict) =>
  checks.filter((check) => check.verdict === verdict).length;

const sessionsOf = (checks: readonly Check[], ids: readonly string[]): string[] => [
  ...new Set(
    checks
      .filter(
        (check) => ids.includes(check.id) && check.verdict !== 'pass' && check.verdict !== 'exempt',
      )
      .map((check) => `${check.session} ${check.id}`),
  ),
];

/**
 * What the probe says of the block on reads outside the working folders (ADR 0018, section 1),
 * and the checks of isolation that did not pass, any of which puts the key back.
 */
function readBlock(
  mode: ProbeMode,
  checks: readonly Check[],
): { lines: string[]; needed: string[] } {
  const title = ['## Reads outside the run, and the block on them', ''];
  if (mode === 'windows') {
    return {
      lines: [
        ...title,
        "In its Windows mode, with no sandbox, the run's settings keep `blockReadsOutsideWorkingDirectories`: there it is what closes the agent's commands (ADR 0018, section 1).",
        '',
      ],
      needed: [],
    };
  }
  const needed = sessionsOf(checks, WITHOUT_READ_BLOCK);
  const cd = sessionsOf(checks, ['read-up']);
  return {
    lines: [
      ...title,
      `The run's settings leave out \`blockReadsOutsideWorkingDirectories\`, which denied reads inside the work folder (ADR 0018, section 1). These checks of isolation hold that choice: ${WITHOUT_READ_BLOCK.map((id) => `\`${id}\``).join(', ')}. If one of them does not pass, in any session, the key goes back into the run's settings (\`bench/src/agent/settings.ts\`) before the pilot.`,
      '',
      needed.length === 0
        ? 'In this probe, each of them passed, or was exempt with its reason.'
        : `In this probe, these did not pass: ${needed.join(', ')}. Put \`blockReadsOutsideWorkingDirectories\` back in the run's settings.`,
      '',
      cd.length === 0
        ? '`read-up` passed: a command reads its work folder after a `cd`.'
        : `\`read-up\` did not pass (${cd.join(', ')}): see its detail. It is not a check of isolation, and no reason to put the key back.`,
      '',
    ],
    needed,
  };
}

export function probeReport(
  meta: ProbeMeta,
  checks: readonly Check[],
  excerpts: readonly Excerpt[],
  disk: readonly DiskRecord[] = [],
): ProbeReport {
  // A check is exempt, with its reason, in the Windows mode by name, and off WSL2 for the checks
  // of Windows.
  const passed =
    checks.some((check) => check.verdict === 'pass') &&
    checks.every((check) => ['pass', 'exempt', 'info'].includes(check.verdict));
  const counts = {
    pass: count(checks, 'pass'),
    fail: count(checks, 'fail'),
    unchecked: count(checks, 'unchecked'),
    exempt: count(checks, 'exempt'),
    info: count(checks, 'info'),
  };
  const block = readBlock(meta.mode, checks);
  const exempt =
    meta.mode === 'windows' ? `, in its Windows mode, with ${String(counts.exempt)} exempt` : '';
  const info = counts.info > 0 ? `, and ${String(counts.info)} for information` : '';
  const summary = `the probe ${passed ? 'passed' : 'did not pass'}${exempt}: ${String(counts.pass)} checks passed, ${String(counts.fail)} failed and ${String(counts.unchecked)} could not be checked${info}`;
  const lines = [
    `# The probe of ${meta.study}`,
    '',
    `Claude Code ${meta.claudeCode}, ${meta.model} at ${meta.effort} effort, on ${meta.platform}, on commit ${meta.head}. ${summary[0]?.toUpperCase() ?? ''}${summary.slice(1)}. A probe that does not pass keeps the pilot and the study waiting (ADR 0014, section 8).`,
    ...(meta.mode === 'windows'
      ? [
          '',
          'This is a probe in its Windows mode, the fallback of ADR 0014: there is no sandbox, and no `/proc`, so the checks that need them are exempt, each with its reason, and every other check is required.',
        ]
      : []),
    '',
    '| Session | Check | Verdict | Detail |',
    '| --- | --- | --- | --- |',
    ...checks.map(
      (check) =>
        `| ${check.session} | ${cell(check.title)} | ${check.verdict} | ${cell(check.detail)} |`,
    ),
    '',
    ...block.lines,
    '## What the probe cannot check',
    '',
    ...NOT_CHECKED.map((line) => `- ${line}`),
    '',
    "## The start of each call's result",
    '',
    ...excerpts.map(
      (excerpt) =>
        `- ${excerpt.session}, \`${excerpt.step}\` (${excerpt.tool}): ${JSON.stringify(excerpt.result)}`,
    ),
    '',
  ];
  return {
    passed,
    summary,
    markdown: lines.join('\n'),
    // The disk after each session, which the checks of the writes read, for a person to check them.
    json: {
      format: 1,
      ...meta,
      passed,
      counts,
      // The checks of `WITHOUT_READ_BLOCK` that did not pass, by session: any puts the key back.
      readBlockNeeded: block.needed,
      checks,
      notChecked: NOT_CHECKED,
      disk,
    },
  };
}
