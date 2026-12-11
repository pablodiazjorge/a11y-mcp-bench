// Where the harness may put a folder of its own: outside the repository, so that nothing the agent
// or an install touches is part of the clone, and new, so that nothing from before is left in it.

import { existsSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ReadFolder } from '../defects/copy.ts';

/** The real path of `path`, which may not exist yet: its nearest existing folder's, then the rest. */
export function realPathOf(path: string): string {
  let existing = resolve(path);
  const rest: string[] = [];
  // The root of the file system always exists, so the walk ends there at the latest.
  while (!existsSync(existing)) {
    rest.unshift(basename(existing));
    existing = dirname(existing);
  }
  return join(realpathSync.native(existing), ...rest);
}

/** Whether `child` is `parent` or inside it; both are real paths. */
export function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/**
 * The real path of `folder`, after checking that it is outside the repository at `root` and that it
 * is missing or empty. `what` names the folder in an error.
 */
export function newFolderOutside(root: string, folder: string, what: string): string {
  const real = realPathOf(folder);
  if (isInside(realPathOf(root), real)) throw new Error(`${what} ${real} is inside the repository`);
  if (existsSync(real) && readdirSync(real).length > 0) {
    throw new Error(`${what} ${real} is not empty`);
  }
  return real;
}

/** Which links `linksLeaving` looks at. */
export interface LinkOptions {
  /** Folders, by name, that the walk does not go into; a link of that name is still looked at. */
  readonly skip?: ReadonlySet<string>;
  /** Whether a link whose target is written as an absolute path counts too, wherever it leads. */
  readonly absolute?: boolean;
  /** Lists the entries of a folder; a test passes one that records the folders it is asked for. */
  readonly read?: ReadFolder;
}

/**
 * The links under `folder` whose target is outside it, by their paths from `folder` with `/`. A
 * link that leaves the folder could lead the agent back to the repository or to another run.
 */
export function linksLeaving(
  folder: string,
  {
    skip = new Set(),
    absolute = false,
    read = (path) => readdirSync(path, { withFileTypes: true }),
  }: LinkOptions = {},
): string[] {
  const real = realPathOf(folder);
  const found: string[] = [];
  const walk = (current: string) => {
    for (const entry of read(current)) {
      const path = join(current, entry.name);
      if (entry.isSymbolicLink()) {
        const target = readlinkSync(path);
        if (!isInside(real, resolve(current, target)) || (absolute && isAbsolute(target))) {
          found.push(relative(real, path).split(sep).join('/'));
        }
      } else if (entry.isDirectory() && !skip.has(entry.name)) {
        walk(path);
      }
    }
  };
  walk(real);
  return found.sort();
}
