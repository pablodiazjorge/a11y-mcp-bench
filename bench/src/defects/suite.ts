// The files that the hidden suite reads, besides the app it tests: the end-to-end flows with their
// support and settings, the static server that their support imports, and the defects' own tests,
// which run with the flows. The ground truth hashes the first two as git tracks them; a
// verification checks all three on disk, as the suite reads them, so that a change in the middle
// of a long run stops it instead of comparing two different suites.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { withoutLocalGit } from './git-env.ts';

/** The end-to-end flows and the static server, by their paths from the root of the repository. */
export const SUITE_PATHS = ['fixtures/shop-e2e', 'scripts/static-server.ts'] as const;

/** The folder of the defects, whose own tests the flows' settings include. */
const DEFECTS = 'fixtures/defects';

/**
 * The files under `paths` that git tracks at `root`, sorted, with `/` in their paths. A variable
 * left by a hook, such as `GIT_INDEX_FILE` in a partial commit, would make git list another index,
 * so git runs without them.
 */
export function trackedFiles(root: string, paths: readonly string[]): string[] {
  const listed = spawnSync('git', ['ls-files', '-z', '--', ...paths], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...withoutLocalGit() },
  });
  if (listed.status !== 0)
    throw new Error(`git ls-files failed in ${root}: ${listed.stderr || String(listed.error)}`);
  return listed.stdout
    .split('\0')
    .filter((path) => path !== '')
    .sort();
}

/** The files under `paths` on disk at `root`, sorted, with installed packages left out. */
function filesOnDisk(root: string, paths: readonly string[]): string[] {
  const found: string[] = [];
  for (const path of paths) {
    const full = join(root, path);
    if (!existsSync(full)) continue;
    if (!statSync(full).isDirectory()) {
      found.push(path);
      continue;
    }
    for (const entry of readdirSync(full, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      const file = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/');
      if (!file.split('/').includes('node_modules')) found.push(file);
    }
  }
  return found.sort();
}

/** A digest of `files` at `root`, by their paths and contents. */
export function digestOf(root: string, files: readonly string[]): string {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(join(root, file)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** A digest of what the hidden suite reads at `root`, on disk, the defects' own tests included. */
export function suiteDigest(root: string): string {
  const defects = join(root, DEFECTS);
  const ownTests = existsSync(defects)
    ? readdirSync(defects, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${DEFECTS}/${entry.name}/defect.test.ts`)
        .filter((file) => existsSync(join(root, file)))
    : [];
  return digestOf(root, [...filesOnDisk(root, SUITE_PATHS), ...ownTests].sort());
}
