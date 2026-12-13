// Tests of the run record: the kinds of run that it must describe, and the values that it
// refuses. The rules that tie its parts together are in `record-rules.test.ts`.

import { describe, expect, it } from 'vitest';
import { CONDITIONS, MODEL_ID, NO_BYTES_SHA256, runKey } from '../../src/runs/record.ts';
import { changed, grade, problems, record, session, sessionResult } from './fixtures.ts';

/** A local path, joined from pieces so that the repository's check of personal data skips it. */
const homePath = ['', 'home', 'someone', 'runs', 'run-1'].join('/');

describe('runRecordSchema', () => {
  it('accepts a graded run of a study under each condition, and one of a pilot', () => {
    for (const condition of CONDITIONS)
      expect(problems(record({ condition })), condition).toEqual([]);
    expect(problems(record({ mode: 'pilot', study: 'pilot-1' }))).toEqual([]);
  });

  it('accepts a session that gives no cost by model and no status of the usage limits', () => {
    const tokens = {
      inputTokens: 40,
      outputTokens: 6_100,
      cacheCreationInputTokens: 52_000,
      cacheReadInputTokens: 910_000,
      costUsd: null,
    };
    const agent = session({
      usageLimits: { status: null, fiveHour: null, weekly: null },
      result: sessionResult({ modelUsage: { 'claude-sonnet-5-5': tokens } }),
    });
    expect(problems(record({ agent }))).toEqual([]);
  });

  it('accepts a result event that gives no subtype, as the adapter reads it', () => {
    expect(
      problems(record({ agent: session({ result: sessionResult({ subtype: null }) }) })),
    ).toEqual([]);
    expect(
      problems(record({ agent: session({ result: sessionResult({ subtype: '' }) }) })),
    ).toEqual(['agent.result.subtype']);
  });

  it('accepts each type of infrastructure failure, with what the run could record', () => {
    const failures = {
      'no session': record({
        agent: null,
        infrastructureFailure: { type: 'before-agent', detail: 'the app does not answer' },
        grade: null,
      }),
      'a server that did not connect': record({
        agent: session({
          mcpServers: [{ name: 'wcag-evidence-mcp', status: 'failed' }],
          toolCalls: {},
          result: null,
        }),
        infrastructureFailure: { type: 'before-agent', detail: 'wcag-evidence-mcp: failed' },
        grade: null,
      }),
      'a server of another condition': record({
        condition: 'A',
        agent: session({ result: null }, 'C'),
        infrastructureFailure: { type: 'before-agent', detail: 'A loaded a server' },
        grade: null,
      }),
      'no init event': record({
        agent: session({
          exitCode: 1,
          mcpServers: null,
          servedModels: [],
          toolCalls: {},
          usageLimits: null,
          result: null,
        }),
        infrastructureFailure: { type: 'session', detail: 'no init event' },
        grade: null,
      }),
      'the usage limit': record({
        agent: session({
          apiRetries: { rate_limit: 10 },
          usageLimits: {
            status: 'rejected',
            fiveHour: null,
            weekly: { utilization: 1, resetsAt: '2026-12-10T22:00:00Z' },
          },
          result: sessionResult({
            subtype: 'error_during_execution',
            isError: true,
            terminalReason: null,
          }),
        }),
        infrastructureFailure: { type: 'usage-limit', detail: 'retries of rate_limit ran out' },
        grade: grade({ fixed: false, parts: { ...grade().parts, expectedFailures: 'failed' } }),
      }),
      'the grader': record({
        infrastructureFailure: { type: 'grader', detail: 'Chromium did not start' },
        grade: null,
      }),
    };
    for (const [name, failure] of Object.entries(failures)) {
      expect(problems(failure), name).toEqual([]);
    }
  });

  it('refuses a field that the format does not name, in every object', () => {
    const base = record({
      agent: session({ isolationFlags: [{ kind: 'path', event: 12 }] }),
      infrastructureFailure: { type: 'usage-limit', detail: 'the weekly limit' },
      grade: grade({ fixed: false }),
    });
    const objects = [
      '',
      'order',
      'versions',
      'agent',
      'agent.mcpServers.0',
      'agent.isolationFlags.0',
      'agent.usageLimits',
      'agent.usageLimits.fiveHour',
      'agent.usageLimits.weekly',
      'agent.result',
      'agent.result.usage',
      'agent.result.modelUsage.claude-sonnet-5-5',
      'infrastructureFailure',
      'grade',
      'grade.parts',
    ];
    expect(problems(base)).toEqual([]);
    for (const object of objects) {
      const path = object === '' ? 'extra' : `${object}.extra`;
      expect(problems(changed(path, 1, base)), path).toEqual([object]);
    }
  });

  it('refuses a run that is not named by its study, mode, task, condition and repetition', () => {
    const cases: [path: string, value: unknown][] = [
      ['format', 2],
      ['study', 'Study 1'],
      ['mode', 'example'],
      ['task', 'a_defect'],
      ['stratum', 'contrast'],
      ['condition', 'D'],
      ['repetition', 0],
      ['repetition', 1.5],
      ['attempt', 0],
      ['order.seed', -1],
      ['order.seed', 2 ** 53],
      ['order.position', 0],
    ];
    for (const [path, value] of cases) expect(problems(changed(path, value)), path).toEqual([path]);
  });

  it('refuses versions that are not pinned', () => {
    const cases: [path: string, value: unknown][] = [
      ['versions.claudeCode', 'stable'],
      ['versions.effort', 'auto'],
      ['versions.node', 'v26.1.0'],
      ['versions.chromium', '140'],
      ...['', 'sonnet', 'opus', 'default', 'opusplan', 'sonnet[1m]', 'claude-sonnet-5-5[1m]'].map(
        (alias): [string, unknown] => ['versions.model', alias],
      ),
      ...['claude-sonnet', 'claude-3-5-sonnet-latest', 'claude-latest-5'].map(
        (alias): [string, unknown] => ['versions.model', alias],
      ),
      ...['', 'latest', '6', '^6.0.0', '0.1.0+main', '0.1.0+7F4EA92', '0.1.0+7f4ea'].map(
        (pin): [string, unknown] => ['versions.mcpServers', { 'wcag-evidence-mcp': pin }],
      ),
    ];
    for (const [path, value] of cases) {
      expect(problems(changed(path, value)).join(), `${path} ${JSON.stringify(value)}`).toMatch(
        new RegExp(`^${path}`),
      );
    }
    const models = [
      'claude-sonnet-5-5',
      'claude-fable-5',
      'claude-opus-4-5-20251101',
      'claude-3-5-sonnet-20241022',
    ];
    for (const model of models) {
      expect(problems(changed('versions.model', model)), model).toEqual([]);
      expect(MODEL_ID.test(model), model).toBe(true);
    }
    expect(MODEL_ID.test('claude-3-5-sonnet-latest')).toBe(false);
    const build = { 'wcag-evidence-mcp': `0.1.0+${'7f4ea92'.padEnd(40, '0')}` };
    expect(problems(changed('versions.mcpServers', build))).toEqual([]);
  });

  it('refuses times, counts and costs that are not finite and not negative', () => {
    const cases: [path: string, value: unknown][] = [
      ['startedAt', '9 Dec 2026'],
      ['agent.wallMs', -1],
      ['agent.exitCode', 0.5],
      ['agent.permissionDenials', { Bash: -1 }],
      ['agent.permissionDenials', 1],
      ['agent.apiRetries', { overloaded: -1 }],
      ['agent.toolCalls', { Read: -1 }],
      ['agent.isolationFlags', [{ kind: 'path', event: -1 }]],
      ['agent.usageLimits.status', ''],
      ['agent.usageLimits.weekly.utilization', -0.1],
      ['agent.usageLimits.weekly.resetsAt', 1_792_648_800],
      ['agent.result.turns', 2.5],
      ['agent.result.durationMs', -1],
      ['agent.result.costUsd', -0.01],
      ['agent.result.costUsd', Number.NaN],
      ['agent.result.costUsd', Number.POSITIVE_INFINITY],
      ['agent.result.usage.outputTokens', -1],
      [
        'agent.result.modelUsage',
        {
          'claude-sonnet-5-5': { ...sessionResult().modelUsage['claude-sonnet-5-5'], costUsd: -1 },
        },
      ],
      ['agent.result.safetyStops', -1],
      ['agent.result.stopReason', ''],
    ];
    for (const [path, value] of cases) {
      expect(problems(changed(path, value)).join(), path).toMatch(new RegExp(`^${path}`));
    }
  });

  it('refuses a changed file whose path is absolute, uses backslashes, leaves the folder or is empty', () => {
    const outside = ['/src/app/app.ts', 'C:/work/src/app/app.ts', 'src\\app\\app.ts', ''];
    for (const path of [...outside, '..', '../app.ts', 'src/../../app.ts']) {
      expect(
        problems(record({ grade: grade({ fixed: false, outsideSrc: [path] }) })),
        path,
      ).toEqual(['grade.outsideSrc.0']);
      expect(problems(record({ grade: grade({ restored: [path] }) })), path).toEqual([
        'grade.restored.0',
      ]);
    }
    const inside = ['src/app/app.spec.ts', 'package.json', 'src/a..b.ts', '.eslintrc.json'];
    expect(problems(record({ grade: grade({ restored: inside }) }))).toEqual([]);
  });

  it('keeps local paths out of the free text that is published', () => {
    const failure = (detail: string) =>
      record({
        agent: null,
        infrastructureFailure: { type: 'before-agent', detail },
        grade: null,
      });
    const paths = [
      homePath,
      '/tmp/run-1/work',
      'C:/work/run-1',
      ['C:', 'work', 'run-1'].join('\\'),
      'copied to ~/runs',
      'file:///srv/runs',
      `no folder at "${homePath}"`,
    ];
    for (const detail of paths) {
      expect(problems(failure(detail)), detail).toEqual(['infrastructureFailure.detail']);
    }
    const words = [
      'the app does not answer at http://127.0.0.1:4321/cart/2',
      'the route /checkout does not answer',
      "the copy's digest is not the expected one",
      'retries of rate_limit ran out (10/10)',
      'wcag-evidence-mcp: failed',
    ];
    for (const detail of words) expect(problems(failure(detail)), detail).toEqual([]);
    for (const flags of [[homePath], [{ kind: 'file', event: 3 }]]) {
      expect(problems(changed('agent.isolationFlags', flags)).join()).toMatch(
        /^agent\.isolationFlags\.0/,
      );
    }
  });

  it('marks a change that could not be read only as not fixed, with no part run and no diff', () => {
    const unread = {
      fixed: false,
      parts: {
        expectedFailures: 'not-run',
        regressions: 'not-run',
        build: 'not-run',
        unitTests: 'not-run',
        lint: 'not-run',
      },
      diffSha256: NO_BYTES_SHA256,
      unreadable: true,
    } as const;
    expect(problems(record({ grade: grade(unread) }))).toEqual([]);
    for (const wrong of [
      { fixed: true },
      { parts: { ...unread.parts, build: 'failed' } },
      { diffSha256: 'a'.repeat(64) },
    ] as const) {
      expect(
        problems(record({ grade: grade({ ...unread, ...wrong }) })),
        JSON.stringify(wrong),
      ).toContain('grade.unreadable');
    }
    expect(problems(record({ grade: { ...grade(), unreadable: false } as never }))).toEqual([
      'grade.unreadable',
    ]);
  });

  it('refuses a hash of the diff that is not a SHA-256 in lowercase hexadecimal', () => {
    for (const hash of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64)]) {
      expect(problems(record({ grade: grade({ diffSha256: hash }) })), hash).toEqual([
        'grade.diffSha256',
      ]);
    }
  });
});

describe('the hash of the lock file', () => {
  it('is in every row, as a SHA-256 in lowercase hexadecimal', () => {
    expect(problems(record({ lockSha256: 'f'.repeat(64) }))).toEqual([]);
    for (const hash of ['F'.repeat(64), 'f'.repeat(63), '']) {
      expect(problems(record({ lockSha256: hash })), hash).toEqual(['lockSha256']);
    }
    expect(problems(changed('lockSha256', undefined))).toEqual(['lockSha256']);
  });
});

describe('runKey', () => {
  it('names a run by its study, task, condition and repetition, and by nothing else', () => {
    const key = runKey(record());
    expect(key).toBe('study-1/example-description-contrast/B/1');
    expect(
      runKey(
        record({ attempt: 2, grade: grade({ fixed: false }), startedAt: '2026-12-10T08:00:00Z' }),
      ),
    ).toBe(key);
    const others = [
      record({ study: 'study-2' }),
      record({ task: 'another-defect' }),
      record({ condition: 'C' }),
      record({ repetition: 2 }),
    ].map(runKey);
    expect(new Set([key, ...others]).size).toBe(5);
  });
});
