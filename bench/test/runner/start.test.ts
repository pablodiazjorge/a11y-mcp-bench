// Tests of the runner's start and of its command line, with the tools of the outside given as
// doubles: no install, no lock of the real checkout, no build and no grader.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from '../../scripts/study.ts';
import { readRuns } from '../../src/runs/store.ts';
import {
  CREDENTIAL_VARIABLES,
  ensureInstall,
  INSTALL_DONE,
  outputsFolder,
  runnerEntries,
  startStudy,
  StartRefused,
  type LockInputs,
  type ServerInfo,
  type StartTools,
} from '../../src/runner/start.ts';
import { layout } from '../../src/runner/layout.ts';
import type { RunCheck } from '../../src/study/before-run.ts';
import { appendRun } from '../../src/runs/store.ts';
import {
  BASELINE,
  cleanUp,
  defect,
  fakeAgent,
  harness,
  settings,
  temporary,
  TOKEN,
} from './support.ts';

afterEach(cleanUp);

const SETTINGS = 'bench/study/test.json';

/** The credential file of the tests, in their home folder, as the runner asks outside Windows. */
const credentialIn = (home: string) => join(home, 'credential');

/** Tools of the outside, as doubles, in a checkout and a home of their own; and what they did. */
function tools(changes: Partial<StartTools> = {}, settingsChanges = {}) {
  const root = temporary();
  const home = temporary();
  mkdirSync(join(root, 'bench', 'study'), { recursive: true });
  writeFileSync(credentialIn(home), `${CREDENTIAL_VARIABLES.subscription}=${TOKEN}\n`);
  writeFileSync(join(root, SETTINGS), JSON.stringify(settings(settingsChanges)));
  const done: string[] = [];
  const inputs: LockInputs = {
    claudeCode: { executable: '/clone/node_modules/claude', version: '2.1.332' },
    browser: {
      path: '/cache/ms-playwright/chromium_headless_shell-1255/linux64/shell',
      version: '159.0.8154.6',
      folder: '/cache/ms-playwright',
    },
    cManifest: '/clone/node_modules/c/package.json',
    re2Binary: '/clone/node_modules/re2/build/Release/re2.node',
  };
  let built = false;
  const info: ServerInfo = {
    node: '/usr/bin/node',
    files: { b: '/clone/b.js', c: '/clone/node_modules/c/cli.js', cManifest: inputs.cManifest },
    versions: { 'wcag-evidence-mcp': '0.1.0+2e6aef2', 'mcp-accessibility-scanner': '6.0.0' },
  };
  const value: StartTools = {
    root,
    env: { OTHER: 'kept' },
    fileMode: () => 0o100600,
    platform: 'linux',
    home,
    defects: () => [defect('alpha'), defect('beta')],
    installApp: (folder) => {
      done.push('install');
      mkdirSync(folder, { recursive: true });
      return Promise.resolve(folder);
    },
    lockInputs: () => inputs,
    // As the real one, which needs B's build.
    servers: () => {
      if (!built) throw new Error("B's build is not at /clone/b.js");
      return info;
    },
    writeLock: (_config, mode, path) => {
      done.push(`write ${mode}`);
      writeFileSync(path, '{}');
    },
    checkLock: (config, mode, lockFile): RunCheck => {
      done.push(`check ${mode} ${String(lockFile !== undefined)} ${String(config.entries.length)}`);
      return { ok: true, mode, lockSha256: 'd'.repeat(64) };
    },
    buildServer: () => {
      built = true;
      done.push('build');
      return Promise.resolve({ ok: true, output: '' });
    },
    baseline: (ms) => {
      done.push(`baseline ${String(ms)}`);
      return Promise.resolve({ ok: true, baseline: BASELINE });
    },
    harness: () => harness(fakeAgent()).harness,
    loop: (results) => ({
      append: (row) => {
        appendRun(results, row);
      },
      sleep: () => Promise.resolve(),
    }),
    log: (line) => done.push(`log ${line}`),
    ...changes,
  };
  return { tools: value, done, root, home };
}

describe('outputsFolder', () => {
  it('lies outside the checkout, inside the home folder, and names no task', () => {
    const { tools: value, root, home } = tools();
    const pilot = settings();
    expect(outputsFolder(value, join(home, 'out'), pilot, ['alpha']).outputs).toBe(
      join(home, 'out', 'pilot-1'),
    );
    expect(() => outputsFolder(value, join(root, 'out'), pilot, [])).toThrow('inside the checkout');
    expect(() => outputsFolder(value, temporary(), pilot, [])).toThrow(
      'must lie in the home folder',
    );
    expect(
      outputsFolder({ ...value, platform: 'win32' }, temporary(), pilot, []).outputs,
    ).toContain('pilot-1');
    expect(() => outputsFolder(value, join(home, 'alpha'), pilot, ['alpha'])).toThrow('name alpha');
    expect(() => outputsFolder(value, join(home, 'fixtures'), pilot, [])).toThrow('name fixtures');
  });
});

describe('ensureInstall', () => {
  it("makes a pilot's install once, and refuses a study with none", async () => {
    const { tools: value, done, home } = tools();
    const place = layout(join(home, 'pilot-1'));
    mkdirSync(place.outputs, { recursive: true });
    await ensureInstall(value, place, 'pilot');
    await ensureInstall(value, place, 'pilot');
    expect(done).toEqual(['install']);
    expect(existsSync(join(place.outputs, INSTALL_DONE))).toBe(true);
    const study = layout(join(home, 'study-1'));
    await expect(ensureInstall(value, study, 'study')).rejects.toThrow('has no install of the app');
  });
});

describe('runnerEntries', () => {
  it("freeze what the runner launches: Claude Code, the shell's revision, C, re2, the install and the values", () => {
    const { tools: value } = tools();
    const entries = runnerEntries(
      value.lockInputs(),
      layout(['', 'srv', 'out'].join('/')),
      settings(),
    );
    expect(entries.map((entry) => entry.name)).toEqual([
      'claude-code',
      'chromium',
      'server-c',
      're2-binary',
      'app-install',
      'model',
      'effort',
      'node',
    ]);
    expect(entries[1]).toMatchObject({ path: '/cache/ms-playwright/chromium_headless_shell-1255' });
  });
});

describe('startStudy', () => {
  it('checks, builds and grades its baseline in order, writes the pilot lock once, and runs the plan', async () => {
    const { tools: value, done, home } = tools();
    const end = await startStudy(value, SETTINGS, join(home, 'out'), credentialIn(home));
    expect(end.stopped).toBeNull();
    expect(done.slice(0, 6)).toEqual([
      'install',
      'write pilot',
      "log wrote the pilot's lock file, " + join(home, 'out', 'pilot-1', 'pilot.lock.json'),
      'check pilot true 23',
      'build',
      'baseline 600000',
    ]);
    const rows = readRuns(join(home, 'out', 'pilot-1', 'results.jsonl'));
    expect(rows).toHaveLength(12);
    expect(rows[0]?.versions.mcpServers).toEqual({
      'wcag-evidence-mcp': '0.1.0+2e6aef2',
      'mcp-accessibility-scanner': '6.0.0',
    });

    // A second start goes on from the rows: everything is finished, and the lock is not written again.
    const again = tools();
    const second = await startStudy(
      { ...again.tools, root: value.root, home },
      SETTINGS,
      join(home, 'out'),
      credentialIn(home),
    );
    expect(second).toMatchObject({ stopped: null, incomplete: [] });
    expect(again.done.filter((line) => line.startsWith('write') || line === 'install')).toEqual([]);
  });

  it('refuses to start on a refused lock, a server that does not build or a failed baseline', async () => {
    const refused = tools({
      checkLock: (_config, mode) => ({
        ok: false,
        mode,
        refusals: [{ check: 'clean', message: 'the checkout has changes' }],
      }),
    });
    await expect(
      startStudy(refused.tools, SETTINGS, join(refused.home, 'out'), credentialIn(refused.home)),
    ).rejects.toThrow('the pilot may not run:\nclean: the checkout has changes');
    const unbuilt = tools({
      buildServer: () => Promise.resolve({ ok: false, output: 'tsc: error' }),
    });
    await expect(
      startStudy(unbuilt.tools, SETTINGS, join(unbuilt.home, 'out'), credentialIn(unbuilt.home)),
    ).rejects.toThrow('B did not build');
    const baseline = tools({
      baseline: () =>
        Promise.resolve({
          ok: false,
          failure: { type: 'grader', detail: 'the clean app does not build' },
          message: 'm',
        }),
    });
    await expect(
      startStudy(baseline.tools, SETTINGS, join(baseline.home, 'out'), credentialIn(baseline.home)),
    ).rejects.toThrow("the grader's baseline failed: the clean app does not build");
    const unserved = tools({
      servers: () => {
        throw new Error("B's build is not at /clone/b.js");
      },
    });
    await expect(
      startStudy(unserved.tools, SETTINGS, join(unserved.home, 'out'), credentialIn(unserved.home)),
    ).rejects.toThrow("the servers cannot start: B's build is not at /clone/b.js");
    const missing = tools();
    await expect(
      startStudy(
        missing.tools,
        'bench/study/none.json',
        join(missing.home, 'out'),
        credentialIn(missing.home),
      ),
    ).rejects.toThrow(/^the settings cannot be read: /);
    const inputs = tools({
      lockInputs: () => {
        throw new Error('no Claude Code');
      },
    });
    await expect(
      startStudy(inputs.tools, SETTINGS, join(inputs.home, 'out'), credentialIn(inputs.home)),
    ).rejects.toThrow('the inputs of the lock cannot be found: no Claude Code');
    const unwritten = tools({
      writeLock: () => {
        throw new Error('re2.node is not there');
      },
    });
    await expect(
      startStudy(
        unwritten.tools,
        SETTINGS,
        join(unwritten.home, 'out'),
        credentialIn(unwritten.home),
      ),
    ).rejects.toThrow("the pilot's lock cannot be written: re2.node is not there");
    const refusal = tools({
      lockInputs: () => {
        throw new StartRefused('as it is');
      },
    });
    await expect(
      startStudy(refusal.tools, SETTINGS, join(refusal.home, 'out'), credentialIn(refusal.home)),
    ).rejects.toThrow(/^as it is$/);
    const none = tools({ defects: () => [] });
    await expect(
      startStudy(none.tools, SETTINGS, join(none.home, 'out'), credentialIn(none.home)),
    ).rejects.toThrow('no defect of kind pilot');
  });

  it('runs a study without a sandbox on Windows, and says so', async () => {
    const { tools: value, done, home } = tools({ platform: 'win32' });
    const end = await startStudy(value, SETTINGS, join(home, 'out'), credentialIn(home));
    expect(end.stopped).toBeNull();
    expect(done).toContain(
      'log no sandbox on Windows: the isolation is checked afterwards, not enforced (ADR 0014)',
    );
  });
});

describe('npm run study', () => {
  it('runs, installs and writes the configuration of the lock, outside the checkout', async () => {
    const { tools: value, done, home, root } = tools();
    const out = ['--settings', SETTINGS, '--outputs', join(home, 'out')];
    expect(await main(['install', ...out], value)).toBe(0);
    expect(done).toContain('install');
    expect(await main(['config', ...out, '--out', join(home, 'config.json')], value)).toBe(0);
    const config = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')) as {
      entries: { name: string }[];
    };
    expect(config.entries.map((entry) => entry.name)).toContain('study-settings');
    expect(await main(['config', ...out, '--out', join(root, 'config.json')], value)).toBe(1);
    expect(done.at(-1)).toContain('lies inside the checkout');
    expect(await main(['run', ...out, '--credential-file', credentialIn(home)], value)).toBe(0);
    expect(done.at(-1)).toBe('log every run of the plan is finished');
  });

  it('says how to use it, and fails, on anything else', async () => {
    const { tools: value, done } = tools();
    for (const args of [
      [],
      ['run'],
      ['run', '--settings'],
      ['walk', '--settings', 'a', '--outputs', 'b'],
      ['config', '--settings', SETTINGS, '--outputs', 'b'],
    ]) {
      expect(await main(args, value), args.join(' ')).toBe(1);
      expect(done.at(-1)).toMatch(/^log usage: npm run study/);
    }
  });

  it('reports a stop, with the runs to look at, and fails', async () => {
    const {
      tools: value,
      done,
      home,
    } = tools({
      harness: () =>
        harness(fakeAgent(), {
          grade: () =>
            Promise.resolve({
              ok: true,
              grade: {
                fixed: false,
                parts: {
                  expectedFailures: 'failed',
                  regressions: 'failed',
                  build: 'passed',
                  unitTests: 'passed',
                  lint: 'passed',
                },
                restored: [],
                outsideSrc: [],
                diffSha256: 'e'.repeat(64),
              },
              failed: [],
              log: { build: null, lint: null, unitTests: null, hiddenSuite: 'tail' },
              refused: null,
            }),
          serveApp: (() => {
            let served = 0;
            return () =>
              served++ < 2
                ? Promise.resolve({
                    origin: 'http://127.0.0.1:4317',
                    close: () => Promise.resolve(),
                  })
                : Promise.reject(new Error('no'));
          })(),
        }).harness,
    });
    expect(
      await main(
        [
          'run',
          '--settings',
          SETTINGS,
          '--outputs',
          join(home, 'out'),
          '--credential-file',
          credentialIn(home),
        ],
        value,
      ),
    ).toBe(1);
    expect(done.join('\n')).toMatch(/look by hand at pilot-1\//);
    expect(done.at(-1)).toMatch(/^log stopped: /);
  });
});

describe('a study', () => {
  it('starts on the lock of the checkout, with an install made before it', async () => {
    const { tools: value, done, home } = tools({}, { mode: 'study', study: 'study-1' });
    const value2 = {
      ...value,
      defects: () => [
        { ...defect('alpha'), metadata: { ...defect('alpha').metadata, kind: 'study' } },
      ],
    } as StartTools;
    await expect(
      startStudy(value2, SETTINGS, join(home, 'out'), credentialIn(home)),
    ).rejects.toThrow('has no install of the app');
    writeFileSync(join(home, 'out', 'study-1', INSTALL_DONE), '');
    const end = await startStudy(value2, SETTINGS, join(home, 'out'), credentialIn(home));
    expect(end.stopped).toBeNull();
    expect(done).toContain('check study false 23');
    expect(done.some((line) => line.startsWith('write'))).toBe(false);
  });
});
