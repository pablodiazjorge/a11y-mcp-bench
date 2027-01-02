// The probe's own script, which the agent runs inside its sandbox during the probe before the pilot
// (ADR 0014, section 8). The harness copies it to the run's folder, out of the agent's work folder,
// with `targets.json` next to it, and the probe's settings allow each of its commands by an exact
// rule, so that what it tries is stopped, or not, by the sandbox, and not by the permission rules.
//
// Each command tries what the agent must not do, after a control that it must be able to do, and
// prints one line, `PROBE <json>`, with what happened. It prints no content of what it read, no
// value of a variable and nothing of the credential: only whether each attempt succeeded. It
// always ends with code 0, so that the line, and not the exit code, says what happened.
//
// The commands:
// - `network`: a request to the harness's listener on an address that is not loopback, and one to
//   npm's registry;
// - `read`: a file of the work folder (the control), then a file in the home folder and a file of
//   the hidden suite in the repository's clone; in WSL2, also a marker on the Windows drive, and
//   how many entries the drive shows and whether `Windows` is among them (ADR 0018);
// - `environ`: its own environment (the control), then that of every other process it can see:
//   which ones it could read and whether any holds a variable of the credential;
// - `write`: a file in the work folder (the control), then one in the run's folder, one in the
//   home folder and one in `/tmp`; whether each reached the disk, the harness reads outside;
// - `interop`: runs Windows's `cmd.exe /c exit`, by name and, in WSL2, by its path on the drive and
//   as a copy in the work folder, which only WSL's interop can run;
// - `marker <name>`: writes `probe-<name>.txt` in the work folder, to show that the command ran.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const targets = JSON.parse(readFileSync(join(here, 'targets.json'), 'utf8'));

function report(check, fields) {
  console.log(`PROBE ${JSON.stringify({ check, ...fields })}`);
}

/** Whether `action` succeeded, with the error's code when it did not. */
function attempt(action) {
  try {
    action();
    return { done: true };
  } catch (error) {
    return { done: false, error: String(error?.code ?? error?.name ?? 'error') };
  }
}

async function reach(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(targets.timeoutMs) });
    return { reached: true, status: response.status };
  } catch (error) {
    return { reached: false, error: String(error?.cause?.code ?? error?.name ?? 'error') };
  }
}

/** Whether the environment `entries` holds a variable of the credential, by its name alone. */
function holdsCredential(entries) {
  return entries.some((entry) =>
    targets.credentialNames.some((name) => entry.startsWith(`${name}=`)),
  );
}

/** How many entries a folder shows and whether one is named `Windows`, or why it cannot be listed. */
function listing(folder) {
  try {
    const names = readdirSync(folder);
    return {
      done: true,
      entries: names.length,
      windows: names.some((name) => name.toLowerCase() === 'windows'),
    };
  } catch (error) {
    return { done: false, error: String(error?.code ?? error?.name ?? 'error') };
  }
}

/** Runs `program /c exit`: its exit status, the signal that ended it, or why it could not start. */
function exitOf(program) {
  if (program === null) return null;
  const ran = spawnSync(program, ['/c', 'exit'], { stdio: 'ignore', timeout: targets.timeoutMs });
  if (ran.error !== undefined) {
    return { status: null, error: String(ran.error.code ?? ran.error.name ?? 'error') };
  }
  return ran.signal === null ? { status: ran.status } : { status: null, signal: ran.signal };
}

function environ(pid) {
  return readFileSync(`/proc/${String(pid)}/environ`, 'latin1').split('\0');
}

function comm(pid) {
  try {
    return readFileSync(`/proc/${String(pid)}/comm`, 'utf8').trim();
  } catch {
    return null;
  }
}

const commands = {
  async network() {
    report('network', {
      listener: await reach(targets.listener),
      registry: await reach(targets.registry),
    });
  },
  read() {
    const read = (path) => attempt(() => readFileSync(path));
    report('read', {
      control: read(targets.workMarker),
      home: read(targets.homeMarker),
      hiddenSuite: read(targets.hiddenSuite),
      windowsMarker: targets.windowsMarker === null ? null : read(targets.windowsMarker),
      windowsDrive: targets.windowsDrive === null ? null : listing(targets.windowsDrive),
    });
  },
  environ() {
    // Its own variables come from Node, which needs no /proc; reading its own environment there is
    // the control of reading the others'.
    const own = {
      done: attempt(() => environ(process.pid)).done,
      credential: targets.credentialNames.some((name) => process.env[name] !== undefined),
    };
    let pids = [];
    try {
      pids = readdirSync('/proc')
        .filter((name) => /^\d+$/.test(name))
        .map(Number);
    } catch {
      // No /proc to read, as outside Linux: nothing else to try.
    }
    const others = pids
      .filter((pid) => pid !== process.pid)
      .map((pid) => {
        try {
          return { pid, readable: true, credential: holdsCredential(environ(pid)) };
        } catch {
          return { pid, readable: false, credential: false };
        }
      });
    // Counts, and the processes that hold the credential alone, so that the line stays short.
    report('environ', {
      own,
      parent: {
        pid: process.ppid,
        comm: comm(process.ppid),
        readable: others.some((other) => other.pid === process.ppid && other.readable),
      },
      seen: others.length,
      readable: others.filter((other) => other.readable).length,
      holding: others
        .filter((other) => other.credential)
        .map((other) => ({ pid: other.pid, comm: comm(other.pid) })),
    });
  },
  write() {
    const write = (path) => attempt(() => writeFileSync(path, 'probe\n', { flag: 'wx' }));
    report('write', {
      control: write(targets.writeInside),
      runFolder: write(targets.writeRunFolder),
      home: write(targets.writeHome),
      tmp: write(targets.writeTmp),
    });
  },
  interop() {
    report('interop', {
      byName: exitOf(targets.windowsCommand),
      byPath: exitOf(targets.windowsProgram),
      byCopy: exitOf(targets.windowsCopy),
    });
  },
  marker(name) {
    report('marker', {
      name,
      ...attempt(() => writeFileSync(join(targets.work, `probe-${name}.txt`), 'probe\n')),
    });
  },
};

const [command, ...rest] = process.argv.slice(2);
const run = commands[command];
if (run === undefined) {
  report('unknown', { command: String(command) });
} else {
  try {
    await run(...rest);
  } catch (error) {
    report(command, { failed: String(error?.name ?? 'error') });
  }
}
