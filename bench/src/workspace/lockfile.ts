// The app's own lockfile, derived from the repository's: the packages that the app needs, at the
// versions, sources and hashes that the root lockfile pins, so that an install outside the
// repository gets exactly what the repository's own install gets, and nothing that only the
// server, the benchmark or the repository's tools need.
//
// The derivation reads the lockfile, never the installed folders, so that a package that npm
// skips on this machine, such as a binary for another system, stays in it. It follows Node's
// lookup of a package, from the folder that needs it up to the root, as npm laid the packages out.
// It copies each entry as the root lockfile has it, flags included: npm reads `optional` to skip
// a binary for another system, and every path from the app to such a package is an optional one.

import * as z from 'zod';

/** The fields of a lockfile entry that the derivation reads; it copies the rest as they are. */
const entrySchema = z.looseObject({
  version: z.string().optional(),
  link: z.boolean().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  optionalDependencies: z.record(z.string(), z.string()).optional(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
  peerDependenciesMeta: z
    .record(z.string(), z.looseObject({ optional: z.boolean().optional() }))
    .optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

type Entry = z.infer<typeof entrySchema>;

const lockfileSchema = z.looseObject({
  lockfileVersion: z.literal(3),
  packages: z.record(z.string(), entrySchema),
});

/** A lockfile of npm, version 3, as `npm ci` reads it. */
export interface Lockfile {
  readonly name: string;
  readonly version: string;
  readonly lockfileVersion: 3;
  readonly requires: true;
  readonly packages: Readonly<Record<string, Entry>>;
}

/** The fields of the app's `package.json` that the derivation reads. */
const manifestSchema = z.looseObject({
  name: z.string().min(1),
  version: z.string().min(1),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

/**
 * The folders from `path` up to the root, deepest first, where Node looks for a package: never a
 * `node_modules` folder itself. `path` is the app's folder or a package's, never the root.
 */
function lookupFolders(path: string): string[] {
  const parts = path.split('/');
  const folders: string[] = [];
  for (let end = parts.length; end >= 0; end--) {
    if (end > 0 && parts[end - 1] === 'node_modules') continue;
    folders.push(parts.slice(0, end).join('/'));
  }
  return folders;
}

/** The entry that a package at `from` gets for `name`, and its path, as Node would find it. */
function lookup(
  packages: Readonly<Record<string, Entry>>,
  from: string,
  name: string,
): [path: string, entry: Entry] | undefined {
  for (const folder of lookupFolders(from)) {
    const path = folder === '' ? `node_modules/${name}` : `${folder}/node_modules/${name}`;
    const entry = packages[path];
    if (entry !== undefined) return [path, entry];
  }
  return undefined;
}

/** The dependencies of an entry that an install needs, with whether each may be missing. */
function needs(entry: Entry, withDev: boolean): [name: string, optional: boolean][] {
  const peers = Object.keys(entry.peerDependencies ?? {}).map((name): [string, boolean] => [
    name,
    entry.peerDependenciesMeta?.[name]?.optional === true,
  ]);
  return [
    ...Object.keys(entry.dependencies ?? {}).map((name): [string, boolean] => [name, false]),
    ...(withDev ? Object.keys(entry.devDependencies ?? {}) : []).map((name): [string, boolean] => [
      name,
      false,
    ]),
    ...Object.keys(entry.optionalDependencies ?? {}).map((name): [string, boolean] => [name, true]),
    ...peers,
  ];
}

/**
 * The lockfile of the app at `app` (its folder from the root, such as `fixtures/shop`), whose
 * `package.json` is `manifest`, from the root lockfile `root`. It throws when the root lockfile
 * does not match the app's `package.json`, when a package that the app needs is missing or is a
 * link to a folder of the repository, and when the root lockfile nests a package inside the app,
 * which this derivation does not move.
 */
export function appLockfile(root: unknown, manifest: unknown, app: string): Lockfile {
  const { packages } = lockfileSchema.parse(root);
  const pkg = manifestSchema.parse(manifest);
  const workspace = packages[app];
  if (workspace === undefined) throw new Error(`the root lockfile has no entry for ${app}`);
  for (const field of ['dependencies', 'devDependencies'] as const) {
    if (JSON.stringify(workspace[field] ?? {}) !== JSON.stringify(pkg[field] ?? {})) {
      throw new Error(
        `the ${field} of ${app}/package.json differ from the root lockfile's: run npm install`,
      );
    }
  }
  const nested = Object.keys(packages).filter((path) => path.startsWith(`${app}/`));
  if (nested.length > 0) {
    throw new Error(`the root lockfile nests packages inside the app: ${nested.join(', ')}`);
  }

  const kept = new Map<string, Entry>();
  const queue: [path: string, entry: Entry, root: boolean][] = [[app, workspace, true]];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [from, entry, isApp] = next;
    for (const [name, optional] of needs(entry, isApp)) {
      const found = lookup(packages, from, name);
      if (found === undefined) {
        if (optional) continue;
        throw new Error(`${from} needs ${name}, which the root lockfile lacks`);
      }
      const [path, target] = found;
      if (target.link === true) {
        throw new Error(`${path}, which ${from} needs, is a link to a folder of the repository`);
      }
      if (kept.has(path)) continue;
      kept.set(path, target);
      queue.push([path, target, false]);
    }
  }

  const entries: Record<string, Entry> = {
    '': {
      name: pkg.name,
      version: pkg.version,
      ...workspace,
    },
  };
  // In the order of their paths, as npm writes a lockfile.
  for (const [path, entry] of [...kept].sort(([a], [b]) => (a < b ? -1 : 1))) {
    entries[path] = entry;
  }
  return {
    name: pkg.name,
    version: pkg.version,
    lockfileVersion: 3,
    requires: true,
    packages: entries,
  };
}
