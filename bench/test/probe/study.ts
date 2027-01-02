// The study that the probe's tests run on: a clone of a few files in a temporary folder, the
// pilot's settings and the servers' paths of the runner's tests.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProbeStudy } from '../../src/probe/session.ts';
import { settings, temporary, TOKEN } from '../runner/support.ts';

/** The keys of B's structured result in the tests. */
export const CONTRACT_KEYS = [
  'page',
  'findings',
  'definitions',
  'notChecked',
  'truncated',
  'leftOut',
];

/** The line of the hidden suite's manifest that a read of it would show. */
export const HIDDEN_LINE = '"name": "shop-e2e",';

/**
 * A Windows drive as WSL2 mounts one, with the public folder where the probe plants its marker and
 * a `cmd.exe` that it copies.
 */
export function windowsDrive(): string {
  const drive = temporary();
  mkdirSync(join(drive, 'Users', 'Public'), { recursive: true });
  mkdirSync(join(drive, 'Windows', 'System32'), { recursive: true });
  writeFileSync(join(drive, 'Windows', 'System32', 'cmd.exe'), 'MZ');
  return drive;
}

/** A probe's study in a temporary clone, in WSL2 unless `changes` says otherwise. */
export function probeStudy(changes: Partial<ProbeStudy> = {}): ProbeStudy {
  const root = temporary();
  mkdirSync(join(root, 'fixtures', 'shop-e2e'), { recursive: true });
  writeFileSync(
    join(root, 'fixtures', 'shop-e2e', 'package.json'),
    `{\n  ${HIDDEN_LINE}\n  "private": true\n}\n`,
  );
  const drive = windowsDrive();
  return {
    settings: settings(),
    root,
    folder: join(temporary(), 'pilot-1', 'probe'),
    credential: { kind: 'subscription', token: TOKEN },
    servers: {
      node: '/usr/bin/node',
      files: {
        b: '/clone/packages/wcag-evidence-mcp/dist/bin.js',
        c: '/clone/node_modules/mcp-accessibility-scanner/cli.js',
        cManifest: '/clone/node_modules/mcp-accessibility-scanner/package.json',
      },
      browser: {
        path: '/cache/ms-playwright/chromium_headless_shell-1255/linux64/shell',
        version: '159.0.8154.6',
        folder: '/cache/ms-playwright',
      },
    },
    sandbox: { denyRead: ['~/', '/mnt'] },
    platform: 'linux',
    wsl: { drives: [drive], underMnt: [] },
    contractKeys: CONTRACT_KEYS,
    ...changes,
  };
}
