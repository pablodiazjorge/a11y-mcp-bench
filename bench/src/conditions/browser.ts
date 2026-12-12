// The browser of the servers: the Chrome Headless Shell that `playwright-core` pins, the one that
// B launches by itself and that C gets by its path, so that a difference between the two servers
// does not come from the browser (ADR 0016, section 3). The shell is found as the Lighthouse
// script finds it (`scripts/lighthouse.ts`).

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  browsersFolder,
  headlessShell,
  requireShell,
  type Machine,
  type Shell,
} from '../../../scripts/lighthouse.ts';

/** The browser of the servers, and the folder that B looks for it in. */
export interface ServerBrowser extends Shell {
  readonly folder: string;
}

/** This process's machine. */
export const thisMachine = (): Machine => ({
  platform: process.platform,
  arch: process.arch,
  env: process.env,
  home: homedir(),
  cwd: process.cwd(),
});

/**
 * The shell that the `playwright-core` in `packageRoot` pins, which must be on disk: it fails
 * rather than let a server launch another Chrome. The folder is read from the harness's own
 * environment, where the browser was installed, and given to B explicitly, since the agent's
 * environment drops `PLAYWRIGHT_BROWSERS_PATH` and `XDG_CACHE_HOME` (ADR 0014, section 3).
 */
export function serverBrowser(
  packageRoot: string,
  machine: Machine = thisMachine(),
  exists?: (path: string) => boolean,
): ServerBrowser {
  const browsers: unknown = JSON.parse(readFileSync(join(packageRoot, 'browsers.json'), 'utf8'));
  const folder = browsersFolder(machine, packageRoot);
  const shell = requireShell(headlessShell(browsers, folder, machine), exists);
  return { ...shell, folder };
}

/** The folder of the `playwright-core` that the package whose manifest is `manifest` loads. */
export function playwrightCoreOf(manifest: string): string {
  return dirname(createRequire(manifest).resolve('playwright-core/package.json'));
}
