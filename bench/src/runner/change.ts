// The agent's change, as the grader reads it (`grader/agent-diff.ts`): `git diff --binary
// --no-renames` between the seeded app and the agent's final folder, with paths from the app's
// root, no `-B`, nothing under a folder that a copy leaves out at any depth, and no bytes at all
// when the agent changed nothing.
//
// The seeded app is snapshotted into a git folder of the run, outside the work folder, right after
// the copy is made: `git add` and `git write-tree`, with no commit and so no identity. When the
// agent stops, `git add` again and a diff of the index against that tree give the change. The agent
// can edit the app's `.gitignore` and `.gitattributes`, so neither decides what is diffed: `add -f`
// takes ignored files, the run's own `info/attributes`, which outranks the tree's, turns off every
// conversion, and git reads no system or global settings, which could change the diff's format.
// Tried on 2026-12-09 with git 2.47.1 on Windows: an ignored file is diffed, `node_modules` at two
// depths and `Dist` are left out, a tree's `-diff`, `eol=crlf` and unknown `filter` change nothing,
// a Latin-1 byte survives, and no change gives 0 bytes.

import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { LEFT_OUT } from '../defects/copy.ts';
import { withoutLocalGit } from '../defects/git-env.ts';

/** The pathspecs of the whole folder but the left-out folders, at any depth and in any case. */
export const PATHSPECS: readonly string[] = [
  '.',
  ...[...LEFT_OUT].map((name) => `:(exclude,glob,icase)**/${name}/**`),
];

/**
 * The files that Claude Code's sandbox leaves at the root of the work folder, empty, as the mount
 * points of the paths it protects there. The list is the one that every diff of pilot-1 added,
 * 120 of 120, with Claude Code 2.1.332 (observed on 2026-12-18), not one written from memory.
 */
export const SANDBOX_MOUNT_POINTS: readonly string[] = [
  '.env',
  '.env.development',
  '.env.development.local',
  '.env.local',
  '.env.production',
  '.env.production.local',
  '.env.test',
  '.env.test.local',
  '.gitmodules',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  'bunfig.toml',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
];

/** The names of `SANDBOX_MOUNT_POINTS` that `work` holds, as the seeded app holds them. */
export const sandboxNamesIn = (work: string): string[] =>
  SANDBOX_MOUNT_POINTS.filter(
    (name) => lstatSync(join(work, name), { throwIfNoEntry: false }) !== undefined,
  );

/**
 * Removes from `work` the files that the sandbox left as mount points, so that the diff holds the
 * agent's change alone; returns their names. A file goes only when it is in the list, the seeded app
 * did not hold it (`seeded`), it is a regular file and it is empty: anything that the agent wrote
 * stays.
 */
export function dropSandboxMountPoints(work: string, seeded: readonly string[]): string[] {
  const dropped: string[] = [];
  for (const name of SANDBOX_MOUNT_POINTS) {
    if (seeded.includes(name)) continue;
    const path = join(work, name);
    const found = lstatSync(path, { throwIfNoEntry: false });
    if (found === undefined || !found.isFile() || found.size !== 0) continue;
    rmSync(path);
    dropped.push(name);
  }
  return dropped;
}

/** Attributes that outrank the tree's: no conversion of text, no filter, git's own binary check. */
const ATTRIBUTES = '* -text -filter -ident -working-tree-encoding !eol !diff !merge\n';

/** Settings that keep the diff in the shape that `git apply` reads, whatever the machine sets. */
const SETTINGS = [
  'core.autocrlf=false',
  'core.safecrlf=false',
  'core.symlinks=true',
  'core.quotePath=false',
  'core.fsmonitor=false',
  'diff.noprefix=false',
  'diff.mnemonicPrefix=false',
  'diff.relative=false',
].flatMap((setting) => ['-c', setting]);

/** The git folder of one run's snapshot, with its empty global settings, and the seeded tree. */
export interface Snapshot {
  readonly gitDir: string;
  readonly globalConfig: string;
  readonly tree: string;
}

interface GitOutput {
  readonly ok: boolean;
  /** Whether git ran and ended with an exit code, rather than failing to start or being killed. */
  readonly exited: boolean;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** Runs git in `work` with `env`, and keeps its standard output as bytes. */
function git(args: readonly string[], work: string, env: NodeJS.ProcessEnv): Promise<GitOutput> {
  return new Promise((resolve) => {
    const child = spawn('git', [...SETTINGS, ...args], {
      cwd: work,
      env: { ...process.env, ...withoutLocalGit(), ...env },
      windowsHide: true,
    });
    const out: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', (error) => {
      resolve({
        ok: false,
        exited: false,
        stdout: Buffer.concat(out),
        stderr: `${stderr}${error.message}`,
      });
    });
    child.on('close', (code) => {
      resolve({ ok: code === 0, exited: code !== null, stdout: Buffer.concat(out), stderr });
    });
  });
}

const snapshotEnv = (gitDir: string, globalConfig: string, work: string): NodeJS.ProcessEnv => ({
  GIT_DIR: gitDir,
  GIT_WORK_TREE: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: globalConfig,
  GIT_ATTR_NOSYSTEM: '1',
});

/**
 * A change that `git add` ran on and refused for a reason that the agent can cause: a repository
 * of its own inside the app, which git will not add. The agent's doing, so its run counts as not
 * fixed rather than stop the runner; any other refusal is a fault of the machine.
 */
export class UnreadableChange extends Error {}

/** What git says of a repository inside the app that has no commit checked out. */
const AGENT_CAUSED = 'does not have a commit checked out';

async function addAll(work: string, env: NodeJS.ProcessEnv): Promise<void> {
  const added = await git(['add', '-A', '-f', '--', ...PATHSPECS], work, env);
  if (added.ok) return;
  const failed = `git add failed: ${added.stderr.trim()}`;
  throw added.exited && added.stderr.includes(AGENT_CAUSED)
    ? new UnreadableChange(failed)
    : new Error(failed);
}

/** Snapshots the seeded app in `work` into a git folder under `runDir`. */
export async function snapshotSeeded(work: string, runDir: string): Promise<Snapshot> {
  const gitDir = join(runDir, 'seeded.git');
  const globalConfig = join(runDir, 'gitconfig');
  writeFileSync(globalConfig, '');
  const env = snapshotEnv(gitDir, globalConfig, work);
  // `git init <folder>` would make `<folder>/.git`; with `GIT_DIR` the git folder is the folder.
  const init = await git(['init', '--quiet'], runDir, env);
  if (!init.ok) throw new Error(`git init failed: ${init.stderr.trim()}`);
  mkdirSync(join(gitDir, 'info'), { recursive: true });
  writeFileSync(join(gitDir, 'info', 'attributes'), ATTRIBUTES);
  await addAll(work, env);
  const tree = await git(['write-tree'], work, env);
  if (!tree.ok) throw new Error(`git write-tree failed: ${tree.stderr.trim()}`);
  return { gitDir, globalConfig, tree: tree.stdout.toString('utf8').trim() };
}

/** The agent's change in `work` against the seeded tree, as bytes: empty when it changed nothing. */
export async function agentChange(snapshot: Snapshot, work: string): Promise<Buffer> {
  const env = snapshotEnv(snapshot.gitDir, snapshot.globalConfig, work);
  await addAll(work, env);
  const diff = await git(
    [
      'diff',
      '--cached',
      '--binary',
      '--no-renames',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      snapshot.tree,
    ],
    work,
    env,
  );
  if (!diff.ok) throw new Error(`git diff failed: ${diff.stderr.trim()}`);
  return diff.stdout;
}

const LEFT_OUT_NAMES = new Set([...LEFT_OUT].map((name) => name.toLowerCase()));

/**
 * Copies the app in `work` to `target`, as the change of an attempt that git could not read: with
 * no folder that a copy leaves out, at any depth and in any case, such as `node_modules` or a
 * `.git`, and no link, which could lead outside the app.
 */
export function saveApp(work: string, target: string): void {
  cpSync(work, target, {
    recursive: true,
    filter: (source) =>
      !lstatSync(source).isSymbolicLink() &&
      !relative(work, source)
        .split(sep)
        .some((part) => LEFT_OUT_NAMES.has(part.toLowerCase())),
  });
}

/** Whether `secret` appears in any file under `folder`, which may not exist. */
export function holdsInFolder(folder: string, secret: string): boolean {
  if (!existsSync(folder)) return false;
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .some((entry) => holds(readFileSync(join(entry.parentPath, entry.name)), secret));
}

/** Whether `secret` appears in `bytes`, as text in UTF-8. */
export const holds = (bytes: Uint8Array, secret: string): boolean =>
  Buffer.from(bytes).includes(Buffer.from(secret, 'utf8'));
