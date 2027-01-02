// What the runner does before its first attempt, at a study's first start and whenever it
// resumes (ADR 0016, decision 1; ADR 0015, section 3), in this order:
// 1. reads the study's settings, and the credential from a file that only its owner can read,
//    never from its environment: the app's build and the grader's tools inherit that environment,
//    and on Linux any process of the same user can read it in `/proc/<pid>/environ`, which
//    removing a variable does not change (ADR 0014, section 3);
// 2. checks where its outputs go: outside the checkout, which must stay clean, and inside the home
//    folder, which the agent's sandbox denies, since a diff of the same task under another
//    condition is its answer;
// 3. makes the app's install, in a pilot; a study's is made before its lock is written;
// 4. checks the lock, with what it really launches, and in a pilot writes it on the first start;
// 5. builds B, after the check, since the build's folder is ignored and the lock cannot see it;
// 6. makes the grader's baseline, whose failure stops the runner before any run;
// 7. plans the runs and goes on from the rows already written.
// Everything outside comes through `StartTools`, so that the tests give their own.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ClaudeCodeBinary } from '../agent/binary.ts';
import type { Credential } from '../agent/port.ts';
import type { SandboxPolicy } from '../agent/settings.ts';
import type { WslMounts } from './wsl.ts';
import type { ServerBrowser } from '../conditions/browser.ts';
import type { ServerFiles } from '../conditions/conditions.ts';
import type { Defect } from '../defects/catalog.ts';
import type { Baseline, StepResult } from '../defects/verify.ts';
import type { GradingBaseline } from '../grader/grade.ts';
import type { RunRecord } from '../runs/record.ts';
import { readRuns } from '../runs/store.ts';
import type { RunCheck } from '../study/before-run.ts';
import { lockConfig, type RunnerEntry } from '../study/inputs.ts';
import type { LockConfig, Mode } from '../study/lock.ts';
import { isInside, realPathOf } from '../workspace/folders.ts';
import { probeRefusal, settingsSha256 } from '../probe/gate.ts';
import type { Harness, Study } from './attempt.ts';
import { layout, type Layout } from './layout.ts';
import { planRuns } from './plan.ts';
import { runSession, type Loop, type SessionEnd } from './runner.ts';
import { readStudySettings, type StudySettings } from './settings.ts';

/** The variables that may hold the credential, one of them at a time. */
export const CREDENTIAL_VARIABLES = {
  subscription: 'CLAUDE_CODE_OAUTH_TOKEN',
  'api-key': 'ANTHROPIC_API_KEY',
} as const;

/** The file beside the app's install that says that it was made in full. */
export const INSTALL_DONE = 'install.done';

/**
 * What the lock freezes outside git and the runner launches, known before B's build: Claude Code,
 * the browser, C's package and `re2`'s native module, which C loads at start.
 */
export interface LockInputs {
  readonly claudeCode: ClaudeCodeBinary;
  readonly browser: ServerBrowser;
  readonly cManifest: string;
  readonly re2Binary: string;
}

/** What the servers are, as each run starts them, once B is built. */
export interface ServerInfo {
  readonly node: string;
  readonly files: ServerFiles;
  /** Each server's version for the rows: B's with the short hash of its commit, C's from npm. */
  readonly versions: Readonly<Record<string, string>>;
}

/** What the start needs from the outside: the real tools, or the tests' doubles. */
export interface StartTools {
  /** The root of the checkout. */
  readonly root: string;
  /** This process's environment, which must hold no credential. */
  readonly env: NodeJS.ProcessEnv;
  /** The mode of a file, as `statSync` gives it. */
  readonly fileMode: (path: string) => number;
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** In WSL2, what it mounts that leads to Windows; null on another system (ADR 0018). */
  readonly wsl: () => WslMounts | null;
  readonly defects: () => readonly Defect[];
  readonly installApp: (folder: string) => Promise<string>;
  readonly lockInputs: () => LockInputs;
  /** The commit of the checkout, `git rev-parse HEAD`, which the probe's result holds. */
  readonly head: () => string;
  /** The servers, which need B's build. */
  readonly servers: () => ServerInfo;
  readonly writeLock: (config: LockConfig, mode: Mode, path: string) => void;
  readonly checkLock: (config: LockConfig, mode: Mode, lockFile: string | undefined) => RunCheck;
  readonly buildServer: () => Promise<StepResult>;
  readonly baseline: (stepMs: number) => Promise<GradingBaseline>;
  readonly harness: (
    baseline: Baseline,
    stepMs: number,
    place: Layout,
    claudeCode: ClaudeCodeBinary,
  ) => Harness;
  readonly loop: (results: string) => Loop;
  readonly log: (line: string) => void;
}

/** A refusal to start, with what to fix. */
export class StartRefused extends Error {}

/** The folder of WSL's own sockets, among them those of its interop with Windows. */
export const WSL_RUNTIME = '/run/WSL';

/**
 * The sandbox of the agent's commands on `platform` (ADR 0014, section 1): reads denied in the home
 * folder, which holds the clone and the outputs, and under `/mnt`; in WSL2, also in every mount
 * point under `/mnt`, each Windows drive wherever it is mounted, and WSL's own sockets, each by
 * name (ADR 0018, section 3); none on Windows, the fallback.
 */
export function sandboxOf(
  platform: NodeJS.Platform,
  wsl: WslMounts | null = null,
): SandboxPolicy | null {
  if (platform === 'win32') return null;
  const windows = wsl === null ? [] : [...new Set([...wsl.underMnt, ...wsl.drives]), WSL_RUNTIME];
  return { denyRead: ['~/', '/mnt', ...windows] };
}

/** What `act` gives, or a refusal that says what failed, `what`, and why. */
export function refusing<T>(what: string, act: () => T): T {
  try {
    return act();
  } catch (error) {
    if (error instanceof StartRefused) throw error;
    throw new StartRefused(`${what}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The credential in `file`, one line `NAME=value`, where `NAME` is one of
 * `CREDENTIAL_VARIABLES`. Neither variable may be in this process's environment. Outside Windows,
 * the file must be readable by its owner alone (mode 600 or stricter), and lie in the home folder,
 * whose reads the agent's sandbox denies, and outside `outputs`, whose run folders it reopens: the
 * agent's commands run as the same user, so the mode alone does not keep them out.
 */
export function readCredential(
  file: string,
  tools: Pick<StartTools, 'env' | 'platform' | 'fileMode' | 'home'>,
  outputs: string,
): Credential {
  for (const name of Object.values(CREDENTIAL_VARIABLES)) {
    if (tools.env[name] !== undefined) {
      throw new StartRefused(
        `unset ${name}: the runner reads its credential from --credential-file, so that no process it starts inherits it`,
      );
    }
  }
  if (tools.platform !== 'win32') {
    const place = realPathOf(file);
    if (!isInside(realPathOf(tools.home), place) || isInside(realPathOf(outputs), place)) {
      throw new StartRefused(
        `${file} must lie in the home folder, which the agent's sandbox denies, and outside the outputs`,
      );
    }
  }
  if (tools.platform !== 'win32' && (tools.fileMode(file) & 0o077) !== 0) {
    throw new StartRefused(
      `${file} can be read by others: make it readable by its owner alone (chmod 600)`,
    );
  }
  const lines = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  const match = lines.length === 1 ? /^([A-Z_]+)=(\S+)$/.exec(lines[0]?.trim() ?? '') : null;
  const kind = (Object.keys(CREDENTIAL_VARIABLES) as (keyof typeof CREDENTIAL_VARIABLES)[]).find(
    (name) => CREDENTIAL_VARIABLES[name] === match?.[1],
  );
  const value = match?.[2];
  if (kind === undefined || value === undefined) {
    throw new StartRefused(
      `${file} must hold one line, ${CREDENTIAL_VARIABLES.subscription}=<token> or ${CREDENTIAL_VARIABLES['api-key']}=<key>`,
    );
  }
  return kind === 'subscription' ? { kind, token: value } : { kind, key: value };
}

/** The study's outputs folder, after checking where it lies; it is made if missing. */
export function outputsFolder(
  tools: Pick<StartTools, 'root' | 'platform' | 'home'>,
  outputs: string,
  settings: StudySettings,
  tasks: readonly string[],
): Layout {
  const folder = realPathOf(join(outputs, settings.study));
  if (isInside(realPathOf(tools.root), folder)) {
    throw new StartRefused(`the outputs ${folder} lie inside the checkout, which must stay clean`);
  }
  if (tools.platform !== 'win32' && !isInside(realPathOf(tools.home), folder)) {
    throw new StartRefused(
      `the outputs ${folder} must lie in the home folder, whose reads the agent's sandbox denies`,
    );
  }
  const lower = folder.toLowerCase();
  for (const word of ['fixtures', ...tasks]) {
    if (lower.includes(word.toLowerCase())) {
      throw new StartRefused(
        `the outputs ${folder} name ${word}, which the agent's folder would show`,
      );
    }
  }
  mkdirSync(folder, { recursive: true });
  return layout(folder);
}

/** The study's tasks: the defects of its kind, `study` or `pilot`. */
function tasksOf(tools: Pick<StartTools, 'defects'>, settings: StudySettings): Defect[] {
  const tasks = tools.defects().filter((defect) => defect.metadata.kind === settings.mode);
  if (tasks.length === 0) throw new StartRefused(`there is no defect of kind ${settings.mode}`);
  return tasks;
}

/**
 * The app's install of the study at `place`. A pilot makes it on its first start; a study's must
 * exist, since its lock, written before the preregistration's tag, holds its hash.
 */
export async function ensureInstall(
  tools: Pick<StartTools, 'installApp'>,
  place: Layout,
  mode: Mode,
  make = mode === 'pilot',
): Promise<void> {
  const done = join(place.outputs, INSTALL_DONE);
  if (existsSync(done)) return;
  if (!make) {
    throw new StartRefused(
      `the study has no install of the app: make it with npm run study -- install, before its lock`,
    );
  }
  // An install that stopped halfway is made again.
  rmSync(place.install, { recursive: true, force: true, maxRetries: 3 });
  await tools.installApp(place.install);
  writeFileSync(done, 'The install of the app was made in full.\n');
}

/** The inputs outside git that the lock freezes: what the runner launches (ADR 0016). */
export function runnerEntries(
  info: LockInputs,
  place: Layout,
  settings: StudySettings,
): RunnerEntry[] {
  return [
    { name: 'claude-code', kind: 'file', where: 'outside', path: info.claudeCode.executable },
    // The shell's folder of its revision, `chromium_headless_shell-<revision>`.
    {
      name: 'chromium',
      kind: 'folder',
      where: 'outside',
      path: dirname(dirname(info.browser.path)),
    },
    { name: 'server-c', kind: 'folder', where: 'outside', path: dirname(info.cManifest) },
    { name: 're2-binary', kind: 'file', where: 'outside', path: info.re2Binary },
    { name: 'app-install', kind: 'folder', where: 'outside', path: place.install },
    { name: 'model', kind: 'value', value: settings.model },
    { name: 'effort', kind: 'value', value: settings.effort },
    { name: 'node', kind: 'node' },
  ];
}

/** The lock's configuration of the study whose settings file is `settingsFile`, from the root. */
export function studyConfig(
  info: LockInputs,
  place: Layout,
  settings: StudySettings,
  settingsFile: string,
): LockConfig {
  return lockConfig(runnerEntries(info, place, settings), settingsFile.split('\\').join('/'));
}

/** What the runner needs before its loop: the settings, the outputs and the tasks. */
export interface Begun {
  readonly settings: StudySettings;
  readonly place: Layout;
  readonly tasks: readonly Defect[];
}

/** Reads the settings at `settingsFile`, from the root, and checks the outputs. */
export function begin(tools: StartTools, settingsFile: string, outputs: string): Begun {
  const settings = refusing('the settings cannot be read', () =>
    readStudySettings(join(tools.root, settingsFile)),
  );
  const tasks = tasksOf(tools, settings);
  const place = outputsFolder(
    tools,
    outputs,
    settings,
    tasks.map((task) => task.metadata.id),
  );
  return { settings, place, tasks };
}

/** Starts or resumes the study whose settings file is `settingsFile`, and runs it. */
export async function startStudy(
  tools: StartTools,
  settingsFile: string,
  outputs: string,
  credentialFile: string,
): Promise<SessionEnd> {
  const credential = refusing('the credential cannot be read', () =>
    readCredential(credentialFile, tools, outputs),
  );
  const { settings, place, tasks } = begin(tools, settingsFile, outputs);
  await ensureInstall(tools, place, settings.mode);
  const inputs = refusing('the inputs of the lock cannot be found', () => tools.lockInputs());
  const refusal = probeRefusal(place.outputs, {
    settingsSha256: settingsSha256(readFileSync(join(tools.root, settingsFile))),
    claudeCode: inputs.claudeCode.version,
    head: tools.head(),
    platform: tools.platform,
  });
  if (refusal !== null) throw new StartRefused(`the ${settings.mode} may not run: ${refusal}`);
  const config = studyConfig(inputs, place, settings, settingsFile);
  const lockFile = settings.mode === 'pilot' ? place.pilotLock : undefined;
  if (lockFile !== undefined && !existsSync(lockFile)) {
    refusing("the pilot's lock cannot be written", () => {
      tools.writeLock(config, 'pilot', lockFile);
    });
    tools.log(`wrote the pilot's lock file, ${lockFile}`);
  }
  const check = tools.checkLock(config, settings.mode, lockFile);
  if (!check.ok) {
    const lines = check.refusals.map(({ check: name, message }) => `${name}: ${message}`);
    throw new StartRefused(`the ${settings.mode} may not run:\n${lines.join('\n')}`);
  }
  const built = await tools.buildServer();
  if (!built.ok) throw new StartRefused(`B did not build:\n${built.output.slice(-2_000)}`);
  const info = refusing('the servers cannot start', () => tools.servers());
  const baseline = await tools.baseline(settings.gradingStepMs);
  if (!baseline.ok) {
    throw new StartRefused(
      `the grader's baseline failed: ${baseline.failure.detail}\n${baseline.message}`,
    );
  }
  const study: Study = {
    settings,
    layout: place,
    defects: new Map(tasks.map((defect) => [defect.metadata.id, defect])),
    credential,
    versions: {
      claudeCode: inputs.claudeCode.version,
      model: settings.model,
      effort: settings.effort,
      node: process.versions.node,
      chromium: inputs.browser.version,
      mcpServers: { ...info.versions },
    },
    lockSha256: check.lockSha256,
    servers: { node: info.node, files: info.files, browser: inputs.browser },
    sandbox: sandboxOf(tools.platform, tools.wsl()),
  };
  if (tools.platform === 'win32') {
    tools.log(
      'no sandbox on Windows: the isolation is checked afterwards, not enforced (ADR 0014)',
    );
  }
  const plan = planRuns(
    tasks.map((task) => ({ id: task.metadata.id, stratum: task.metadata.stratum })),
    settings.repetitions,
    settings.seed,
  );
  const rows: RunRecord[] = existsSync(place.results) ? readRuns(place.results) : [];
  const harness = tools.harness(
    baseline.baseline,
    settings.gradingStepMs,
    place,
    inputs.claudeCode,
  );
  return runSession(study, harness, tools.loop(place.results), plan, rows);
}
