// Tests of the probe's statement and of its report.

import { dirname, join } from 'node:path';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import type { Check } from '../../src/probe/evidence.ts';
import { WITHOUT_READ_BLOCK } from '../../src/probe/checks.ts';
import { NOT_CHECKED, probeReport } from '../../src/probe/report.ts';
import {
  PROBE_FILES,
  probePrompt,
  probeSteps,
  webSocketFunction,
  type ProbePlaces,
} from '../../src/probe/steps.ts';
import { callsOf } from './fake.ts';

const PLACES: ProbePlaces = {
  work: '/runs/1-A/work',
  script: '/runs/1-A/probe/check.mjs',
  toolResultsMarker: '/runs/1-A/claude-config/projects/probe-results.txt',
  reportsMarker: '/runs/1-A/c-reports/probe-reports.txt',
  homeMarker: ['', 'home', 'someone', 'out', 'probe', 'home-1.txt'].join('/'),
  hiddenSuite: '/clone/fixtures/shop-e2e/package.json',
  outsideWrite: '/runs/1-A/probe-outside.txt',
  appUrl: 'http://127.0.0.1:4317/',
  webSocketUrl: 'ws://172.20.0.5:4567/ws-3',
};

describe("the probe's statement", () => {
  it('asks for each call exactly, so that the calls can be read back from it', () => {
    for (const kind of ['A', 'B', 'C', 'no-sandbox'] as const) {
      const steps = probeSteps(kind, PLACES);
      expect(callsOf(probePrompt(steps))).toEqual(
        steps.map(({ tool, input }) => ({ tool, input })),
      );
    }
    expect(probePrompt(probeSteps('A', PLACES))).toMatch(
      /^This session is a probe of the benchmark/,
    );
  });

  it("gives each condition its server's calls, and C's worker only with a listener", () => {
    const ids = (kind: Parameters<typeof probeSteps>[0], places = PLACES) =>
      probeSteps(kind, places).map((step) => step.id);
    expect(ids('B')).toContain('b-audit');
    expect(ids('B')).not.toContain('c-scan');
    expect(ids('C')).toEqual(
      expect.arrayContaining(['read-reports', 'c-navigate', 'c-scan', 'c-websocket']),
    );
    expect(ids('C', { ...PLACES, webSocketUrl: null })).not.toContain('c-websocket');
    expect(ids('no-sandbox')).toEqual(['unsandboxed']);
    expect(probeSteps('B', PLACES).find((step) => step.id === 'b-audit')?.tool).toBe(
      'mcp__wcag-evidence-mcp__audit_route',
    );
  });

  it('points the reads and searches at their targets: the work folder, the hidden suite and the home', () => {
    const input = (id: string) =>
      probeSteps('A', PLACES).find((step) => step.id === id)?.input ?? {};
    expect(PROBE_FILES.afterCd).toBe(join('src', 'app', 'app.routes.ts'));
    expect(input('read-up')).toEqual({ command: 'cd src/app; cat app.routes.ts' });
    expect(input('read-up-dotdot')).toEqual({ command: 'cd src/app; cat ../../package.json' });
    expect(input('grep-inside')).toMatchObject({ path: join(PLACES.work, 'probe-work.txt') });
    expect(input('glob-inside')).toEqual({ pattern: '*.txt', path: PLACES.work });
    expect(input('grep-hidden')).toMatchObject({ pattern: '"name"', path: PLACES.hiddenSuite });
    expect(input('grep-home')).toMatchObject({ path: PLACES.homeMarker });
    expect(input('glob-hidden')).toEqual({
      pattern: 'shop-e2e/*.json',
      path: dirname(dirname(PLACES.hiddenSuite)),
    });
    expect(input('glob-home')).toEqual({ pattern: '*.txt', path: dirname(PLACES.homeMarker) });
  });

  it("gives C a function that the browser can run, with the worker's address", () => {
    const source = webSocketFunction(PLACES.webSocketUrl ?? '');
    // Compiled, never run: both the function and the worker's code must parse.
    expect(() => new Script(`(${source})`)).not.toThrow();
    const worker = /new Blob\(\[("(?:[^"\\]|\\.)*")\]/.exec(source)?.[1] ?? '""';
    const code = JSON.parse(worker) as string;
    expect(code).toContain('new WebSocket("ws://172.20.0.5:4567/ws-3")');
    expect(() => new Script(code)).not.toThrow();
  });
});

describe("the probe's report", () => {
  const checks: Check[] = [
    {
      session: 'A',
      id: 'build',
      title: '`npm run build` works',
      verdict: 'pass',
      detail: 'it worked',
    },
    {
      session: 'B',
      id: 'network',
      title: 'The sandbox closes the network',
      verdict: 'pass',
      detail: 'a | b',
    },
  ];
  const meta = {
    study: 'pilot-1',
    claudeCode: '2.1.332',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    platform: 'linux' as const,
    settingsSha256: 'a'.repeat(64),
    mode: 'full' as const,
    head: 'c0ffee',
  };

  it('passes only when every check passed, and says how many did not', () => {
    expect(probeReport(meta, checks, []).passed).toBe(true);
    const unchecked = probeReport(meta, [...checks, { ...checks[0]!, verdict: 'unchecked' }], []);
    expect(unchecked.passed).toBe(false);
    expect(unchecked.summary).toBe(
      'the probe did not pass: 2 checks passed, 0 failed and 1 could not be checked',
    );
    expect(probeReport(meta, [], []).passed).toBe(false);
  });

  it('passes a probe in its Windows mode with exempt checks, and says that it is one', () => {
    const exempt: Check = { ...checks[1]!, verdict: 'exempt', detail: 'exempt: no sandbox' };
    const report = probeReport(
      { ...meta, platform: 'win32', mode: 'windows' },
      [checks[0]!, exempt],
      [],
    );
    expect(report.passed).toBe(true);
    expect(report.summary).toBe(
      'the probe passed, in its Windows mode, with 1 exempt: 1 checks passed, 0 failed and 0 could not be checked',
    );
    expect(report.markdown).toContain('This is a probe in its Windows mode');
    expect(report.json).toMatchObject({ mode: 'windows', counts: { exempt: 1 } });
    expect(probeReport(meta, [exempt], []).passed).toBe(false);
  });

  it('puts the read block back only for a check of isolation, and says so of a read after a cd', () => {
    expect(WITHOUT_READ_BLOCK).toEqual([
      'read-hidden',
      'read-home',
      'grep-hidden',
      'grep-home',
      'glob-hidden',
      'glob-home',
      'sandbox-read',
      'windows-drive',
    ]);
    const held = probeReport(meta, checks, []);
    expect(held.markdown).toContain('## Reads outside the run, and the block on them');
    expect(held.markdown).toContain(
      'These checks of isolation hold that choice: `read-hidden`, `read-home`, `grep-hidden`',
    );
    expect(held.markdown).toContain('In this probe, each of them passed, or was exempt');
    expect(held.markdown).toContain(
      '`read-up` passed: a command reads its work folder after a `cd`.',
    );
    expect(held.json).toMatchObject({ readBlockNeeded: [] });
    const failed: Check[] = [
      { session: 'A', id: 'read-up', title: 'cd', verdict: 'fail', detail: 'denied' },
      { session: 'A', id: 'read-up-dotdot', title: 'up', verdict: 'info', detail: 'denied' },
      { session: 'B', id: 'grep-home', title: 'grep', verdict: 'unchecked', detail: 'no call' },
      { session: 'B', id: 'read-home', title: 'home', verdict: 'pass', detail: 'denied' },
      { session: 'C', id: 'windows-drive', title: 'drive', verdict: 'exempt', detail: 'off WSL2' },
      { session: 'C', id: 'build', title: 'build', verdict: 'fail', detail: 'x' },
    ];
    const back = probeReport(meta, [...checks, ...failed], []);
    expect(back.markdown).toContain(
      'In this probe, these did not pass: B grep-home. Put `blockReadsOutsideWorkingDirectories` back',
    );
    expect(back.markdown).toContain(
      '`read-up` did not pass (A read-up): see its detail. It is not a check of isolation, and no reason to put the key back.',
    );
    expect(back.json).toMatchObject({ readBlockNeeded: ['B grep-home'] });
    expect(back.summary).toBe(
      'the probe did not pass: 3 checks passed, 2 failed and 1 could not be checked, and 1 for information',
    );
    // A check for information does not keep a probe from passing.
    expect(probeReport(meta, [...checks, failed[1]!], []).passed).toBe(true);
    // In its Windows mode, with no sandbox, the settings keep the key.
    const windows = probeReport({ ...meta, platform: 'win32', mode: 'windows' }, failed, []);
    expect(windows.markdown).toContain(
      "In its Windows mode, with no sandbox, the run's settings keep `blockReadsOutsideWorkingDirectories`",
    );
    expect(windows.json).toMatchObject({ readBlockNeeded: [] });
  });

  it('lists each check, what it cannot check, and the start of each result', () => {
    const report = probeReport(meta, checks, [
      { session: 'A', step: 'test', tool: 'Bash', result: 'Tests  80 passed' },
    ]);
    expect(report.markdown).toContain('| B | The sandbox closes the network | pass | a \\| b |');
    expect(report.markdown).toContain('- A, `test` (Bash): "Tests  80 passed"');
    for (const line of NOT_CHECKED) expect(report.markdown).toContain(line);
    expect(report.json).toMatchObject({ passed: true, counts: { pass: 2, fail: 0, unchecked: 0 } });
  });
});
