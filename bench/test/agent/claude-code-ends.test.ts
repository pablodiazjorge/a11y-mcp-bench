// Tests of the Claude Code adapter, end to end against the fake agent of `fake-claude.ts`, which
// Node runs in place of Claude Code: no model, no network and no subscription. The real Claude
// Code runs only in the probe before the pilot (ADR 0014, section 8). This file holds the runs that end
// badly: at the time cap, with a process left behind, without reading the prompt, without
// their output, with a leaked credential or without starting.

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REDACTED, runClaudeCode } from '../../src/agent/claude-code.ts';
import { killTree } from '../../src/process-tree.ts';
import { cleanUp, fake, gone, play, request, testRoot, TOKEN, whenWritten } from './support.ts';

afterEach(cleanUp);

describe('runClaudeCode, when a run ends badly', () => {
  it('ends the whole process tree at the time cap', async () => {
    const run = request();
    const childPid = join(testRoot(), 'child.pid');
    play(run, 'hang', { childPid });
    const result = await runClaudeCode(fake({ timer: whenWritten(childPid) }), run);
    expect(result).toMatchObject({ limit: 'time', exitCode: null });
    expect(result.transcript.sessionId).toBe('fake-session');
    expect(await gone(Number(readFileSync(childPid, 'utf8')))).toBe(true);
  }, 20_000);

  it('ends the run after a grace when the output stays open past the kill', async () => {
    const run = request();
    const agentPid = join(testRoot(), 'agent.pid');
    const childPid = join(testRoot(), 'child.pid');
    play(run, 'hang', { childPid, agentPid });
    const result = await runClaudeCode(
      // A kill that misses, as one of a process that escaped the tree would.
      fake({ kill: () => undefined, timer: whenWritten(agentPid) }),
      run,
    );
    expect(result).toMatchObject({ limit: 'time', exitCode: null });
    killTree(Number(readFileSync(agentPid, 'utf8')));
    expect(await gone(Number(readFileSync(childPid, 'utf8')))).toBe(true);
  }, 20_000);

  it('ends what the agent left running after a normal end too, outside Windows', async () => {
    const kills: [number | undefined, NodeJS.Platform][] = [];
    for (const platform of ['linux', 'win32'] as const) {
      const run = request();
      const childPid = join(testRoot(), 'child.pid');
      play(run, 'orphan', { childPid });
      const result = await runClaudeCode(
        fake({ platform, kill: (pid, on) => kills.push([pid, on]) }),
        run,
      );
      expect(result).toMatchObject({ exitCode: 0, limit: null });
      // The fake kill ended nothing; the test ends the orphan itself.
      killTree(Number(readFileSync(childPid, 'utf8')));
      cleanUp();
    }
    expect(kills.map(([pid, platform]) => [typeof pid, platform])).toEqual([['number', 'linux']]);
  }, 20_000);

  it.runIf(process.platform !== 'win32')(
    'leaves no process of the run behind, outside Windows',
    async () => {
      const run = request();
      const childPid = join(testRoot(), 'child.pid');
      play(run, 'orphan', { childPid });
      await runClaudeCode(fake(), run);
      expect(await gone(Number(readFileSync(childPid, 'utf8')))).toBe(true);
    },
    20_000,
  );

  it('gives the prompt to an agent that ends without reading it', async () => {
    const run = request({ prompt: 'x'.repeat(4_000_000) });
    play(run, 'no-stdin');
    const result = await runClaudeCode(fake(), run);
    expect(result).toMatchObject({ exitCode: 0, limit: null, startError: null });
    expect(result.transcript.sessionId).toBeNull();
  });

  for (const file of ['events.jsonl', 'stderr.txt']) {
    it(`fails the run, without hanging, when ${file} cannot be written`, async () => {
      const run = request();
      play(run, 'fix');
      // A folder in the place of the file: the stream cannot open it.
      mkdirSync(join(run.runDir, file));
      await expect(runClaudeCode(fake(), run)).rejects.toThrow(
        new RegExp(`output could not be written: .*${file.replace('.', '[.]')}`),
      );
    }, 20_000);
  }

  for (const [scenario, file] of [
    ['leak-events', 'events'],
    ['leak-stderr', 'stderr'],
  ] as const) {
    it(`redacts a credential that the agent prints in its ${file} alone`, async () => {
      const run = request();
      play(run, scenario);
      const result = await runClaudeCode(fake(), run);
      expect(result.credentialLeaked).toBe(true);
      const text = readFileSync(result.files[file], 'utf8');
      expect(text).not.toContain(TOKEN);
      expect(text).toContain(REDACTED);
    });
  }

  it('reports an agent that cannot start', async () => {
    const run = request();
    const result = await runClaudeCode({ executable: join(testRoot(), 'no-such-claude') }, run);
    expect(result.startError).toMatch(/ENOENT/);
    expect(result.exitCode).toBeNull();
    expect(result.transcript.sessionId).toBeNull();
  });
});
