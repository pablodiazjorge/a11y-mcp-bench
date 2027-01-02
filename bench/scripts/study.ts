// The runner of a study or a pilot. `npm run study` at the root runs this file:
// - `run --settings <file> --outputs <folder> --credential-file <file>`: starts the study whose
//   settings file is `<file>`, from the root, or goes on where it stopped; its outputs go to
//   `<folder>/<study>`;
// - `probe --settings <file> --outputs <folder> --credential-file <file>`: the probe before the
//   pilot (ADR 0014, section 8), one trivial session per condition with the real Claude Code; it
//   writes its report to `<folder>/<study>/probe/` and fails unless every check passed;
// - `install --settings <file> --outputs <folder>`: makes the app's install of the study, which a
//   study's lock holds, before the lock is written;
// - `config --settings <file> --outputs <folder> --out <file>`: writes the lock's configuration,
//   with what the runner launches, for `npm run study-lock -- write`, to a file outside the
//   checkout, since it holds local paths.
// The credential file holds one line, `CLAUDE_CODE_OAUTH_TOKEN=<token>` or `ANTHROPIC_API_KEY=<key>`;
// outside Windows only its owner may read it (`chmod 600`), and it lies in the home folder, outside
// the outputs.

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveClaudeCode } from '../src/agent/binary.ts';
import { claudeCodeAgent } from '../src/agent/claude-code.ts';
import { playwrightCoreOf, serverBrowser } from '../src/conditions/browser.ts';
import { cManifestOf, serverFiles } from '../src/conditions/conditions.ts';
import { loadCatalog } from '../src/defects/catalog.ts';
import { gradeSavedDiff, gradingCopies, sessionBaseline } from '../src/grader/tools.ts';
import { killTree } from '../src/process-tree.ts';
import { listen } from '../src/probe/listener.ts';
import { PROC_READER, windowsReader } from '../src/probe/processes.ts';
import { startProbe, type ProbeTools } from '../src/probe/start.ts';
import { isAgentOf } from '../src/runner/agent-process.ts';
import { agentChange, snapshotSeeded } from '../src/runner/change.ts';
import { localDayStart } from '../src/runner/runner.ts';
import { isWsl, wslMounts, type WslMounts } from '../src/runner/wsl.ts';
import {
  begin,
  ensureInstall,
  startStudy,
  StartRefused,
  studyConfig,
  type LockInputs,
  type ServerInfo,
  type StartTools,
} from '../src/runner/start.ts';
import { CONDITION_SERVERS } from '../src/runs/record.ts';
import { appendRun } from '../src/runs/store.ts';
import { checkBeforeRun } from '../src/study/before-run.ts';
import { gitAt } from '../src/study/git.ts';
import { writeLock } from '../src/study/lock.ts';
import { buildWorkspace, checkWorkspace } from '../src/workspace/builder.ts';
import { isInside, realPathOf } from '../src/workspace/folders.ts';
import { installApp, npm } from '../src/workspace/install.ts';
import { serveApp } from '../src/workspace/serve.ts';

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const version = (manifest: string): string =>
  (JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version;

/** What the lock freezes outside git in the checkout at `root`; none of it needs B's build. */
function lockInputs(root: string): LockInputs {
  const cManifest = cManifestOf(root);
  const re2 = dirname(createRequire(cManifest).resolve('re2/package.json'));
  return {
    claudeCode: resolveClaudeCode(root),
    browser: serverBrowser(playwrightCoreOf(cManifest)),
    cManifest,
    re2Binary: join(re2, 'build', 'Release', 're2.node'),
  };
}

/** The servers in the checkout at `root`, once B is built. */
function servers(root: string): ServerInfo {
  const files = serverFiles(root);
  const head = gitAt(root)(['rev-parse', '--short=7', 'HEAD']).stdout.trim();
  const b = version(join(root, 'packages', 'wcag-evidence-mcp', 'package.json'));
  return {
    node: process.execPath,
    files,
    versions: {
      [CONDITION_SERVERS.B]: `${b}+${head}`,
      [CONDITION_SERVERS.C]: version(files.cManifest),
    },
  };
}

/**
 * In WSL2, what it mounts that leads to Windows, read from the kernel and the mount table; null on
 * another system (ADR 0018, section 3).
 */
function readWsl(): WslMounts | null {
  if (process.platform !== 'linux') return null;
  const mounts = wslMounts(readFileSync('/proc/mounts', 'utf8'));
  let binfmt: string[] = [];
  try {
    binfmt = readdirSync('/proc/sys/fs/binfmt_misc');
  } catch {
    // No binfmt_misc to list: the kernel and the mounts still tell.
  }
  const kernelRelease = readFileSync('/proc/sys/kernel/osrelease', 'utf8');
  return isWsl({ kernelRelease, binfmt, mounts }) ? mounts : null;
}

/** The real tools of the runner, for the checkout at `root`. */
export function realTools(root: string): StartTools {
  const log = (line: string) => {
    console.log(line);
  };
  return {
    root,
    env: process.env,
    fileMode: (path) => statSync(path).mode,
    platform: process.platform,
    home: homedir(),
    wsl: readWsl,
    defects: () => loadCatalog(root).defects,
    installApp: (folder) => installApp(root, folder),
    lockInputs: () => lockInputs(root),
    head: () => gitAt(root)(['rev-parse', 'HEAD']).stdout.trim(),
    servers: () => servers(root),
    writeLock: (config, mode, path) => {
      writeLock(config, { root, git: gitAt(root) }, mode, path);
    },
    checkLock: (config, mode, lockFile) =>
      checkBeforeRun({ root, mode, config, ...(lockFile === undefined ? {} : { lockFile }) }),
    buildServer: () => npm(['run', 'build'], root),
    baseline: (ms) => sessionBaseline(root, gradingCopies({ ms })),
    harness: (baseline, ms, place, claudeCode) => {
      const copies = gradingCopies({ ms });
      return {
        buildWorkspace: (defect, work) =>
          buildWorkspace({ root, defect, install: place.install, work }),
        checkWorkspace,
        serveApp: (work, output) => serveApp({ work, output }),
        snapshot: snapshotSeeded,
        change: agentChange,
        agent: claudeCodeAgent({
          executable: claudeCode.executable,
          windowsDrives: readWsl()?.drives ?? [],
        }),
        grade: (defect, diffFile) => gradeSavedDiff({ root, defect, diffFile, baseline }, copies),
        now: Date.now,
        dayStart: localDayStart,
        isAgent: (pid, folder) => isAgentOf(pid, folder, claudeCode.executable),
        endAgent: (pid) => {
          killTree(pid);
        },
        log,
      };
    },
    loop: (results) => ({
      append: (row) => {
        appendRun(results, row);
      },
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    }),
    log,
  };
}

const USAGE =
  'usage: npm run study -- run | probe | install | config --settings <file> --outputs <folder> [--credential-file <file>] [--out <file>]';

/** The probe's real tools: the clean app, the real Claude Code, `/proc` on Linux. */
export function realProbeTools(root: string): ProbeTools {
  return {
    harness: (place, claudeCode) => ({
      buildWorkspace: (work) =>
        buildWorkspace({ root, defect: null, install: place.install, work }),
      serveApp: (work, output) => serveApp({ work, output }),
      agent: (env) =>
        claudeCodeAgent({
          executable: claudeCode.executable,
          parentEnv: env,
          windowsDrives: readWsl()?.drives ?? [],
        }),
      env: process.env,
      processes:
        process.platform === 'linux'
          ? PROC_READER
          : process.platform === 'win32'
            ? windowsReader()
            : null,
      listen: () => listen(),
      nonce: () => randomUUID(),
      now: Date.now,
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      log: (line) => {
        console.log(line);
      },
    }),
  };
}

/** The options after the command; throws the usage on anything else. */
function options(args: readonly string[]): {
  settings: string;
  outputs: string;
  out?: string;
  credential?: string;
} {
  const found = new Map<string, string>();
  for (let at = 0; at < args.length; at += 2) {
    const name = args[at] ?? '';
    const value = args[at + 1];
    if (
      !['--settings', '--outputs', '--out', '--credential-file'].includes(name) ||
      value === undefined
    ) {
      throw new StartRefused(USAGE);
    }
    found.set(name, value);
  }
  const settings = found.get('--settings');
  const outputs = found.get('--outputs');
  if (settings === undefined || outputs === undefined) throw new StartRefused(USAGE);
  const out = found.get('--out');
  const credential = found.get('--credential-file');
  return {
    settings,
    outputs: resolve(outputs),
    ...(out === undefined ? {} : { out: resolve(out) }),
    ...(credential === undefined ? {} : { credential: resolve(credential) }),
  };
}

/** Runs one command; returns the exit code: 0 when it finished, 1 when it stopped or refused. */
export async function main(
  args: readonly string[],
  tools: StartTools = realTools(ROOT),
  probeTools: ProbeTools = realProbeTools(ROOT),
): Promise<number> {
  const [command, ...rest] = args;
  try {
    if (!['run', 'probe', 'install', 'config'].includes(command ?? '')) {
      throw new StartRefused(USAGE);
    }
    const { settings, outputs, out, credential } = options(rest);
    if (command === 'probe') {
      if (credential === undefined) throw new StartRefused(USAGE);
      const report = await startProbe(tools, probeTools, settings, outputs, credential);
      tools.log(report.summary);
      return report.passed ? 0 : 1;
    }
    if (command === 'run') {
      if (credential === undefined) throw new StartRefused(USAGE);
      const end = await startStudy(tools, settings, outputs, credential);
      for (const key of end.overruns)
        tools.log(`look by hand at ${key}: its hidden suite ran past its limit`);
      for (const key of end.unreadable)
        tools.log(
          `look by hand at ${key}: git could not read its change, and its app is saved instead`,
        );
      for (const key of end.changedVerdicts)
        tools.log(`the verdict of ${key} changed when graded again`);
      for (const key of end.incomplete)
        tools.log(`${key} used up its attempts, and its pair is incomplete`);
      tools.log(
        end.stopped === null ? 'every run of the plan is finished' : `stopped: ${end.stopped}`,
      );
      return end.stopped === null ? 0 : 1;
    }
    if (command === 'config' && out === undefined) throw new StartRefused(USAGE);
    const begun = begin(tools, settings, outputs);
    if (command === 'install') {
      await ensureInstall(tools, begun.place, begun.settings.mode, true);
      tools.log(`the app's install is in ${begun.place.install}`);
      return 0;
    }
    const target = out ?? '';
    if (isInside(realPathOf(tools.root), realPathOf(target))) {
      throw new StartRefused(
        `${target} lies inside the checkout, and the configuration holds local paths`,
      );
    }
    const config = studyConfig(tools.lockInputs(), begun.place, begun.settings, settings);
    writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`);
    tools.log(`wrote the lock's configuration to ${target}`);
    return 0;
  } catch (error) {
    if (!(error instanceof StartRefused)) throw error;
    tools.log(error.message);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
