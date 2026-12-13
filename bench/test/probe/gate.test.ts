// Tests of the gate of the pilot and of the study on the probe: they start only after a probe that
// passed with the same settings file and the same Claude Code.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeRefusal, probeResult, settingsSha256 } from '../../src/probe/gate.ts';
import { INSTALL_DONE, startStudy, StartRefused, type StartTools } from '../../src/runner/start.ts';
import { credentialIn, SETTINGS, tools } from '../runner/start-tools.ts';
import { cleanUp, defect, settings, temporary } from '../runner/support.ts';

afterEach(cleanUp);

const HASH = settingsSha256(Buffer.from('{"study":"pilot-1"}'));

/** Outputs whose probe wrote `result`, as text. */
function outputs(result: string | null): string {
  const folder = temporary();
  if (result !== null) {
    mkdirSync(dirname(probeResult(folder)), { recursive: true });
    writeFileSync(probeResult(folder), result);
  }
  return folder;
}

const TARGET = {
  settingsSha256: HASH,
  claudeCode: '2.1.332',
  head: 'c0ffee0000000000000000000000000000000000',
  platform: 'linux' as NodeJS.Platform,
};

const stamp = (changes: Record<string, unknown> = {}) =>
  JSON.stringify({ passed: true, mode: 'full', ...TARGET, ...changes });

describe('probeRefusal', () => {
  it('lets a study start after a probe that passed with its settings, Claude Code, commit and platform', () => {
    expect(probeRefusal(outputs(stamp()), TARGET)).toBeNull();
  });

  it('refuses no probe, an unreadable one, one that failed, or one that ran with something else', () => {
    const cases: [string | null, RegExp][] = [
      [null, /^no probe has run for these outputs/],
      ['{not json', /cannot be read/],
      [stamp({ passed: false }), /^the last probe did not pass/],
      [stamp({ settingsSha256: 'b'.repeat(64) }), /^the settings file changed since the probe/],
      [
        stamp({ claudeCode: '2.1.330' }),
        /^the probe ran with Claude Code 2\.1\.330, not 2\.1\.332/,
      ],
      [stamp({ head: 'decade' }), /^the code changed since the probe, which ran on commit decade/],
      [stamp({ platform: 'darwin' }), /^the probe ran on darwin in its full mode, not on linux/],
    ];
    for (const [result, refusal] of cases) {
      expect(probeRefusal(outputs(result), TARGET), String(result)).toMatch(refusal);
    }
    expect(settingsSha256(Buffer.from(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('takes a probe in its Windows mode on Windows alone, and a full one elsewhere', () => {
    const windows = stamp({ platform: 'win32', mode: 'windows' });
    expect(probeRefusal(outputs(windows), { ...TARGET, platform: 'win32' })).toBeNull();
    expect(probeRefusal(outputs(windows), TARGET)).toMatch(
      /^the probe ran on win32 in its windows mode/,
    );
    expect(
      probeRefusal(outputs(stamp({ platform: 'win32' })), { ...TARGET, platform: 'win32' }),
    ).toMatch(/in its full mode, not on win32/);
  });
});

describe('startStudy and the probe', () => {
  it('refuses a pilot whose probe is missing, before it builds or runs anything', async () => {
    const { tools: value, home, done } = tools();
    rmSync(probeResult(join(home, 'out', 'pilot-1')));
    const start = startStudy(value, SETTINGS, join(home, 'out'), credentialIn(home));
    await expect(start).rejects.toThrow(StartRefused);
    await expect(start).rejects.toThrow(/^the pilot may not run: no probe has run/);
    expect(done.filter((line) => line === 'build' || line.startsWith('check'))).toEqual([]);
  });

  it('refuses a study whose settings file changed since its probe', async () => {
    const { tools: value, home } = tools({}, { mode: 'study', study: 'study-1' });
    const study = {
      ...value,
      defects: () => [
        { ...defect('alpha'), metadata: { ...defect('alpha').metadata, kind: 'study' } },
      ],
    } as StartTools;
    writeFileSync(join(home, 'out', 'study-1', INSTALL_DONE), '');
    // Valid settings, with another seed than those of the probe.
    writeFileSync(
      join(value.root, SETTINGS),
      JSON.stringify(settings({ mode: 'study', study: 'study-1', seed: 99 })),
    );
    await expect(
      startStudy(study, SETTINGS, join(home, 'out'), credentialIn(home)),
    ).rejects.toThrow(/^the study may not run: the settings file changed since the probe/);
  });
});
