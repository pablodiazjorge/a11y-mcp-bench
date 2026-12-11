// The work folder for real: the app's packages installed from the repository's lockfile, a copy
// with the example defect, and the app built in watch mode and served, then rebuilt after a change.
// It installs a few hundred packages and builds the app, so it runs only when
// `BENCH_REAL_WORKSPACE=1` asks for it:
//
//   BENCH_REAL_WORKSPACE=1 npx vitest run bench/test/workspace/real.test.ts
//
// It prints how long the install, the copy of the installed packages, the first build and a
// rebuild took.

import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWorkspace, checkWorkspace } from '../../src/workspace/builder.ts';
import { linksLeaving } from '../../src/workspace/folders.ts';
import { installApp } from '../../src/workspace/install.ts';
import { serveApp } from '../../src/workspace/serve.ts';
import { defect, ROOT } from '../defects/fixtures.ts';

/** The files and folders under `folder`, by their paths from it, but those in `node_modules`. */
function entries(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter((path) => path !== 'node_modules' && !path.startsWith('node_modules/'))
    .sort();
}

/** The milliseconds since `start`, rounded. */
const since = (start: number) => Math.round(performance.now() - start);

describe.runIf(process.env.BENCH_REAL_WORKSPACE === '1')('a real work folder', () => {
  it(
    'installs the app, copies it with the defect, and serves and rebuilds it without writing to it',
    async () => {
      const parent = realpathSync.native(mkdtempSync(join(tmpdir(), 'real-run-')));
      try {
        let start = performance.now();
        const install = await installApp(ROOT, join(parent, 'install'));
        console.info(`installing the app's packages took ${String(since(start))} ms`);
        start = performance.now();
        expect(linksLeaving(join(install, 'node_modules'), { absolute: true })).toEqual([]);
        console.info(`checking the links of the install took ${String(since(start))} ms`);
        start = performance.now();
        const workspace = await buildWorkspace({
          root: ROOT,
          defect: defect(),
          install,
          work: join(parent, 'work'),
        });
        console.info(
          `the work folder took ${String(since(start))} ms, ${String(workspace.packagesMs)} ms of it copying the installed packages`,
        );
        start = performance.now();
        checkWorkspace(workspace.folder, workspace.digest);
        console.info(`checking the work folder before a run took ${String(since(start))} ms`);
        expect(linksLeaving(workspace.folder)).toEqual([]);
        const before = entries(workspace.folder);
        expect(before.filter((path) => /(^|\/)(\.git|\.angular|dist)(\/|$)/.test(path))).toEqual(
          [],
        );

        let rebuilt = () => undefined as void;
        const ready = new Promise<void>((done) => (rebuilt = done));
        start = performance.now();
        const app = await serveApp({
          work: workspace.folder,
          output: join(parent, 'output'),
          onRebuild: (event) => {
            if (event === 'ready') rebuilt();
          },
        });
        console.info(`the first build took ${String(since(start))} ms until it was served`);
        try {
          const page = await (await fetch(`${app.origin}/catalog`)).text();
          expect(page).toContain('<app-root');
          expect(entries(workspace.folder)).toEqual(before);

          start = performance.now();
          appendFileSync(join(workspace.folder, 'src/styles.css'), '\n.rebuilt { color: red; }\n');
          await ready;
          console.info(`a change of styles.css took ${String(since(start))} ms until served`);
          const rebuiltPage = await (await fetch(`${app.origin}/catalog`)).text();
          const named = [...rebuiltPage.matchAll(/(?:src|href)="([^":?#/][^":?#]*)"/g)].map(
            (match) => match[1] ?? '',
          );
          expect(named.length).toBeGreaterThan(0);
          for (const path of named) {
            expect(existsSync(join(parent, 'output', 'browser', path)), path).toBe(true);
          }
          expect(entries(workspace.folder)).toEqual(before);
        } finally {
          start = performance.now();
          await app.close();
          console.info(`closing the build and the server took ${String(since(start))} ms`);
        }
      } finally {
        rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
      }
    },
    15 * 60_000,
  );
});
