// The conditions of the first study (ADR 0001): which MCP server the agent gets, and how the
// harness starts it. B is the build of the tag's checkout, and C the package that `bench` pins
// (ADR 0016, sections 2 and 3); both run outside the agent's sandbox, each with a limit of its
// own on the sites that it opens (ADR 0014, section 1).

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import type { McpConfig } from '../agent/port.ts';
import { CONDITION_SERVERS, type Condition } from '../runs/record.ts';
import type { ServerBrowser } from './browser.ts';

/** C's npm package, an exact development dependency of `bench`. */
export const C_PACKAGE = 'mcp-accessibility-scanner';

/** The window of B and of the hidden suite, in CSS pixels, which C gets too. */
export const VIEWPORT = { width: 1280, height: 800 } as const;

/** A proxy on a local port where nothing listens, for C's browser: it fails what it gets. */
export const DEAD_PROXY = 'http://127.0.0.1:9';

/** The files that start the servers, in the tag's checkout. */
export interface ServerFiles {
  /** B's build, from `npm run build` in the checkout. */
  readonly b: string;
  /** C's command-line entry, from its manifest. */
  readonly c: string;
  /** C's `package.json`, from which its `playwright-core` is found. */
  readonly cManifest: string;
}

function entry(manifest: string, name: string): string {
  const bin: unknown = (JSON.parse(readFileSync(manifest, 'utf8')) as { bin?: unknown }).bin;
  const file: unknown =
    typeof bin === 'object' && bin !== null ? Reflect.get(bin, name) : undefined;
  if (typeof file !== 'string') throw new Error(`${manifest} has no bin named ${name}`);
  return join(dirname(manifest), file);
}

/** C's `package.json` as the checkout at `checkout` installs it, wherever npm put it. */
export function cManifestOf(checkout: string): string {
  return createRequire(join(checkout, 'bench', 'package.json')).resolve(
    `${C_PACKAGE}/package.json`,
  );
}

/**
 * Where B's build and C's entry are in `checkout`, each from its package's `bin`. It fails when
 * either is missing, rather than let every run start without its server.
 */
export function serverFiles(
  checkout: string,
  exists: (path: string) => boolean = existsSync,
): ServerFiles {
  const b = entry(
    join(checkout, 'packages', 'wcag-evidence-mcp', 'package.json'),
    'wcag-evidence-mcp',
  );
  if (!exists(b)) throw new Error(`B's build is not at ${b}: run npm run build`);
  const cManifest = cManifestOf(checkout);
  const c = entry(cManifest, C_PACKAGE);
  if (!exists(c)) throw new Error(`C's entry is not at ${c}`);
  return { b, c, cManifest };
}

/** What the servers of one run are started with. */
export interface ConditionContext {
  /** Node's executable, which starts each server. */
  readonly node: string;
  readonly files: ServerFiles;
  readonly browser: ServerBrowser;
  /** The port on which the harness serves the app, on `127.0.0.1`. */
  readonly port: number;
  /**
   * The folder where C writes its reports and its files, inside the run's folder
   * (`reportsFolder`). The runner creates it before the run, so that the sandbox's rule names a
   * folder that exists, and passes it to `runSettings` as a readable folder.
   */
  readonly reports: string;
}

/** C's reports folder in the run's folder. */
export const reportsFolder = (runDir: string): string => join(runDir, 'c-reports');

/** The folders that the agent may read beyond its own, for `runSettings`. */
export function readableFolders(condition: Condition, context: ConditionContext): string[] {
  return condition === 'C' ? [context.reports] : [];
}

function check(context: ConditionContext): void {
  for (const path of [
    context.node,
    context.browser.path,
    context.browser.folder,
    context.reports,
  ]) {
    if (!isAbsolute(path)) throw new Error(`A path of the servers must be absolute, not ${path}`);
  }
  if (!Number.isInteger(context.port) || context.port < 1 || context.port > 65_535) {
    throw new Error(`The app's port must be a port number, not ${String(context.port)}`);
  }
}

/**
 * The MCP configuration of a run of `condition`. No server gets a credential: Claude Code passes
 * them its own environment, which the harness filtered (ADR 0014, section 3).
 */
export function mcpConfig(condition: Condition, context: ConditionContext): McpConfig {
  check(context);
  const { node, files, browser, port, reports } = context;
  switch (condition) {
    case 'A':
      return { mcpServers: {} };
    case 'B':
      return {
        mcpServers: {
          [CONDITION_SERVERS.B]: {
            type: 'stdio',
            command: node,
            args: [files.b],
            // B launches the shell that its `playwright-core` pins, from this folder.
            env: { PLAYWRIGHT_BROWSERS_PATH: browser.folder },
          },
        },
      };
    case 'C':
      return {
        mcpServers: {
          [CONDITION_SERVERS.C]: {
            type: 'stdio',
            command: node,
            // Each option in one token, so that an empty value stays a value.
            args: [
              files.c,
              '--headless',
              // A profile in memory, so that no run sees another's.
              '--isolated',
              // Without it C takes the system's Chrome.
              `--executable-path=${browser.path}`,
              `--viewport-size=${String(VIEWPORT.width)},${String(VIEWPORT.height)}`,
              // The app's origin alone, as B's URL policy (ADR 0005); C compares the port too.
              `--allowed-origins=127.0.0.1:${String(port)}`,
              '--block-service-workers',
              // C does not filter the WebSockets of a worker, so everything but loopback goes to
              // a proxy where nothing listens (port 9, discard). Playwright sends loopback
              // through the proxy too unless the bypass names it, which would cut off the app.
              `--proxy-server=${DEAD_PROXY}`,
              '--proxy-bypass=127.0.0.1',
              // An empty list denies `browser_file_upload` and `browser_drop`, which would
              // otherwise read any file, outside the agent's sandbox.
              '--allowed-upload-dirs=',
              `--output-dir=${reports}`,
            ],
          },
        },
      };
  }
}
