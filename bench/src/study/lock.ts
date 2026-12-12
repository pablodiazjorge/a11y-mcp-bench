// The study lock: what a study must not change, in git and outside it, and the values that it
// fixes, written to a lock file before the study and compared with the inputs again before its
// first run and whenever it resumes. A pilot writes the same lock to a file of its own.
//
// An input in git counts by the id of its object in the commit of `HEAD`, the blob of a file or
// the tree of a folder, which a reader gets again from a clone of the tag, and which leaves out the
// files that git ignores. With the checkout clean, as the study checks, it is what the checkout
// holds. An input outside git counts by the SHA-256 of its bytes.

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import * as z from 'zod';
import { firstLines, type Git } from './git.ts';

/** The two modes of the harness: a study, and a pilot before its preregistration. */
export const MODES = ['study', 'pilot'] as const;
export type Mode = (typeof MODES)[number];

const nameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, 'a name is lowercase letters, digits and hyphens');
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
/** The id of a git object: SHA-1 in most repositories, SHA-256 in some. */
const objectSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

/**
 * A relative path, with `/`, that stays inside its folder: a path in git, from the root, so that
 * the lock names the same file in every clone of the tag, or a path that a folder leaves out.
 */
const relativePathSchema = z
  .string()
  .regex(/^(?!\/)(?![A-Za-z]:)[^\\]+$/, 'a path is relative, with /')
  .refine((path) => !path.split('/').includes('..'), 'a path stays inside its folder');

/**
 * The paths inside a folder outside git that its hash leaves out, with everything under them, such
 * as a cache that a build writes (`.vite`, `.angular/cache`) and that would change the hash
 * between runs. A folder in git needs none: git leaves out what it ignores.
 */
const excludeSchema = z.array(relativePathSchema).min(1).optional();

/**
 * One input of the lock, as the configuration names it: a file or a folder in git, a file or a
 * folder outside it, or a value, such as the model's id. `node` stands for the version of the Node
 * that runs the harness. A path outside git is absolute, or relative to the root, as
 * `node_modules` is.
 */
export const entrySchema = z.union([
  z.strictObject({
    name: nameSchema,
    kind: z.enum(['file', 'folder']),
    where: z.literal('git'),
    path: relativePathSchema,
  }),
  z.strictObject({
    name: nameSchema,
    kind: z.literal('file'),
    where: z.literal('outside'),
    path: z.string().min(1),
  }),
  z.strictObject({
    name: nameSchema,
    kind: z.literal('folder'),
    where: z.literal('outside'),
    path: z.string().min(1),
    exclude: excludeSchema,
  }),
  z.strictObject({ name: nameSchema, kind: z.literal('value'), value: z.string().min(1) }),
  z.strictObject({ name: nameSchema, kind: z.literal('node') }),
]);

/** Whether `items` name each input once. */
function uniqueNames(items: readonly { readonly name: string }[]): boolean {
  return new Set(items.map(({ name }) => name)).size === items.length;
}

/**
 * The inputs that a lock freezes: those in git, which `inputs.ts` lists, and those outside it, with
 * the values, which the runner adds from what it launches. The tests give their own.
 */
export const configSchema = z
  .strictObject({ entries: z.array(entrySchema).min(1) })
  .refine(({ entries }) => uniqueNames(entries), 'two entries have the same name');

/**
 * One input as the lock records it. An input in git keeps its path and the id of its object. One
 * outside git keeps no path, since its path may hold the name of a local account; a folder keeps
 * the number of its files and what its hash leaves out, so that a reader can compute it again.
 */
export const inputSchema = z.union([
  z.strictObject({
    name: nameSchema,
    kind: z.enum(['file', 'folder']),
    path: relativePathSchema,
    object: objectSchema,
  }),
  z.strictObject({ name: nameSchema, kind: z.literal('file'), sha256: sha256Schema }),
  z.strictObject({
    name: nameSchema,
    kind: z.literal('folder'),
    exclude: excludeSchema,
    files: z.number().int().nonnegative(),
    sha256: sha256Schema,
  }),
  z.strictObject({ name: nameSchema, kind: z.literal('value'), value: z.string().min(1) }),
]);

/** The lock file. `format` is the version of this shape, which a reader checks first. */
export const lockSchema = z
  .strictObject({ format: z.literal(1), mode: z.enum(MODES), inputs: z.array(inputSchema) })
  .refine(({ inputs }) => uniqueNames(inputs), 'two inputs have the same name');

export type Entry = z.infer<typeof entrySchema>;
export type LockConfig = z.infer<typeof configSchema>;
export type Input = z.infer<typeof inputSchema>;
export type Lock = z.infer<typeof lockSchema>;

/** The checkout whose inputs the lock reads: its root, and git in it. */
export interface Checkout {
  readonly root: string;
  readonly git: Git;
}

/** Why an input that the configuration names cannot be read. */
export type Absence = 'not there' | 'not in HEAD' | 'a folder, not a file' | 'a file, not a folder';

/** A difference between the lock file and the inputs as they are now. */
export type Difference =
  | { readonly kind: 'mode'; readonly locked: Mode; readonly now: Mode }
  | {
      readonly kind: 'changed';
      readonly name: string;
      readonly locked: string;
      readonly now: string;
    }
  | { readonly kind: 'absent'; readonly name: string; readonly absence: Absence }
  | { readonly kind: 'dropped'; readonly name: string }
  | { readonly kind: 'added'; readonly name: string };

/** The SHA-256 of `bytes`, in hexadecimal. */
export function sha256(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** What an entry of a folder is when it is neither a file, a folder nor a link. */
function special(stats: Stats): string {
  if (stats.isFIFO()) return 'fifo';
  if (stats.isSocket()) return 'socket';
  if (stats.isBlockDevice()) return 'block-device';
  return stats.isCharacterDevice() ? 'character-device' : 'unknown';
}

/**
 * The digest of a folder: the SHA-256 of the list of its files, sorted, each with its path from the
 * folder, with `/`, and the SHA-256 of its bytes. The paths of `exclude`, and everything under
 * them, count for nothing, and nor do empty folders.
 *
 * A symbolic link inside the folder counts by its target, as text, and is not followed, as npm
 * links the workspaces and the `.bin` commands. On Windows, npm links a folder with a junction,
 * whose target is absolute, so there the digest also depends on where the folder lies; the study
 * runs on Linux, where npm's links are relative. A FIFO, a socket or a device counts by its type
 * and is not read, since reading a FIFO would wait for a writer.
 */
export function folderDigest(
  folder: string,
  exclude: readonly string[] = [],
): { readonly sha256: string; readonly files: number } {
  const excluded = new Set(exclude);
  const lines: string[] = [];
  const walk = (at: string, prefix: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (excluded.has(relativePath)) continue;
      const stats = lstatSync(path);
      if (stats.isSymbolicLink()) lines.push(`${relativePath}\0link\0${readlinkSync(path)}`);
      else if (stats.isDirectory()) walk(path, relativePath);
      else if (stats.isFile()) lines.push(`${relativePath}\0${sha256(readFileSync(path))}`);
      else lines.push(`${relativePath}\0special\0${special(stats)}`);
    }
  };
  walk(folder, '');
  // Sorted once, by code unit, so that the order does not depend on the file system's.
  lines.sort();
  return { sha256: sha256(lines.join('\n')), files: lines.length };
}

/**
 * An input in git, from the commit of `HEAD`: the blob of a file or the tree of a folder. Throws
 * when git fails, and on a line of an unknown shape, such as a submodule's.
 */
function readFromGit(entry: Extract<Entry, { readonly where: 'git' }>, git: Git): Input | Absence {
  const listed = git(['ls-tree', '-z', '--full-tree', 'HEAD', '--', entry.path]);
  if (listed.status !== 0) throw new Error(`git ls-tree failed: ${firstLines(listed.stderr)}`);
  for (const record of listed.stdout.split('\0')) {
    if (record === '') continue;
    const match = /^\d{6} (blob|tree) ([0-9a-f]{40}|[0-9a-f]{64})\t(.+)$/s.exec(record);
    if (match === null) throw new Error(`git ls-tree gave a line of an unknown shape: ${record}`);
    const [, type, object = '', path] = match;
    if (path !== entry.path) continue;
    if (entry.kind === 'file' && type === 'tree') return 'a folder, not a file';
    if (entry.kind === 'folder' && type === 'blob') return 'a file, not a folder';
    return { name: entry.name, kind: entry.kind, path: entry.path, object };
  }
  return 'not in HEAD';
}

/** The input that `entry` names, as it is now, or why it cannot be read. */
export function readInput(entry: Entry, checkout: Checkout): Input | Absence {
  if (entry.kind === 'value') return { name: entry.name, kind: 'value', value: entry.value };
  if (entry.kind === 'node') {
    return { name: entry.name, kind: 'value', value: process.versions.node };
  }
  if (entry.where === 'git') return readFromGit(entry, checkout.git);
  const path = isAbsolute(entry.path) ? entry.path : resolve(checkout.root, entry.path);
  // The entry itself may be a link, as `node_modules/<workspace>` is: it counts by what it leads to.
  if (!existsSync(path)) return 'not there';
  const isFolder = statSync(path).isDirectory();
  if (entry.kind === 'file') {
    return isFolder
      ? 'a folder, not a file'
      : { name: entry.name, kind: 'file', sha256: sha256(readFileSync(path)) };
  }
  if (!isFolder) return 'a file, not a folder';
  return {
    name: entry.name,
    kind: 'folder',
    ...(entry.exclude === undefined ? {} : { exclude: entry.exclude }),
    ...folderDigest(path, entry.exclude),
  };
}

/**
 * The changes to the inputs in git that are not committed, as `git status` names them: the lock
 * reads those inputs from `HEAD`, so a change would run without being in the lock. Throws when git
 * fails.
 */
export function uncommitted(config: LockConfig, git: Git): string[] {
  const paths = config.entries.flatMap((entry) =>
    'where' in entry && entry.where === 'git' ? [entry.path] : [],
  );
  if (paths.length === 0) return [];
  const status = git(['status', '--porcelain=v1', '--untracked-files=all', '--', ...paths]);
  if (status.status !== 0) throw new Error(`git status failed: ${firstLines(status.stderr)}`);
  return status.stdout.split('\n').filter((line) => line !== '');
}

/** The inputs of `config` as they are now, in a lock of `mode`, and those that cannot be read. */
export function computeLock(
  config: LockConfig,
  checkout: Checkout,
  mode: Mode,
): { readonly lock: Lock; readonly absent: ReadonlyMap<string, Absence> } {
  const inputs: Input[] = [];
  const absent = new Map<string, Absence>();
  for (const entry of config.entries) {
    const input = readInput(entry, checkout);
    if (typeof input === 'string') absent.set(entry.name, input);
    else inputs.push(input);
  }
  return { lock: { format: 1, mode, inputs }, absent };
}

/**
 * What an input holds, for comparing: its kind and the id of its object, or its hash and what it
 * leaves out, or its value.
 */
function content(input: Input): string {
  if (input.kind === 'value') return input.value;
  if ('object' in input) return `${input.kind} ${input.object}`;
  // What a folder leaves out counts too: leaving out more after the lock is written is a change,
  // even while the paths that it adds are not there.
  const exclude = input.kind === 'folder' ? (input.exclude ?? []) : [];
  const without = exclude.length > 0 ? ` without ${exclude.join(', ')}` : '';
  return `${input.kind} ${input.sha256}${without}`;
}

/**
 * What differs between `locked`, the lock file, and `now`, the inputs as they are now, with
 * `absent`, those that the configuration names and that cannot be read. Empty when the inputs are
 * those of the lock.
 */
export function compareLocks(
  locked: Lock,
  now: Lock,
  absent: ReadonlyMap<string, Absence> = new Map(),
): Difference[] {
  const differences: Difference[] = [];
  if (locked.mode !== now.mode) {
    differences.push({ kind: 'mode', locked: locked.mode, now: now.mode });
  }
  const current = new Map(now.inputs.map((input) => [input.name, input]));
  for (const input of locked.inputs) {
    const absence = absent.get(input.name);
    const found = current.get(input.name);
    if (absence !== undefined) differences.push({ kind: 'absent', name: input.name, absence });
    else if (found === undefined) differences.push({ kind: 'dropped', name: input.name });
    else if (content(found) !== content(input)) {
      differences.push({
        kind: 'changed',
        name: input.name,
        locked: content(input),
        now: content(found),
      });
    }
  }
  const lockedNames = new Set(locked.inputs.map(({ name }) => name));
  for (const [name, absence] of absent) {
    if (!lockedNames.has(name)) differences.push({ kind: 'absent', name, absence });
  }
  for (const { name } of now.inputs) {
    if (!lockedNames.has(name)) differences.push({ kind: 'added', name });
  }
  return differences;
}

/** One line that names what differs. */
export function describeDifference(difference: Difference): string {
  switch (difference.kind) {
    case 'mode':
      return `the lock file is a ${difference.locked} lock, and this is a ${difference.now}`;
    case 'changed':
      return `${difference.name} changed: ${difference.locked} in the lock, ${difference.now} now`;
    case 'absent':
      return `${difference.name} is ${difference.absence}`;
    case 'dropped':
      return `${difference.name} is in the lock and no longer in the configuration`;
    case 'added':
      return `${difference.name} is in the configuration and not in the lock`;
  }
}

/** The lock in the text of a lock file; throws when it is not one. */
export function parseLock(text: string): Lock {
  return lockSchema.parse(JSON.parse(text));
}

/** Reads a configuration of the lock; throws when it cannot be read or is not one. */
export function readConfig(path: string): LockConfig {
  return configSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * Writes the lock of the inputs of `config`, as they are now, to `path`, in `mode`. Throws, writing
 * nothing, when an input in git has a change that is not committed, and when an input cannot be
 * read: a lock records every input, as the commit holds it.
 */
export function writeLock(config: LockConfig, checkout: Checkout, mode: Mode, path: string): Lock {
  const changes = uncommitted(config, checkout.git);
  if (changes.length > 0) {
    throw new Error(
      `cannot write the lock: the inputs in git have changes that are not committed: ${firstLines(changes.join('\n'))}`,
    );
  }
  const { lock, absent } = computeLock(config, checkout, mode);
  if (absent.size > 0) {
    const reasons = [...absent].map(([name, absence]) => `${name} is ${absence}`);
    throw new Error(`cannot write the lock: ${reasons.join('; ')}`);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}
