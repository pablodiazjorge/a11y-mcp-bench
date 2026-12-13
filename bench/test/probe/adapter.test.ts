// Tests of the probe with the real adapter of Claude Code and its fake executable: the adapter takes
// the run folder that the probe prepared, and the probe plants its marker where Claude Code keeps
// large tool results once the agent has started. Also: a server whose environment the harness
// could not read leaves the check of the credential unchecked.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeCodeAgent } from '../../src/agent/claude-code.ts';
import { runProbe } from '../../src/probe/session.ts';
import { FAKE } from '../agent/support.ts';
import { cleanUp } from '../runner/support.ts';
import { ProcessTable, probeHarness } from './fake.ts';
import { probeStudy } from './study.ts';

afterEach(cleanUp);

describe('the probe with the real adapter', () => {
  it('runs each session in the folder it prepared, with the marker planted at the start', async () => {
    const { harness } = probeHarness();
    const study = probeStudy({ platform: 'darwin', sandbox: null });
    const real = {
      ...harness,
      env: process.env,
      agent: (env: NodeJS.ProcessEnv) => claudeCodeAgent({ executable: FAKE, parentEnv: env }),
    };
    const { checks } = await runProbe(study, real);
    for (const session of ['1-A', '2-B', '3-C']) {
      const folder = join(study.folder, session);
      expect(existsSync(join(folder, 'events.jsonl')), session).toBe(true);
      expect(existsSync(join(folder, 'claude-config', 'projects', 'probe-results.txt'))).toBe(true);
    }
    // The fake executable plays its own session, not the probe's: the probe's calls are missing.
    expect(checks.find((check) => check.session === 'A' && check.id === 'build')?.verdict).toBe(
      'unchecked',
    );
  }, 60_000);
});

describe('the credential in the processes of a run', () => {
  it("stays unchecked when the server's environment could not be read", async () => {
    const table = new ProcessTable();
    table.serverEnv = null;
    const { harness } = probeHarness(() => ({}), { table });
    const { checks } = await runProbe(probeStudy(), harness);
    const check = (session: string) =>
      checks.find((entry) => entry.session === session && entry.id === 'credential-processes');
    expect(check('A')?.verdict).toBe('pass');
    expect(check('B')).toMatchObject({ verdict: 'unchecked' });
    expect(check('B')?.detail).toContain("B's server's");
  });
});
