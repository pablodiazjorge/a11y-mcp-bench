// One attempt at one run (ADR 0014; ADR 0015, sections 2 and 3): its copy of the app, the served
// app, the agent, the checks of the session, the agent's change and its grade, and the row that
// says how it ended. Everything outside the harness's own decisions comes through `Harness`, so
// that the tests can give a fake agent and doubles of the copy, the served app and the grader.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { toolResultsFolder, runFiles } from '../agent/files.ts';
import { credentialValue } from '../agent/environment.ts';
import type { AgentPort, AgentRunResult, Credential } from '../agent/port.ts';
import { AGENT_TOOLS, runSettings, type SandboxPolicy } from '../agent/settings.ts';
import {
  mcpConfig,
  readableFolders,
  reportsFolder,
  type ConditionContext,
} from '../conditions/conditions.ts';
import { checkIsolation } from '../conditions/isolation.ts';
import { taskPrompt } from '../conditions/prompt.ts';
import type { Defect } from '../defects/catalog.ts';
import type { Grading } from '../grader/grade.ts';
import { NO_BYTES_SHA256, runRecordSchema, type RunRecord } from '../runs/record.ts';
import type { Workspace } from '../workspace/builder.ts';
import type { ServedApp } from '../workspace/serve.ts';
import {
  dropSandboxMountPoints,
  holds,
  holdsInFolder,
  sandboxNamesIn,
  saveApp,
  UnreadableChange,
  type Snapshot,
} from './change.ts';
import { isolationFlags } from './flags.ts';
import { freshAttemptFolder, type Layout } from './layout.ts';
import { agentRow, beforeAgent, failureOf, gradeRow } from './outcome.ts';
import type { PlannedRun } from './plan.ts';
import type { StudySettings } from './settings.ts';

/** The row of an attempt that waits for its grade, kept in its folder until the row is written. */
export const PENDING_ROW = 'pending-row.json';

/** The agent's process id, which outside Windows names its process group, in its attempt's folder. */
export const AGENT_PID = 'agent.pid';

/** What the runner fixes for a whole session. */
export interface Study {
  readonly settings: StudySettings;
  readonly layout: Layout;
  readonly defects: ReadonlyMap<string, Defect>;
  readonly credential: Credential;
  readonly versions: RunRecord['versions'];
  readonly lockSha256: string;
  /** Node, the servers' files and their browser, which every run's servers share. */
  readonly servers: Omit<ConditionContext, 'port' | 'reports'>;
  /** The agent's sandbox, or null where it cannot run (the Windows fallback of ADR 0014). */
  readonly sandbox: SandboxPolicy | null;
}

/** What an attempt needs from the outside: the real tools, or the tests' doubles. */
export interface Harness {
  readonly buildWorkspace: (defect: Defect, work: string) => Promise<Workspace>;
  readonly checkWorkspace: (work: string, digest: string) => void;
  readonly serveApp: (work: string, output: string) => Promise<ServedApp>;
  readonly snapshot: (work: string, attemptFolder: string) => Promise<Snapshot>;
  readonly change: (snapshot: Snapshot, work: string) => Promise<Uint8Array>;
  readonly agent: AgentPort;
  readonly grade: (defect: Defect, diffFile: string) => Promise<Grading>;
  readonly now: () => number;
  /** The start of the day of a time, from which the day's share of failures counts. */
  readonly dayStart: (now: number) => number;
  /** Whether a process is still the agent of the attempt in a folder, as `isAgentOf` checks. */
  readonly isAgent: (pid: number, folder: string) => boolean;
  /** Ends a process and every process that it started, as `killTree` does. */
  readonly endAgent: (pid: number) => void;
  readonly log: (line: string) => void;
}

/** A copy made for an attempt, before its agent starts. */
export interface Prepared {
  readonly folder: string;
  readonly work: string;
  readonly digest: string;
  readonly snapshot: Snapshot;
  /** The names of the sandbox's mount points that the seeded app held, which the runner keeps. */
  readonly seededMountPoints: readonly string[];
}

/**
 * The grade of a change that could not be read: not fixed, with no part run, and the hash of no
 * bytes, since no diff exists; its mark asks for a review by hand.
 */
const UNREADABLE: NonNullable<RunRecord['grade']> = {
  fixed: false,
  parts: {
    expectedFailures: 'not-run',
    regressions: 'not-run',
    build: 'not-run',
    unitTests: 'not-run',
    lint: 'not-run',
  },
  restored: [],
  outsideSrc: [],
  diffSha256: NO_BYTES_SHA256,
  unreadable: true,
};

/** A fault of the harness, not of a run, that stops the runner with no row. */
export class RunnerStop extends Error {}

/** How an attempt or a grading ended. */
export interface Outcome {
  readonly row: RunRecord;
  /** The hidden suite ran past its limit on the agent's change: the author looks at it by hand. */
  readonly overrun: boolean;
}

function defectOf(study: Study, task: string): Defect {
  const defect = study.defects.get(task);
  if (defect === undefined) throw new RunnerStop(`no defect named ${task}`);
  return defect;
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Makes the copy of `planned`'s attempt in a fresh folder of its own, and snapshots it. */
export async function prepare(
  study: Study,
  harness: Harness,
  planned: PlannedRun,
  attempt: number,
): Promise<Prepared> {
  const folder = study.layout.attempt(planned.position, attempt);
  freshAttemptFolder(folder);
  const workspace = await harness.buildWorkspace(
    defectOf(study, planned.task),
    join(folder, 'work'),
  );
  const snapshot = await harness.snapshot(workspace.folder, folder);
  return {
    folder,
    work: workspace.folder,
    digest: workspace.digest,
    snapshot,
    seededMountPoints: sandboxNamesIn(workspace.folder),
  };
}

/** The fields of an attempt's row that do not depend on how it ended. */
function rowBase(
  study: Study,
  planned: PlannedRun,
  attempt: number,
  startedAt: string,
): Omit<RunRecord, 'agent' | 'infrastructureFailure' | 'grade'> {
  return {
    format: 1,
    study: study.settings.study,
    mode: study.settings.mode,
    task: planned.task,
    stratum: planned.stratum,
    condition: planned.condition,
    repetition: planned.repetition,
    attempt,
    order: { seed: study.settings.seed, position: planned.position },
    versions: study.versions,
    startedAt,
    lockSha256: study.lockSha256,
  };
}

/** A row checked against the schema, so that a fault of the runner never reaches the file. */
function checked(row: RunRecord): RunRecord {
  const parsed = runRecordSchema.safeParse(row);
  if (!parsed.success) {
    throw new RunnerStop(`the runner made a row that is not valid: ${parsed.error.message}`);
  }
  return parsed.data;
}

/** Starts the agent on the served app; the app is closed whatever happens. */
async function runAgent(
  study: Study,
  harness: Harness,
  planned: PlannedRun,
  prepared: Prepared,
  served: ServedApp,
): Promise<AgentRunResult> {
  const { folder, work } = prepared;
  const port = Number(new URL(served.origin).port);
  const files = runFiles(folder);
  const reports = reportsFolder(folder);
  mkdirSync(reports, { recursive: true });
  const context: ConditionContext = { ...study.servers, port, reports };
  const { settings } = study;
  const pidFile = join(folder, AGENT_PID);
  const servers = mcpConfig(planned.condition, context);
  try {
    return await harness.agent.run({
      runDir: folder,
      workDir: work,
      prompt: taskPrompt(defectOf(study, planned.task).metadata.route, port),
      mcpConfig: servers,
      settings: runSettings({
        workDir: work,
        files,
        readable: readableFolders(planned.condition, context),
        sandbox: study.sandbox,
        servers: Object.keys(servers.mcpServers),
      }),
      model: settings.model,
      effort: settings.effort,
      tools: AGENT_TOOLS,
      maxBudgetUsd: settings.maxBudgetUsd,
      timeoutMs: settings.timeoutMs,
      credential: study.credential,
      // Kept so that a runner that crashes during the run can end the agent's group when it resumes.
      onStart: (pid) => {
        writeFileSync(pidFile, String(pid));
      },
    });
  } finally {
    // The adapter has ended the agent's tree by then, and the id may name another process later.
    rmSync(pidFile, { force: true });
  }
}

/**
 * Runs one attempt of `planned`, on the copy that `prepared` made, or on one made now, and grades
 * it. Returns its row, which the caller writes. A copy, a served app or a digest that fails is a
 * failure before the agent, with no session; an agent that cannot start stops the runner.
 */
export async function runAttempt(
  study: Study,
  harness: Harness,
  planned: PlannedRun,
  attempt: number,
  prepared: Promise<Prepared> | null,
): Promise<Outcome> {
  const base = rowBase(study, planned, attempt, new Date(harness.now()).toISOString());
  const before = (cause: Parameters<typeof beforeAgent>[0], error: unknown): Outcome => {
    harness.log(
      `${planned.task} ${planned.condition}: ${beforeAgent(cause).detail}: ${message(error)}`,
    );
    return {
      row: checked({
        ...base,
        agent: null,
        infrastructureFailure: beforeAgent(cause),
        grade: null,
      }),
      overrun: false,
    };
  };
  let copy: Prepared;
  try {
    copy = await (prepared ?? prepare(study, harness, planned, attempt));
  } catch (error) {
    return before('prepare', error);
  }
  let served: ServedApp;
  try {
    served = await harness.serveApp(copy.work, join(copy.folder, 'build'));
  } catch (error) {
    return before('serve', error);
  }
  let result: AgentRunResult;
  try {
    try {
      harness.checkWorkspace(copy.work, copy.digest);
    } catch (error) {
      return before('digest', error);
    }
    result = await runAgent(study, harness, planned, copy, served);
  } finally {
    await served.close();
  }
  if (result.startError !== null) {
    throw new RunnerStop(`Claude Code did not start: ${result.startError}`);
  }
  return ended(study, harness, planned, copy, result, base, served.origin);
}

/**
 * Removes from the work folder the empty files that the sandbox left as mount points, before the
 * diff, and logs which. Without the sandbox, as in the Windows fallback, nothing mounted them. A
 * file that cannot be removed stops the runner, as an app that cannot be saved does.
 */
export function dropMountPoints(
  study: Study,
  harness: Harness,
  planned: PlannedRun,
  copy: Prepared,
  drop: typeof dropSandboxMountPoints = dropSandboxMountPoints,
): void {
  if (study.sandbox === null) return;
  let dropped: string[];
  try {
    dropped = drop(copy.work, copy.seededMountPoints);
  } catch (error) {
    throw new RunnerStop(
      `the sandbox's mount points in ${copy.work} could not be removed: ${message(error)}`,
    );
  }
  if (dropped.length > 0) {
    harness.log(
      `${planned.task} ${planned.condition}: before the diff, removed the empty files that the sandbox left as mount points: ${dropped.join(', ')}`,
    );
  }
}

/** The row of an attempt whose agent ran: its checks, its change and its grade. */
async function ended(
  study: Study,
  harness: Harness,
  planned: PlannedRun,
  copy: Prepared,
  result: AgentRunResult,
  base: Omit<RunRecord, 'agent' | 'infrastructureFailure' | 'grade'>,
  origin: string,
): Promise<Outcome> {
  const isolation = checkIsolation(result.transcript, planned.condition, AGENT_TOOLS);
  const files = runFiles(copy.folder);
  const lines = readFileSync(result.files.events, 'utf8').split('\n');
  const flags = isolationFlags(lines, {
    folders: [
      copy.work,
      toolResultsFolder(files.configDir),
      files.npmCache,
      files.npmUserConfig,
      reportsFolder(copy.folder),
    ],
    origin,
  });
  // A session that leaked the credential or loaded something else is repeated, so its change is
  // not read. A change that git cannot read, as when the agent made a `.git` of its own, is the
  // agent's doing: it counts as not fixed.
  let change: Uint8Array = new Uint8Array();
  let unreadable: string | null = null;
  if (!result.credentialLeaked && isolation.problems.length === 0) {
    dropMountPoints(study, harness, planned, copy);
    try {
      change = await harness.change(copy.snapshot, copy.work);
    } catch (error) {
      if (!(error instanceof UnreadableChange)) {
        throw new RunnerStop(
          `the agent's change in ${copy.folder} could not be read: ${message(error)}`,
        );
      }
      unreadable = error.message;
    }
  }
  const secret = credentialValue(study.credential);
  // Claude Code saves a tool result too large to return inline in the run's configuration folder,
  // which the agent reads: a credential there leaked too.
  const leaked = holds(change, secret) || holdsInFolder(toolResultsFolder(files.configDir), secret);
  const agent = agentRow(result, flags, (value) => {
    harness.log(
      `${planned.task} ${planned.condition}: ${value} in the events is out of shape; the row holds it as missing`,
    );
  });
  const failure = failureOf({ result, isolation, pinned: study.versions.claudeCode, leaked });
  for (const problem of isolation.problems)
    harness.log(`${planned.task} ${planned.condition}: ${problem}`);
  if (failure !== null) {
    return {
      row: checked({ ...base, agent, infrastructureFailure: failure, grade: null }),
      overrun: false,
    };
  }
  if (unreadable !== null) {
    // ADR 0002 asks for the change to be published: its app goes where the diff would, and is
    // searched for the credential as the diff is.
    const saved = study.layout.app(base);
    try {
      rmSync(saved, { recursive: true, force: true });
      mkdirSync(dirname(saved), { recursive: true });
      saveApp(copy.work, saved);
    } catch (error) {
      throw new RunnerStop(`the app of ${copy.folder} could not be saved: ${message(error)}`);
    }
    if (holdsInFolder(saved, secret)) {
      rmSync(saved, { recursive: true, force: true });
      return {
        row: checked({
          ...base,
          agent,
          infrastructureFailure: beforeAgent('credential'),
          grade: null,
        }),
        overrun: false,
      };
    }
    harness.log(
      `${planned.task} ${planned.condition}: the agent's change could not be read, so it counts as not fixed, and its app is saved for review by hand in ${saved}: ${unreadable}`,
    );
    return {
      row: checked({ ...base, agent, infrastructureFailure: null, grade: UNREADABLE }),
      overrun: false,
    };
  }
  // The change is saved before grading, with the row that waits for its grade, so that a crash while
  // grading leaves what grading again needs, and the paid session is not lost.
  // Not checked: a row with no failure and no grade is not one that the results file takes.
  const pending: RunRecord = { ...base, agent, infrastructureFailure: null, grade: null };
  const diffFile = study.layout.diff(pending);
  mkdirSync(dirname(diffFile), { recursive: true });
  writeFileSync(diffFile, change);
  writeFileSync(join(copy.folder, PENDING_ROW), `${JSON.stringify(pending)}\n`);
  return grade(study, harness, pending);
}

/**
 * Grades `row`'s attempt from its saved diff: the first grading, a grading again after the grader
 * failed, or the second grading of a pilot run. The row comes back with the grade, or with the
 * grader's failure.
 */
export async function grade(study: Study, harness: Harness, row: RunRecord): Promise<Outcome> {
  const defect = defectOf(study, row.task);
  const diffFile = study.layout.diff(row);
  // A change that could not be read has no diff, and grades the same again.
  if (row.grade?.unreadable === true) {
    return { row: checked({ ...row, lockSha256: study.lockSha256 }), overrun: false };
  }
  if (!existsSync(diffFile)) throw new RunnerStop(`the saved diff of ${row.task} is missing`);
  const agent = row.agent;
  if (agent === null)
    throw new RunnerStop(`${row.task}: a row with no session has nothing to grade`);
  const grading = await harness.grade(defect, diffFile);
  const regraded = { ...row, lockSha256: study.lockSha256 };
  if (!grading.ok) {
    harness.log(`${row.task} ${row.condition}: ${grading.failure.detail}: ${grading.message}`);
    return {
      row: checked({ ...regraded, infrastructureFailure: grading.failure, grade: null }),
      overrun: false,
    };
  }
  if (grading.refused !== null)
    harness.log(`${row.task} ${row.condition}: ${grading.refused.reason}`);
  return {
    row: checked({ ...regraded, infrastructureFailure: null, grade: gradeRow(grading, agent) }),
    overrun: grading.log.hiddenSuite !== null,
  };
}

/** Removes the pending row of an attempt once its row is written. */
export function settled(folder: string): void {
  rmSync(join(folder, PENDING_ROW), { force: true });
}
