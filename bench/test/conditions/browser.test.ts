// The browser of the servers. How the shell is found, `browsersFolder` and `headlessShell`, is
// tested with the Lighthouse script that it comes from (`scripts/lighthouse.test.ts`).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { headlessShell, type Machine } from '../../../scripts/lighthouse.ts';
import { playwrightCoreOf, serverBrowser, thisMachine } from '../../src/conditions/browser.ts';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');

/** A `browsers.json` like that of `playwright-core` 1.65.1, with the shell at revision 1255. */
const browsersJson = () => ({
  browsers: [
    { name: 'chromium', revision: '1255', browserVersion: '159.0.8154.6' },
    { name: 'chromium-headless-shell', revision: '1255', browserVersion: '159.0.8154.6' },
  ],
});

const linux: Machine = {
  platform: 'linux',
  arch: 'x64',
  env: {},
  home: '/home/runner',
  cwd: '/repo',
};

describe('the browser of the servers', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('must be on disk, with its folder given to B, so that no server takes another Chrome', () => {
    const root = mkdtempSync(join(tmpdir(), 'server-browser-'));
    roots.push(root);
    writeFileSync(join(root, 'browsers.json'), JSON.stringify(browsersJson()));
    const machine: Machine = { ...thisMachine(), env: { PLAYWRIGHT_BROWSERS_PATH: root } };
    const shell = headlessShell(browsersJson(), root, machine);

    expect(() => serverBrowser(root, machine)).toThrow(
      `Chrome Headless Shell 159.0.8154.6 is not at ${shell.path}: run npm run browser:install`,
    );

    mkdirSync(join(shell.path, '..'), { recursive: true });
    writeFileSync(shell.path, '');
    expect(serverBrowser(root, machine)).toEqual({ ...shell, folder: root });
  });

  it("is read from the playwright-core that C loads, B's own version", () => {
    const manifest = join(ROOT, 'node_modules', 'mcp-accessibility-scanner', 'package.json');
    const core = playwrightCoreOf(manifest);
    const version = (path: string) =>
      (JSON.parse(readFileSync(path, 'utf8')) as { version: string }).version;
    const server = JSON.parse(
      readFileSync(join(ROOT, 'packages', 'wcag-evidence-mcp', 'package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };

    expect(version(join(core, 'package.json'))).toBe(server.dependencies['playwright-core']);
    expect(playwrightCoreOf(join(ROOT, 'packages', 'wcag-evidence-mcp', 'package.json'))).toBe(
      core,
    );
    expect(serverBrowser(core, linux, () => true).path).toContain(
      '/home/runner/.cache/ms-playwright/chromium_headless_shell-',
    );
  });
});
