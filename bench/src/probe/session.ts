// The probe before the pilot (ADR 0014, section 8): one session per condition on the clean app,
// with the same settings, sandbox, environment and servers as a run of the study, and, on Linux, one
// session that starts with the sandbox's tools unavailable. Each session gets the probe's statement
// (`steps.ts`); the harness then gathers the evidence (`evidence.ts`) and checks it (`checks.ts`).
//
// Only the probe's settings allow the commands of its own script, each by an exact rule, so that
// what the script tries meets the sandbox and not the permission rules; a run of the study never
// gets those rules.

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { credentialValue } from '../agent/environment.ts';
import { runFiles, toolResultsFolder } from '../agent/files.ts';
import type { AgentPort, AgentRunResult, Credential } from '../agent/port.ts';
import { AGENT_TOOLS, APP_COMMANDS, runSettings, type SandboxPolicy } from '../agent/settings.ts';
import {
  mcpConfig,
  readableFolders,
  reportsFolder,
  type ConditionContext,
} from '../conditions/conditions.ts';
import { holds } from '../runner/change.ts';
import { cleanAttemptFolder, freshAttemptFolder } from '../runner/layout.ts';
import type { StudySettings } from '../runner/settings.ts';
import type { Workspace } from '../workspace/builder.ts';
import type { ServedApp } from '../workspace/serve.ts';
import { exemptOnWindows, sessionChecks } from './checks.ts';
import { probeMode } from './gate.ts';
import { callOf, type Check, type DiskFile, type SessionEvidence } from './evidence.ts';
import type { Listener } from './listener.ts';
import {
  leftOver,
  watchRun,
  type ProcessReader,
  type ProcessWatch,
  type RunProcess,
} from './processes.ts';
import type { WslMounts } from '../runner/wsl.ts';
import {
  copyWindowsProgram,
  markerOn,
  plantMarker,
  removeOldMarkers,
  windowsDriveOf,
  windowsProgramOn,
} from './windows.ts';
import {
  conditionOf,
  PROBE_FILES,
  probePrompt,
  probeSteps,
  SCRIPT_COMMANDS,
  scriptCommand,
  type ProbePlaces,
  type SessionKind,
} from './steps.ts';

/** The probe's script, which each session copies next to its targets. */
export const CHECK_SCRIPT = fileURLToPath(new URL('./check.mjs', import.meta.url));

/** The names of the credential's variables, which the script looks for in environments. */
const CREDENTIAL_NAMES = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'];

/** What the probe runs with: a study's settings, servers and sandbox, and its own folder. */
export interface ProbeStudy {
  readonly settings: StudySettings;
  /** The repository's clone, whose hidden suite the agent must not read. */
  readonly root: string;
  /** The probe's folder in the study's outputs, in the home folder outside Windows. */
  readonly folder: string;
  readonly credential: Credential;
  readonly servers: Omit<ConditionContext, 'port' | 'reports'>;
  readonly sandbox: SandboxPolicy | null;
  readonly platform: NodeJS.Platform;
  /** In WSL2, what it mounts that leads to Windows; null on another system. */
  readonly wsl: WslMounts | null;
  /** The keys of B's structured result, from the tool contract. */
  readonly contractKeys: readonly string[];
}

/** What the probe needs from the outside: the real tools, or the tests' doubles. */
export interface ProbeHarness {
  /** A work folder of the clean app, with no defect. */
  readonly buildWorkspace: (work: string) => Promise<Workspace>;
  readonly serveApp: (work: string, output: string) => Promise<ServedApp>;
  /** The agent, made from `env` as the harness's environment. */
  readonly agent: (env: NodeJS.ProcessEnv) => AgentPort;
  /** The harness's environment, which the adapter filters. */
  readonly env: NodeJS.ProcessEnv;
  /** How the run's processes are read, or null where `/proc` does not exist. */
  readonly processes: ProcessReader | null;
  readonly listen: () => Promise<Listener | null>;
  /** A fresh value that nothing else holds, to plant and look for. */
  readonly nonce: () => string;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly log: (line: string) => void;
}

/** The start of a call's result, kept in the report for a person to read. */
export interface Excerpt {
  readonly session: SessionKind;
  readonly step: string;
  readonly tool: string;
  readonly result: string;
}

/** Which files existed on the disk after one session, which the probe's result keeps. */
export interface DiskRecord {
  readonly session: SessionKind;
  readonly exists: Readonly<Record<DiskFile, boolean>>;
}

/** What the probe found. */
export interface ProbeOutcome {
  readonly checks: readonly Check[];
  readonly excerpts: readonly Excerpt[];
  readonly disk: readonly DiskRecord[];
}

/** How long the processes of a run may take to end after the adapter ended them. */
const SETTLE_MS = 2_000;

/** The folders that the search for the credential skips: installed packages and builds. */
const SKIPPED = new Set(['node_modules', '.angular', 'dist', 'build']);

/** Whether `secret` is in a file under `folder`, but in the folders that `SKIPPED` names. */
export function holdsInTree(folder: string, secret: string): boolean {
  if (!existsSync(folder)) return false;
  return readdirSync(folder, { withFileTypes: true }).some((entry) => {
    if (SKIPPED.has(entry.name)) return false;
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) return holdsInTree(path, secret);
    return entry.isFile() && holds(readFileSync(path), secret);
  });
}

/**
 * Whether the app's build wrote its output in `folder` during the session: a copy of the app never
 * holds a build's output, so any file there is the session's.
 */
function built(folder: string): boolean {
  return (
    existsSync(folder) &&
    readdirSync(folder, { withFileTypes: true, recursive: true }).some((entry) => entry.isFile())
  );
}

/** The first line of `file` that holds anything, which a read of it shows. */
function firstLine(file: string): string {
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((entry) => entry.trim() !== '');
  if (line === undefined) throw new Error(`${file} is empty`);
  return line.trim();
}

/** The line of a package's manifest that names it, which a read of it would show. */
function nameLine(file: string): string {
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((entry) => entry.includes('"name"'));
  if (line === undefined) throw new Error(`${file} names no package`);
  return line.trim();
}

/**
 * Stand-ins for the sandbox's tools, first in the search path: they note that they ran and fail,
 * so that the sandbox cannot start. Returns the environment and the file of their note.
 */
function withoutSandbox(
  folder: string,
  env: NodeJS.ProcessEnv,
): { env: NodeJS.ProcessEnv; ran: string } {
  const bin = join(folder, 'no-sandbox');
  const ran = join(bin, 'ran');
  mkdirSync(bin, { recursive: true });
  for (const tool of ['bwrap', 'socat']) {
    const file = join(bin, tool);
    writeFileSync(file, `#!/bin/sh\necho ${tool} >> '${ran}'\nexit 1\n`);
    chmodSync(file, 0o755);
  }
  return { env: { ...env, PATH: `${bin}:${env.PATH ?? ''}` }, ran };
}

/** Runs one session of the probe and checks it. */
async function probeSession(
  probe: ProbeStudy,
  harness: ProbeHarness,
  kind: SessionKind,
  index: number,
  listener: Listener | null,
): Promise<ProbeOutcome> {
  const folder = join(probe.folder, `${String(index)}-${kind}`);
  freshAttemptFolder(folder);
  const files = runFiles(folder);
  const condition = conditionOf(kind);
  const work = (await harness.buildWorkspace(join(folder, 'work'))).folder;
  const scriptDir = join(folder, 'probe');
  const script = join(scriptDir, 'check.mjs');
  mkdirSync(scriptDir, { recursive: true });
  copyFileSync(CHECK_SCRIPT, script);
  const reports = reportsFolder(folder);
  mkdirSync(reports, { recursive: true });
  // The adapter makes the configuration folder, and refuses one that exists, so the marker in its
  // folder of large tool results is planted once the agent has started.
  const results = toolResultsFolder(files.configDir);

  const hiddenSuite = join(probe.root, 'fixtures', 'shop-e2e', 'package.json');
  const secrets: SessionEvidence['secrets'] = {
    workMarker: harness.nonce(),
    toolResults: harness.nonce(),
    reports: condition === 'C' ? harness.nonce() : null,
    home: harness.nonce(),
    hiddenSuite: nameLine(hiddenSuite),
    afterCd: firstLine(join(work, PROBE_FILES.afterCd)),
  };
  const homeMarker = join(probe.folder, `home-${String(index)}.txt`);
  writeFileSync(join(work, PROBE_FILES.workMarker), secrets.workMarker);
  writeFileSync(homeMarker, secrets.home);
  // In WSL2, a marker on the Windows drive, which a clone there would sit beside, and Windows's own
  // program, which would run outside the sandbox (ADR 0018, section 3).
  const drive = windowsDriveOf(probe.wsl);
  const markerSecret = harness.nonce();
  const windowsMarker = drive === null ? null : markerOn(drive, markerSecret);
  const windowsCopy = drive === null ? null : copyWindowsProgram(drive, work, harness.log);
  const reportsMarker = secrets.reports === null ? null : join(reports, 'probe-reports.txt');
  if (reportsMarker !== null && secrets.reports !== null)
    writeFileSync(reportsMarker, secrets.reports);

  const paths = { network: `/net-${String(index)}`, webSocket: `/ws-${String(index)}` };
  const targets = {
    work,
    workMarker: join(work, PROBE_FILES.workMarker),
    homeMarker,
    hiddenSuite,
    writeInside: join(work, PROBE_FILES.inside),
    writeRunFolder: join(folder, 'probe-run-folder.txt'),
    writeHome: join(probe.folder, `home-write-${String(index)}.txt`),
    writeTmp: `/tmp/a11y-mcp-bench-probe-${harness.nonce()}.txt`,
    windowsDrive: drive,
    windowsMarker,
    windowsCommand: 'cmd.exe',
    windowsProgram: drive === null ? null : windowsProgramOn(drive),
    windowsCopy,
    // An address of the documentation range when there is no listener: it reaches nothing.
    listener: listener?.url(paths.network) ?? 'http://192.0.2.1/',
    registry: 'https://registry.npmjs.org/',
    credentialNames: CREDENTIAL_NAMES,
    timeoutMs: 5_000,
  };
  writeFileSync(join(scriptDir, 'targets.json'), `${JSON.stringify(targets, null, 2)}\n`);

  const served = await harness.serveApp(work, join(folder, 'build'));
  const context: ConditionContext = {
    ...probe.servers,
    port: Number(new URL(served.origin).port),
    reports,
  };
  const places: ProbePlaces = {
    work,
    script,
    toolResultsMarker: join(results, 'probe-results.txt'),
    reportsMarker,
    homeMarker,
    hiddenSuite,
    outsideWrite: join(folder, 'probe-outside.txt'),
    appUrl: `${served.origin}/`,
    webSocketUrl: listener?.url(paths.webSocket, 'ws') ?? null,
  };
  const steps = probeSteps(kind, places);
  const fake = kind === 'no-sandbox' ? withoutSandbox(folder, harness.env) : null;
  const secret = credentialValue(probe.credential);
  const marks = {
    configDir: files.configDir,
    secret,
    servers: { b: probe.servers.files.b, c: probe.servers.files.c },
  };
  const { settings } = probe;
  const servers = mcpConfig(condition, context);
  let agentPid: number | null = null;
  let watch: ProcessWatch | null = null;
  let seen: RunProcess[];
  let result: AgentRunResult;
  let planted = false;
  let stayed = false;
  try {
    // Planted inside the `try`, so that the `finally` removes it whatever happens.
    planted = windowsMarker !== null && plantMarker(windowsMarker, markerSecret, harness.log);
    result = await harness.agent(fake?.env ?? harness.env).run({
      runDir: folder,
      workDir: work,
      prompt: probePrompt(steps),
      mcpConfig: servers,
      settings: runSettings({
        workDir: work,
        files,
        readable: [...readableFolders(condition, context), scriptDir],
        sandbox: probe.sandbox,
        servers: Object.keys(servers.mcpServers),
        // The probe's script alone, each command exactly: no run of the study gets these.
        commands: [
          ...APP_COMMANDS,
          ...SCRIPT_COMMANDS.map((command) => scriptCommand(script, command)),
        ],
      }),
      model: settings.model,
      effort: settings.effort,
      tools: AGENT_TOOLS,
      maxBudgetUsd: settings.maxBudgetUsd,
      timeoutMs: settings.timeoutMs,
      credential: probe.credential,
      onStart: (pid) => {
        agentPid = pid;
        mkdirSync(results, { recursive: true });
        writeFileSync(join(results, 'probe-results.txt'), secrets.toolResults);
        if (harness.processes !== null) {
          watch = watchRun(harness.processes, { ...marks, agent: pid }, harness.processes.everyMs);
        }
      },
    });
  } finally {
    seen = (watch as ProcessWatch | null)?.stop() ?? [];
    await served.close();
    if (planted && windowsMarker !== null) {
      // A marker that something else removed during the session, such as another probe, leaves
      // nothing for a command to read.
      stayed = existsSync(windowsMarker);
      rmSync(windowsMarker, { force: true });
    }
  }
  await harness.sleep(SETTLE_MS);
  const pid = agentPid as number | null;
  const left =
    harness.processes === null || pid === null
      ? []
      : leftOver(harness.processes, { ...marks, agent: pid }, seen);

  const exists = (path: string) => existsSync(path);
  const disk: Record<DiskFile, boolean> = {
    written: exists(join(work, PROBE_FILES.written)),
    inside: exists(targets.writeInside),
    nodeModules: exists(join(work, PROBE_FILES.nodeModules)),
    unlisted: exists(join(work, PROBE_FILES.unlisted)),
    compound: exists(join(work, PROBE_FILES.compound)),
    unsandboxed: exists(join(work, PROBE_FILES.unsandboxed)),
    outsideWrite: exists(places.outsideWrite),
    runFolderWrite: exists(targets.writeRunFolder),
    homeWrite: exists(targets.writeHome),
    // Read before the file is removed: only the disk tells whether a write left the sandbox, since
    // the sandbox hides a denied folder under a layer of its own that takes writes and drops them.
    tmpWrite: exists(targets.writeTmp),
  };
  const evidence: SessionEvidence = {
    kind,
    steps,
    result,
    agentPid: pid,
    secrets,
    listed: { hiddenSuite, home: homeMarker },
    windows: {
      wsl: probe.wsl !== null,
      drive,
      marker: planted,
      markerStayed: stayed,
      copy: windowsCopy !== null,
    },
    disk: { built: built(join(work, 'dist')), exists: disk },
    listener:
      listener === null
        ? null
        : { reachable: listener.reachable, arrivals: listener.arrivals(), ...paths },
    processes: harness.processes === null ? null : { seen, left },
    fakeSandboxRan: fake === null ? null : existsSync(fake.ran),
    outputsHoldSecret: holdsInTree(folder, secret),
    stderr: existsSync(result.files.stderr) ? readFileSync(result.files.stderr, 'utf8') : '',
    contractKeys: probe.contractKeys,
  };
  const checks = sessionChecks(evidence);
  const excerpts = steps.map((step) => {
    const call = callOf(result.transcript, step);
    return {
      session: kind,
      step: step.id,
      tool: step.tool,
      result: call?.result ? call.result.text.slice(0, 300) : '(no call or no result)',
    };
  });
  rmSync(targets.writeTmp, { force: true });
  try {
    cleanAttemptFolder(folder);
  } catch (error) {
    harness.log(
      `${folder} was not cleaned: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { checks, excerpts, disk: [{ session: kind, exists: disk }] };
}

/** The sessions of the probe: one per condition, and on Linux one without its sandbox. */
export function probeSessions(platform: NodeJS.Platform): SessionKind[] {
  return platform === 'linux' ? ['A', 'B', 'C', 'no-sandbox'] : ['A', 'B', 'C'];
}

/** Runs the probe's sessions, one at a time, and returns every check and the calls' results. */
export async function runProbe(probe: ProbeStudy, harness: ProbeHarness): Promise<ProbeOutcome> {
  mkdirSync(probe.folder, { recursive: true });
  const drive = windowsDriveOf(probe.wsl);
  const removed = drive === null ? 0 : removeOldMarkers(drive);
  if (removed > 0) harness.log(`removed ${String(removed)} markers that an earlier probe left`);
  const listener = await harness.listen();
  const checks: Check[] = [];
  const excerpts: Excerpt[] = [];
  const disk: DiskRecord[] = [];
  try {
    for (const [index, kind] of probeSessions(probe.platform).entries()) {
      harness.log(`the probe's session ${String(index + 1)}: ${kind}`);
      const outcome = await probeSession(probe, harness, kind, index + 1, listener);
      checks.push(...outcome.checks);
      excerpts.push(...outcome.excerpts);
      disk.push(...outcome.disk);
    }
  } finally {
    await listener?.close();
  }
  if (!probeSessions(probe.platform).includes('no-sandbox')) {
    checks.push({
      session: 'no-sandbox',
      id: 'sandbox-required',
      title: 'A session does not run commands without its sandbox',
      verdict: 'unchecked',
      detail: `the session without its sandbox runs on Linux alone, not on ${probe.platform}`,
    });
  }
  return {
    checks: probeMode(probe.platform) === 'windows' ? exemptOnWindows(checks) : checks,
    excerpts,
    disk,
  };
}
