// The tools of the outside that the runner's start uses, as doubles, for the tests of the start
// and of the probe: no install, no lock of the real checkout, no build and no grader.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { probeResult, settingsSha256 } from '../../src/probe/gate.ts';
import {
  CREDENTIAL_VARIABLES,
  type LockInputs,
  type ServerInfo,
  type StartTools,
} from '../../src/runner/start.ts';
import type { RunCheck } from '../../src/study/before-run.ts';
import { appendRun } from '../../src/runs/store.ts';
import { BASELINE, defect, fakeAgent, harness, settings, temporary, TOKEN } from './support.ts';

export const SETTINGS = 'bench/study/test.json';

/** The commit of the tests' checkout. */
export const HEAD = 'c0ffee0000000000000000000000000000000000';

/** The credential file of the tests, in their home folder, as the runner asks outside Windows. */
export const credentialIn = (home: string) => join(home, 'credential');

/** Tools of the outside, as doubles, in a checkout and a home of their own; and what they did. */
export function tools(changes: Partial<StartTools> = {}, settingsChanges = {}) {
  const root = temporary();
  const home = temporary();
  mkdirSync(join(root, 'bench', 'study'), { recursive: true });
  writeFileSync(credentialIn(home), `${CREDENTIAL_VARIABLES.subscription}=${TOKEN}\n`);
  const written = JSON.stringify(settings(settingsChanges));
  writeFileSync(join(root, SETTINGS), written);
  // A probe that passed with these settings and this Claude Code, which the pilot and the study need.
  const probe = probeResult(join(home, 'out', settings(settingsChanges).study));
  mkdirSync(dirname(probe), { recursive: true });
  writeFileSync(
    probe,
    JSON.stringify({
      passed: true,
      settingsSha256: settingsSha256(Buffer.from(written)),
      claudeCode: '2.1.332',
      head: HEAD,
      platform: changes.platform ?? 'linux',
      mode: (changes.platform ?? 'linux') === 'win32' ? 'windows' : 'full',
    }),
  );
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
    wsl: () => null,
    defects: () => [defect('alpha'), defect('beta')],
    installApp: (folder) => {
      done.push('install');
      mkdirSync(folder, { recursive: true });
      return Promise.resolve(folder);
    },
    lockInputs: () => inputs,
    head: () => HEAD,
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
