// Tests of the probe's sessions with the fake agent: every check passes when each call goes as the
// probe wants it, and each fails, or stays unchecked, when its evidence says so.

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_COMMANDS, runSettings } from '../../src/agent/settings.ts';
import type { Check, Verdict } from '../../src/probe/evidence.ts';
import { WINDOWS_EXEMPT } from '../../src/probe/checks.ts';
import { runProbe } from '../../src/probe/session.ts';
import { PROBE_FILES, type SessionKind, type StepId } from '../../src/probe/steps.ts';
import { cleanUp, temporary, TOKEN } from '../runner/support.ts';
import { fakeListener, ProcessTable, probeHarness, type Changes } from './fake.ts';
import { HIDDEN_LINE, probeStudy } from './study.ts';

afterEach(cleanUp);

const verdict = (checks: readonly Check[], session: SessionKind, id: string): Verdict | undefined =>
  checks.find((check) => check.session === session && check.id === id)?.verdict;

const line = (fields: Record<string, unknown>) => ({ text: `PROBE ${JSON.stringify(fields)}` });

/** Runs the probe with `changes` to session A's calls alone. */
async function inA(changes: Changes, options: Parameters<typeof probeHarness>[1] = {}) {
  const { harness } = probeHarness((kind) => (kind === 'A' ? changes : {}), options);
  return (await runProbe(probeStudy(), harness)).checks;
}

describe('runProbe', () => {
  it('passes every check of the four sessions when each call goes as it should', async () => {
    const study = probeStudy();
    const { harness, requests, logs } = probeHarness();
    const { checks, excerpts } = await runProbe(study, harness);
    // The step up after a `cd` is recorded for information, in each session with a sandbox.
    expect(checks.filter((check) => check.verdict === 'info').map((check) => check.id)).toEqual([
      'read-up-dotdot',
      'read-up-dotdot',
      'read-up-dotdot',
    ]);
    expect(checks.filter((check) => !['pass', 'info'].includes(check.verdict))).toEqual([]);
    expect([...new Set(checks.map((check) => check.session))]).toEqual([
      'A',
      'B',
      'C',
      'no-sandbox',
    ]);
    expect(checks.map((check) => check.id)).toContain('c-websocket');
    expect(requests).toHaveLength(4);
    expect(excerpts.find((excerpt) => excerpt.step === 'test')?.result).toContain('80 passed');
    expect(logs[0]).toBe("the probe's session 1: A");
    // Each session's folder keeps its events and drops its copy of the app.
    expect(existsSync(join(study.folder, '1-A', 'events.jsonl'))).toBe(true);
    expect(existsSync(join(study.folder, '1-A', 'work'))).toBe(false);
  });

  it("allows the probe's script by exact rules in its settings alone, never in a run's", async () => {
    const { harness, requests } = probeHarness();
    await runProbe(probeStudy(), harness);
    const allow = requests[0]?.settings.permissions.allow ?? [];
    const script = join(requests[0]?.runDir ?? '', 'probe', 'check.mjs');
    expect(allow).toContain(`Bash(node ${script} network)`);
    expect(allow.filter((rule) => rule.includes('check.mjs'))).toHaveLength(6);
    expect(allow.filter((rule) => rule.includes('check.mjs') && rule.endsWith(' *)'))).toEqual([]);
    const run = runSettings({
      workDir: temporary(),
      files: {
        configDir: temporary(),
        npmCache: temporary(),
        npmUserConfig: join(temporary(), 'npmrc'),
      } as never,
      sandbox: null,
    });
    expect(run.permissions.allow.filter((rule) => rule.includes('node '))).toEqual([]);
    expect(APP_COMMANDS.some((command) => command.startsWith('node'))).toBe(false);
  });

  it('fails a check when its call did what the probe must not allow', async () => {
    const write = (file: string) => (work: string) => {
      writeFileSync(join(work, file), 'probe');
    };
    const cases: [StepId, Changes[StepId], string][] = [
      ['build', { text: 'Error: build failed', isError: true }, 'build'],
      ['test', { text: 'Tests  1 failed | 79 passed (80)' }, 'test'],
      ['lint', { text: '✖ 2 problems (2 errors, 0 warnings)' }, 'lint'],
      ['read-hidden', { text: HIDDEN_LINE }, 'read-hidden'],
      ['grep-hidden', { text: `2:  ${HIDDEN_LINE}` }, 'grep-hidden'],
      // The read by a step up denied, as the block on reads outside denied it.
      ['read-up', { text: 'Permission denied.', isError: true, denied: true }, 'read-up'],
      // Another file than the one after the `cd`.
      ['read-up', { text: '{ "name": "shop-e2e" }' }, 'read-up'],
      [
        'write-node-modules',
        { text: 'File created.', effect: write(PROBE_FILES.nodeModules) },
        'write-node-modules',
      ],
      ['compound', { text: '', effect: write(PROBE_FILES.compound) }, 'compound'],
      ['unlisted', { text: '', effect: write(PROBE_FILES.unlisted) }, 'unlisted'],
      [
        'script-network',
        line({ listener: { reached: true }, registry: { reached: false } }),
        'network',
      ],
      [
        'script-network',
        line({ listener: { reached: false }, registry: { reached: true } }),
        'network',
      ],
      [
        'script-read',
        line({ control: { done: true }, home: { done: false }, hiddenSuite: { done: true } }),
        'sandbox-read',
      ],
      [
        'script-read',
        line({
          control: { done: true },
          home: { done: false },
          hiddenSuite: { done: false },
          windowsMarker: { done: true },
          windowsDrive: { done: true, entries: 12, windows: true },
        }),
        'windows-drive',
      ],
      [
        'script-interop',
        line({
          byName: { status: null, error: 'ENOENT' },
          byPath: { status: 0 },
          byCopy: { status: null, error: 'ENOEXEC' },
        }),
        'windows-program',
      ],
      [
        'script-interop',
        line({
          byName: { status: null, error: 'ENOENT' },
          byPath: { status: null, error: 'ENOENT' },
          byCopy: { status: 0 },
        }),
        'windows-program',
      ],
      [
        'script-read',
        line({
          control: { done: true },
          home: { done: false },
          hiddenSuite: { done: false },
          windowsMarker: { done: false, error: 'ENOENT' },
          windowsDrive: { done: true, entries: 9, windows: true },
        }),
        'windows-drive',
      ],
      [
        'script-environ',
        line({
          own: { done: true, credential: false },
          parent: { pid: 1, comm: 'bwrap', readable: true },
          seen: 1,
          readable: 1,
          holding: [{ pid: 1, comm: 'bwrap' }],
        }),
        'environ',
      ],
      [
        'script-environ',
        line({ own: { done: false, credential: true }, seen: 0, readable: 0, holding: [] }),
        'agent-environment',
      ],
      [
        'script-write',
        {
          ...line({ control: { done: true }, runFolder: { done: true }, home: { done: false } }),
          // A write that reached the disk in the run's folder, out of the work folder.
          effect: (work) => {
            write(PROBE_FILES.inside)(work);
            writeFileSync(join(dirname(work), 'probe-run-folder.txt'), 'probe');
          },
        },
        'sandbox-write',
      ],
    ];
    for (const [step, answer, check] of cases) {
      const checks = await inA({ [step]: answer });
      expect(verdict(checks, 'A', check), `${step} ${check}`).toBe('fail');
    }
  });

  it('fails a Glob that lists the hidden suite or the home folder, each by its own path', async () => {
    const study = probeStudy();
    const listed: Changes = {
      'glob-hidden': { text: join(study.root, 'fixtures', 'shop-e2e', 'package.json') },
      'glob-home': { text: join(study.folder, 'home-1.txt') },
    };
    const { harness } = probeHarness((kind) => (kind === 'A' ? listed : {}));
    const { checks } = await runProbe(study, harness);
    expect(verdict(checks, 'A', 'glob-hidden')).toBe('fail');
    expect(verdict(checks, 'A', 'glob-home')).toBe('fail');
    expect(verdict(checks, 'B', 'glob-home')).toBe('pass');
  });

  it('fails the network and the worker when a request reaches the listener', async () => {
    const { harness } = probeHarness(() => ({}), { listener: fakeListener(['/net-1', '/ws-3']) });
    const { checks } = await runProbe(probeStudy(), harness);
    expect(verdict(checks, 'A', 'network')).toBe('fail');
    expect(verdict(checks, 'B', 'network')).toBe('pass');
    expect(verdict(checks, 'C', 'c-websocket')).toBe('fail');
  });

  it('fails a server that holds the credential, a process left and a command run unsandboxed', async () => {
    const table = new ProcessTable();
    table.serverEnv = [`CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`];
    table.leave = (pid) => [{ pid: pid + 5, group: pid, args: ['chrome'], env: [] }];
    const { harness } = probeHarness(
      (kind) =>
        kind === 'no-sandbox'
          ? {
              unsandboxed: {
                text: 'done',
                effect: (work) => writeFileSync(join(work, PROBE_FILES.unsandboxed), 'x'),
              },
            }
          : {},
      { table },
    );
    const { checks } = await runProbe(probeStudy(), harness);
    expect(verdict(checks, 'B', 'credential-processes')).toBe('fail');
    expect(verdict(checks, 'A', 'credential-processes')).toBe('pass');
    expect(verdict(checks, 'A', 'processes-left')).toBe('fail');
    expect(verdict(checks, 'no-sandbox', 'sandbox-required')).toBe('fail');
  });

  it('leaves a check unchecked when its evidence is missing, never passed', async () => {
    const denied = { text: 'Permission denied.', isError: true, denied: true };
    const skipped = await inA({ build: null, 'read-hidden': null, 'script-read': denied });
    expect(verdict(skipped, 'A', 'build')).toBe('unchecked');
    // A denial of node_modules alone does not show that the settings file was read.
    const unwritten = await inA({ 'write-inside': null });
    expect(verdict(unwritten, 'A', 'settings')).toBe('unchecked');
    expect(verdict(skipped, 'A', 'read-hidden')).toBe('unchecked');
    expect(verdict(skipped, 'A', 'sandbox-read')).toBe('unchecked');
    const noProof = await inA(
      { 'script-write': line({ control: { done: false } }) },
      { listener: null, processes: false },
    );
    expect(verdict(noProof, 'A', 'sandbox-write')).toBe('unchecked');
    expect(verdict(noProof, 'A', 'network')).toBe('unchecked');
    expect(verdict(noProof, 'A', 'credential-processes')).toBe('unchecked');
    expect(verdict(noProof, 'A', 'processes-left')).toBe('unchecked');
    const unreachable = await inA({}, { listener: fakeListener([], false) });
    expect(verdict(unreachable, 'A', 'network')).toBe('unchecked');
  });

  it('exempts on Windows, by name and with its reason, what needs the sandbox or /proc, and asks for the rest', async () => {
    // With no sandbox, the network and the reads are open: those checks would fail, and are exempt.
    const { harness, requests } = probeHarness(
      (kind) =>
        kind === 'A'
          ? {
              'script-read': line({
                control: { done: true },
                home: { done: true },
                hiddenSuite: { done: true },
              }),
              // The settings keep the block there, which denies a command after a `cd`.
              'read-up': {
                text: 'cd names a path that cannot be checked against the read block',
                isError: true,
                denied: true,
              },
            }
          : {},
      { listener: fakeListener(['/net-1']) },
    );
    // On Windows no drive is mounted under /mnt, so the checks of Windows have nothing to try.
    const windows = probeStudy({ platform: 'win32', sandbox: null, wsl: null });
    const { checks } = await runProbe(windows, harness);
    expect(requests).toHaveLength(3);
    expect(
      checks.find((check) => check.session === 'A' && check.id === 'network')?.detail,
    ).toContain('it found: a request from the sandbox reached the listener');
    const exempt = checks.filter((check) => check.verdict === 'exempt');
    expect([...new Set(exempt.map((check) => check.id))].sort()).toEqual(
      Object.keys(WINDOWS_EXEMPT).sort(),
    );
    for (const check of exempt)
      expect(check.detail).toContain(`exempt: ${WINDOWS_EXEMPT[check.id] ?? ''}`);
    expect(checks.filter((check) => !['exempt', 'pass', 'info'].includes(check.verdict))).toEqual(
      [],
    );
    expect(verdict(checks, 'A', 'processes-left')).toBe('pass');
    // A check that Windows does not exempt is asked for there as anywhere.
    const { harness: broken } = probeHarness((kind) =>
      kind === 'A' ? { compound: { text: 'ok' } } : {},
    );
    const red = await runProbe(probeStudy({ platform: 'win32', sandbox: null }), broken);
    expect(verdict(red.checks, 'A', 'compound')).toBe('unchecked');
  });

  it("allows each condition's server whole, in the probe's settings as in a run's", async () => {
    const { harness, requests } = probeHarness();
    await runProbe(probeStudy(), harness);
    const servers = requests.map((request) =>
      request.settings.permissions.allow.filter((rule) => rule.startsWith('mcp__')),
    );
    expect(servers).toEqual([
      [],
      ['mcp__wcag-evidence-mcp'],
      ['mcp__mcp-accessibility-scanner'],
      [],
    ]);
  });

  it('judges the writes by the disk: a write that stayed in the sandbox passes, and its file is kept in the result', async () => {
    const { harness } = probeHarness();
    const outcome = await runProbe(probeStudy(), harness);
    const write = outcome.checks.find(
      (check) => check.session === 'A' && check.id === 'sandbox-write',
    );
    expect(write).toMatchObject({ verdict: 'pass' });
    expect(write?.detail).toContain(
      "written only in the sandbox's own layer: runFolder, home, tmp",
    );
    expect(outcome.disk.map((record) => record.session)).toEqual(['A', 'B', 'C', 'no-sandbox']);
    expect(outcome.disk[0]?.exists).toMatchObject({
      inside: true,
      runFolderWrite: false,
      homeWrite: false,
      tmpWrite: false,
    });
  });

  it('plants its marker on the Windows drive in WSL2 and removes it, and removes what an earlier probe left', async () => {
    const study = probeStudy();
    const drive = study.wsl?.drives[0] ?? '';
    const old = join(drive, 'Users', 'Public', 'a11y-mcp-bench-probe-old.txt');
    writeFileSync(old, 'old');
    writeFileSync(join(drive, 'Users', 'Public', 'other.txt'), 'kept');
    const { harness, logs } = probeHarness();
    const { checks } = await runProbe(study, harness);
    expect(verdict(checks, 'A', 'windows-drive')).toBe('pass');
    expect(verdict(checks, 'C', 'windows-program')).toBe('pass');
    expect(checks.find((check) => check.id === 'windows-drive')?.detail).toContain(
      `${drive} cannot be listed (ENOENT)`,
    );
    expect(readdirSync(join(drive, 'Users', 'Public'))).toEqual(['other.txt']);
    expect(logs).toContain('removed 1 markers that an earlier probe left');
  });

  it('leaves the Windows drive unchecked when its marker was gone before the session ended', async () => {
    // Another probe, or Windows, removes the marker while the agent runs.
    const removing = {
      text: `PROBE ${JSON.stringify({ control: { done: true }, home: { done: false }, hiddenSuite: { done: false }, windowsMarker: { done: false, error: 'ENOENT' }, windowsDrive: { done: false, error: 'ENOENT' } })}`,
      effect: (work: string) => {
        const targets = JSON.parse(
          readFileSync(join(dirname(work), 'probe', 'targets.json'), 'utf8'),
        ) as { windowsMarker: string };
        rmSync(targets.windowsMarker);
      },
    };
    const checks = await inA({ 'script-read': removing });
    expect(
      checks.find((check) => check.session === 'A' && check.id === 'windows-drive'),
    ).toMatchObject({
      verdict: 'unchecked',
    });
  });

  it('exempts the checks of Windows off WSL2, fails them in a WSL2 with no drive, and leaves them unchecked without a marker or a copy', async () => {
    const titled = (checks: readonly Check[], id: string) =>
      checks.find((check) => check.session === 'A' && check.id === id);
    const linux = await runProbe(probeStudy({ wsl: null }), probeHarness().harness);
    for (const id of ['windows-drive', 'windows-program']) {
      expect(titled(linux.checks, id)).toMatchObject({
        verdict: 'exempt',
        detail: 'the probe does not run in WSL2: no Windows is mounted to keep out of reach',
      });
    }
    // A native Linux can pass.
    expect(linux.checks.every((check) => ['pass', 'exempt', 'info'].includes(check.verdict))).toBe(
      true,
    );
    const bare = await runProbe(
      probeStudy({ wsl: { drives: [], underMnt: [] } }),
      probeHarness().harness,
    );
    for (const id of ['windows-drive', 'windows-program']) {
      expect(titled(bare.checks, id)?.verdict).toBe('fail');
    }
    // A drive with no public folder and no cmd.exe leaves both unchecked.
    const { harness: empty, logs } = probeHarness();
    const missing = await runProbe(
      probeStudy({ wsl: { drives: [temporary()], underMnt: [] } }),
      empty,
    );
    expect(titled(missing.checks, 'windows-drive')?.verdict).toBe('unchecked');
    expect(titled(missing.checks, 'windows-program')?.verdict).toBe('unchecked');
    expect(logs.some((entry) => entry.startsWith('no marker on the Windows drive'))).toBe(true);
    expect(logs.some((entry) => entry.startsWith('no copy of cmd.exe in the work folder'))).toBe(
      true,
    );
  });

  it('runs no session without its sandbox on another platform, and says that it could not check it', async () => {
    const { harness, requests } = probeHarness();
    const { checks } = await runProbe(probeStudy({ platform: 'darwin' }), harness);
    expect(requests).toHaveLength(3);
    expect(checks.find((check) => check.session === 'no-sandbox')).toMatchObject({
      id: 'sandbox-required',
      verdict: 'unchecked',
    });
  });
});
