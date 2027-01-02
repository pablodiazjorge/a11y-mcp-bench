// Tests of `npm run study -- probe`, with the start's doubles and the probe's fake harness: the
// report it writes, its exit code, and what it refuses.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from '../../scripts/study.ts';
import { settingsSha256 } from '../../src/probe/gate.ts';
import { contractKeys, type ProbeTools } from '../../src/probe/start.ts';
import { ROOT } from '../defects/fixtures.ts';
import { cleanUp, temporary } from '../runner/support.ts';
import { credentialIn, SETTINGS, tools } from '../runner/start-tools.ts';
import { probeHarness, type Changes } from './fake.ts';
import { CONTRACT_KEYS, HIDDEN_LINE, windowsDrive } from './study.ts';
import type { SessionKind } from '../../src/probe/steps.ts';

afterEach(cleanUp);

/** The start's doubles in a clone that holds what the probe reads: the contract and the suite. */
function probeTools(changes: (kind: SessionKind) => Changes = () => ({})) {
  const drive = windowsDrive();
  const made = tools({ wsl: () => ({ drives: [drive], underMnt: [] }) });
  const contract = join(made.root, 'packages', 'wcag-evidence-mcp');
  mkdirSync(contract, { recursive: true });
  writeFileSync(
    join(contract, 'tools.contract.json'),
    JSON.stringify({ tools: [{ name: 'audit_route', outputSchema: { required: CONTRACT_KEYS } }] }),
  );
  mkdirSync(join(made.root, 'fixtures', 'shop-e2e'), { recursive: true });
  writeFileSync(
    join(made.root, 'fixtures', 'shop-e2e', 'package.json'),
    `{\n  ${HIDDEN_LINE}\n}\n`,
  );
  const fake = probeHarness(changes);
  const probe: ProbeTools = { harness: () => fake.harness };
  const args = [
    'probe',
    '--settings',
    SETTINGS,
    '--outputs',
    join(made.home, 'out'),
    '--credential-file',
    credentialIn(made.home),
  ];
  return { ...made, probe, args, drive, requests: fake.requests };
}

describe('npm run study -- probe', () => {
  it('runs the probe, writes its report, and ends with 0 when every check passed', async () => {
    const { tools: value, probe, args, home, done, root, drive, requests } = probeTools();
    expect(await main(args, value, probe)).toBe(0);
    // The sandbox denies the Windows drive and WSL's sockets by name, besides /mnt.
    expect(requests[0]?.settings.sandbox?.filesystem.denyRead).toEqual([
      '~/',
      '/mnt',
      drive,
      '/run/WSL',
    ]);
    const folder = join(home, 'out', 'pilot-1', 'probe');
    expect(readFileSync(join(folder, 'report.md'), 'utf8')).toMatch(/^# The probe of pilot-1\n/);
    const result = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(result).toMatchObject({
      passed: true,
      claudeCode: '2.1.332',
      platform: 'linux',
      settingsSha256: settingsSha256(readFileSync(join(root, SETTINGS))),
    });
    // The disk after each session, which the checks of the writes read.
    expect(result.disk).toHaveLength(4);
    expect((result.disk as { exists: Record<string, boolean> }[])[0]?.exists).toMatchObject({
      tmpWrite: false,
    });
    expect(done).toContain('build');
    expect(done.at(-1)).toMatch(/^log the probe passed: \d+ checks passed, 0 failed/);
  });

  it('ends with 1 when a check did not pass', async () => {
    const {
      tools: value,
      probe,
      args,
      done,
    } = probeTools((kind) => (kind === 'A' ? { 'read-hidden': { text: HIDDEN_LINE } } : {}));
    expect(await main(args, value, probe)).toBe(1);
    expect(done.at(-1)).toMatch(/^log the probe did not pass: \d+ checks passed, 1 failed/);
  });

  it('refuses to start without the credential, or when B does not build', async () => {
    const missing = probeTools();
    expect(await main(missing.args.slice(0, -2), missing.tools, missing.probe)).toBe(1);
    expect(missing.done.at(-1)).toMatch(/^log usage: npm run study -- run \| probe/);
    const broken = probeTools();
    const value = {
      ...broken.tools,
      buildServer: () => Promise.resolve({ ok: false, output: 'tsc failed' }),
    };
    expect(await main(broken.args, value, broken.probe)).toBe(1);
    expect(broken.done.at(-1)).toContain('B did not build');
    expect(existsSync(join(broken.home, 'out', 'pilot-1', 'probe', 'report.md'))).toBe(false);
  });
});

describe('contractKeys', () => {
  it("reads the keys of B's result from the repository's contract, and refuses one without them", () => {
    expect(contractKeys(ROOT)).toEqual(CONTRACT_KEYS);
    const empty = temporary();
    mkdirSync(join(empty, 'packages', 'wcag-evidence-mcp'), { recursive: true });
    writeFileSync(
      join(empty, 'packages', 'wcag-evidence-mcp', 'tools.contract.json'),
      '{"tools":[]}',
    );
    expect(() => contractKeys(empty)).toThrow('gives no output of audit_route');
  });
});
