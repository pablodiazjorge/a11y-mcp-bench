import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  C_PACKAGE,
  type ConditionContext,
  DEAD_PROXY,
  mcpConfig,
  readableFolders,
  reportsFolder,
  serverFiles,
} from '../../src/conditions/conditions.ts';
import { CONDITION_SERVERS, CONDITIONS } from '../../src/runs/record.ts';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const runDir = resolve('/runs/r1');
const context: ConditionContext = {
  node: resolve('/node/bin/node'),
  files: {
    b: resolve('/clone/packages/wcag-evidence-mcp/dist/bin.js'),
    c: resolve('/clone/node_modules/mcp-accessibility-scanner/cli.js'),
    cManifest: resolve('/clone/node_modules/mcp-accessibility-scanner/package.json'),
  },
  browser: {
    path: resolve('/cache/ms-playwright/chromium_headless_shell-1255/shell'),
    version: '159.0.8154.6',
    folder: resolve('/cache/ms-playwright'),
  },
  port: 4317,
  reports: reportsFolder(runDir),
};

describe('the conditions', () => {
  it('give B and C each one server, by the name that the record expects, and A none', () => {
    expect(CONDITIONS).toEqual(['A', 'B', 'C']);
    expect(CONDITION_SERVERS).toEqual({
      A: null,
      B: 'wcag-evidence-mcp',
      C: 'mcp-accessibility-scanner',
    });
    for (const condition of CONDITIONS) {
      const server = CONDITION_SERVERS[condition];
      expect(Object.keys(mcpConfig(condition, context).mcpServers)).toEqual(
        server === null ? [] : [server],
      );
    }
  });

  it('start B from its build, with the folder of the browser that C gets too', () => {
    expect(mcpConfig('B', context)).toEqual({
      mcpServers: {
        'wcag-evidence-mcp': {
          type: 'stdio',
          command: context.node,
          args: [context.files.b],
          env: { PLAYWRIGHT_BROWSERS_PATH: context.browser.folder },
        },
      },
    });
  });

  it("start C on the same shell, window and service workers as B, limited to the app's origin", () => {
    expect(mcpConfig('C', context)).toEqual({
      mcpServers: {
        'mcp-accessibility-scanner': {
          type: 'stdio',
          command: context.node,
          args: [
            context.files.c,
            '--headless',
            '--isolated',
            `--executable-path=${context.browser.path}`,
            '--viewport-size=1280,800',
            '--allowed-origins=127.0.0.1:4317',
            '--block-service-workers',
            '--proxy-server=http://127.0.0.1:9',
            '--proxy-bypass=127.0.0.1',
            '--allowed-upload-dirs=',
            `--output-dir=${context.reports}`,
          ],
        },
      },
    });
    const args = (port: number) =>
      (mcpConfig('C', { ...context, port }).mcpServers[C_PACKAGE] as { args: string[] }).args;
    expect(args(5000)).toContain('--allowed-origins=127.0.0.1:5000');
  });

  it("send what C's browser asks of any host but loopback to a proxy where nothing listens", () => {
    expect(DEAD_PROXY).toBe('http://127.0.0.1:9');
    const args = (mcpConfig('C', context).mcpServers[C_PACKAGE] as { args: string[] }).args;
    expect(args).toContain(`--proxy-server=${DEAD_PROXY}`);
    // Without a loopback host in the bypass, Playwright would send the app through the proxy.
    expect(args.filter((arg) => arg.startsWith('--proxy-bypass='))).toEqual([
      '--proxy-bypass=127.0.0.1',
    ]);
  });

  it('give no server a credential, nor anything of the environment but the browser folder', () => {
    for (const condition of CONDITIONS) {
      for (const server of Object.values(mcpConfig(condition, context).mcpServers)) {
        const env = (server as { env?: Record<string, string> }).env ?? {};
        expect(Object.keys(env).filter((name) => name !== 'PLAYWRIGHT_BROWSERS_PATH')).toEqual([]);
      }
    }
  });

  it("let the agent read C's reports in C alone", () => {
    expect(reportsFolder(runDir)).toBe(join(runDir, 'c-reports'));
    expect(readableFolders('A', context)).toEqual([]);
    expect(readableFolders('B', context)).toEqual([]);
    expect(readableFolders('C', context)).toEqual([context.reports]);
  });

  it('refuse a relative path or a port that is not one', () => {
    expect(() => mcpConfig('A', { ...context, node: 'node' })).toThrow(
      'A path of the servers must be absolute, not node',
    );
    expect(() =>
      mcpConfig('C', { ...context, browser: { ...context.browser, path: 'shell' } }),
    ).toThrow('not shell');
    expect(() =>
      mcpConfig('B', { ...context, browser: { ...context.browser, folder: 'browsers' } }),
    ).toThrow('not browsers');
    expect(() => mcpConfig('C', { ...context, reports: 'c-reports' })).toThrow('not c-reports');
    for (const port of [0, 65_536, 43.5]) {
      expect(() => mcpConfig('C', { ...context, port })).toThrow(
        `The app's port must be a port number, not ${String(port)}`,
      );
    }
  });
});

describe('serverFiles', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A checkout with B's manifest and C installed, each with the `bin` given. */
  function checkout(bBin: unknown, cBin: unknown): string {
    // Node resolves a package to its real path, and the temporary folder can be a link (macOS).
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'conditions-')));
    roots.push(root);
    const write = (path: string, value: unknown) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), JSON.stringify(value));
    };
    write('packages/wcag-evidence-mcp/package.json', { name: 'wcag-evidence-mcp', bin: bBin });
    write('bench/package.json', { name: 'bench' });
    write(`node_modules/${C_PACKAGE}/package.json`, {
      name: C_PACKAGE,
      exports: { './package.json': './package.json' },
      bin: cBin,
    });
    return root;
  }

  it("finds C through the checkout's own install, and each entry through its manifest's bin", () => {
    const files = serverFiles(ROOT, (path) => path.endsWith('bin.js') || existsSync(path));
    expect(files.b).toBe(join(ROOT, 'packages', 'wcag-evidence-mcp', 'dist', 'bin.js'));
    expect(files.c).toBe(join(ROOT, 'node_modules', C_PACKAGE, 'cli.js'));
    expect(files.cManifest).toBe(join(ROOT, 'node_modules', C_PACKAGE, 'package.json'));

    const root = checkout({ 'wcag-evidence-mcp': 'out/main.js' }, { [C_PACKAGE]: 'run.js' });
    expect(serverFiles(root, () => true)).toEqual({
      b: join(root, 'packages', 'wcag-evidence-mcp', 'out', 'main.js'),
      c: join(root, 'node_modules', C_PACKAGE, 'run.js'),
      cManifest: join(root, 'node_modules', C_PACKAGE, 'package.json'),
    });
  });

  it('fails when an entry is missing, or when a manifest names none', () => {
    const root = checkout({ 'wcag-evidence-mcp': 'dist/bin.js' }, { [C_PACKAGE]: 'cli.js' });
    expect(() => serverFiles(root, () => false)).toThrow(
      `B's build is not at ${join(root, 'packages', 'wcag-evidence-mcp', 'dist', 'bin.js')}: run npm run build`,
    );
    expect(() => serverFiles(root, (path) => path.endsWith('bin.js'))).toThrow(
      `C's entry is not at ${join(root, 'node_modules', C_PACKAGE, 'cli.js')}`,
    );
    expect(() => serverFiles(checkout('dist/bin.js', { [C_PACKAGE]: 'cli.js' }))).toThrow(
      'has no bin named wcag-evidence-mcp',
    );
    expect(() =>
      serverFiles(
        checkout({ 'wcag-evidence-mcp': 'dist/bin.js' }, { other: 'cli.js' }),
        () => true,
      ),
    ).toThrow(`has no bin named ${C_PACKAGE}`);
  });
});
