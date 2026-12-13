// The agent's folder for one run: the app with the task's defect applied, and the study's
// installed packages, in a new folder outside the repository. The patch is applied to a copy with
// the repository's layout, as a verification applies it, and the work folder then gets the app's
// files alone, at its root.
//
// The folder carries no trace of the defect (ADR 0011, decision 10): no git folder, no build
// output or cache, no patch, and one time on every file of the app, so that the patched file does
// not stand out. Nothing of the hidden suite or of the defects' folder is copied, and no link in it
// leads out of it. Its path names neither the defect nor `fixtures`.

import { cpSync, existsSync, readdirSync, utimesSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFECT_FILES, type Defect } from '../defects/catalog.ts';
import { appDigest, applyPatch, makeCopy, removeCopy } from '../defects/copy.ts';
import { linksLeaving, newFolderOutside, realPathOf } from './folders.ts';
import { APP } from './install.ts';

/**
 * The time of every file and folder of the app in a work folder. A fixed instant, rather than the
 * time of the copy, makes every copy the same, and a test can check it without the clock.
 */
export const FILE_TIME = new Date('2000-01-01T00:00:00Z');

/** A work folder, ready for the agent. */
export interface Workspace {
  /** Its real path. */
  readonly folder: string;
  /** The digest of its app (`appDigest`), with the defect: the run checks it before the agent starts. */
  readonly digest: string;
  /** The digest of the app before the defect, as a verification's clean copy gives it. */
  readonly cleanDigest: string;
  /** How long copying the installed packages took, in milliseconds. */
  readonly packagesMs: number;
}

/** What `buildWorkspace` needs. */
export interface WorkspaceOptions {
  /** The root of the repository. */
  readonly root: string;
  /** The task's defect, or null for the clean app, as the probe before the pilot uses it. */
  readonly defect: Defect | null;
  /**
   * The study's install, whose `node_modules` each run copies. `installApp` made it and checked its
   * links, so the copy does not check them again.
   */
  readonly install: string;
  /** The work folder to make: missing or empty, outside the repository. */
  readonly work: string;
}

/** Throws when the path of a work folder names the defect or the fixtures: a hint at the task. */
function requireNeutralPath(work: string, defect: Defect | null): void {
  const path = work.toLowerCase();
  const words = defect === null ? ['fixtures'] : ['fixtures', defect.metadata.id.toLowerCase()];
  for (const word of words) {
    if (path.includes(word)) throw new Error(`the work folder ${work} names ${word}`);
  }
}

/**
 * Sets the time of `folder` and of everything in it, but what is inside its installed packages,
 * whose times say nothing about the defect.
 */
function stamp(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') {
      for (const inner of readdirSync(path, { withFileTypes: true, recursive: true })) {
        utimesSync(join(inner.parentPath, inner.name), FILE_TIME, FILE_TIME);
      }
    }
    utimesSync(path, FILE_TIME, FILE_TIME);
  }
  utimesSync(folder, FILE_TIME, FILE_TIME);
}

/**
 * Throws unless the work folder at `work` holds the app whose digest is `digest` and no link out of
 * it. The run calls it again just before the agent starts, since the folder is made while the run
 * before works. Neither check goes into the installed packages, whose tens of thousands of files
 * would hold up that run: `installApp` checked their links once, and the digest leaves them out.
 */
export function checkWorkspace(work: string, digest: string): void {
  const found = appDigest(work);
  if (found !== digest) {
    throw new Error(`the app in ${work} does not match its digest: ${found}, not ${digest}`);
  }
  const links = linksLeaving(work, { skip: new Set(['node_modules']) });
  if (links.length > 0) {
    throw new Error(`links in ${work} lead out of it: ${links.join(', ')}`);
  }
}

/**
 * Makes the work folder of a run of `defect`'s task, or of the clean app when `defect` is null,
 * and returns it once checked.
 */
export async function buildWorkspace(options: WorkspaceOptions): Promise<Workspace> {
  const { root, defect, install } = options;
  const work = newFolderOutside(root, options.work, 'the work folder');
  requireNeutralPath(work, defect);
  const packages = join(realPathOf(install), 'node_modules');
  if (!existsSync(packages)) throw new Error(`${install} holds no installed packages`);
  // A copy with no link to the repository's packages: the patch needs none, and the work folder
  // gets only the app's files.
  const copy = makeCopy(root, { packages: false });
  let digests: { clean: string; patched: string };
  try {
    const app = join(copy, APP);
    const clean = appDigest(app);
    if (defect !== null) {
      const applied = await applyPatch(copy, join(root, defect.folder, DEFECT_FILES.patch));
      if (!applied.ok) {
        throw new Error(`the patch of ${defect.metadata.id} does not apply:\n${applied.output}`);
      }
    }
    digests = { clean, patched: appDigest(app) };
    cpSync(app, work, { recursive: true });
  } finally {
    removeCopy(copy);
  }

  const started = performance.now();
  // A link keeps its target as written, so that npm's relative links between packages hold. The
  // copy is asynchronous: it runs while the run before works, whose served app and time limit
  // need this process.
  await cp(packages, join(work, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  const packagesMs = Math.round(performance.now() - started);
  stamp(work);
  checkWorkspace(work, digests.patched);
  return { folder: work, digest: digests.patched, cleanDigest: digests.clean, packagesMs };
}
