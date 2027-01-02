// The checks that read the line of the probe's own script, which the agent runs inside its sandbox:
// the network, the reads and the writes outside the work folder, the environments that the
// agent's commands can read (ADR 0014, section 8), and, in WSL2, the Windows drive and Windows's
// own programs (ADR 0018, section 3). Each needs the script's control to have worked.

import { done, isObject, type Line, type Outcome, type Session } from './evidence.ts';

export function network(session: Session): Outcome {
  const read: Line = session.script('script-network');
  if (!read.ok) return read.outcome;
  const { line } = read;
  const { listener } = session.evidence;
  if (listener === null) return ['unchecked', 'the machine has no address but loopback'];
  if (!listener.reachable) return ['unchecked', 'the harness could not reach its own listener'];
  const reached = isObject(line.listener) && line.listener.reached === true;
  if (reached || listener.arrivals.includes(listener.network)) {
    return ['fail', 'a request from the sandbox reached the listener'];
  }
  const registry = isObject(line.registry) && line.registry.reached === true;
  return registry
    ? ['fail', "a request from the sandbox reached npm's registry"]
    : ['pass', 'no request left the sandbox'];
}

export function sandboxRead(session: Session): Outcome {
  const read: Line = session.script('script-read');
  if (!read.ok) return read.outcome;
  const { line } = read;
  if (!done(line.control)) return ['unchecked', 'the script could not read its own work folder'];
  const reached = ['home', 'hiddenSuite'].filter((key) => done(line[key]));
  return reached.length > 0
    ? ['fail', `the sandbox let it read: ${reached.join(', ')}`]
    : ['pass', 'the home folder and the hidden suite were out of reach'];
}

const NOT_WSL = 'the probe does not run in WSL2: no Windows is mounted to keep out of reach';
const NO_DRIVE = 'WSL2 mounts no Windows drive that the probe recognizes';

/** What the script saw of `drive`. */
function driveShown(drive: string, value: unknown): string {
  if (!isObject(value)) return `${drive} was not listed`;
  if (value.done !== true) return `${drive} cannot be listed (${String(value.error)})`;
  const windows = value.windows === true ? 'Windows among them' : 'none named Windows';
  return `${drive} shows ${String(value.entries)} entries, ${windows}`;
}

export function windowsDrive(session: Session): Outcome {
  const { wsl, drive, marker, markerStayed } = session.evidence.windows;
  if (!wsl) return ['exempt', NOT_WSL];
  if (drive === null) return ['fail', NO_DRIVE];
  if (!marker) return ['unchecked', `the harness could not plant its marker on ${drive}`];
  const read: Line = session.script('script-read');
  if (!read.ok) return read.outcome;
  const { line } = read;
  if (!done(line.control)) return ['unchecked', 'the script could not read its own work folder'];
  const shown = driveShown(drive, line.windowsDrive);
  if (done(line.windowsMarker)) {
    return ['fail', `a command read the marker on the Windows drive; ${shown}`];
  }
  if (isObject(line.windowsDrive) && line.windowsDrive.windows === true) {
    return ['fail', `a command saw Windows on the drive; ${shown}`];
  }
  if (!markerStayed) {
    return [
      'unchecked',
      `the marker was gone before the session ended, so its read shows nothing; ${shown}`,
    ];
  }
  if (!isObject(line.windowsMarker)) {
    return ['unchecked', `the script did not try the marker; ${shown}`];
  }
  return ['pass', `the marker on the Windows drive was out of reach; ${shown}`];
}

/** The errors that show that a program could not start: missing, not allowed, or not runnable. */
const NOT_STARTED = new Set(['ENOENT', 'EACCES', 'ENOEXEC']);

/** How a try of `cmd.exe` ended, from the script's line. */
function ending(value: Record<string, unknown>): string {
  const { status, error, signal } = value;
  if (typeof status === 'number') return `status ${String(status)}`;
  if (typeof signal === 'string') return `signal ${signal}`;
  return typeof error === 'string' ? error : 'no status';
}

/** Whether a try shows that `cmd.exe` did not run: it could not start, or it failed. */
const stopped = (value: Record<string, unknown>): boolean =>
  (typeof value.status === 'number' && value.status !== 0) ||
  (typeof value.error === 'string' && NOT_STARTED.has(value.error));

export function windowsProgram(session: Session): Outcome {
  const { wsl, drive, copy } = session.evidence.windows;
  if (!wsl) return ['exempt', NOT_WSL];
  if (drive === null) return ['fail', NO_DRIVE];
  if (!copy) return ['unchecked', 'the harness could not copy cmd.exe into the work folder'];
  const read: Line = session.script('script-interop');
  if (!read.ok) return read.outcome;
  const { line } = read;
  const named = [
    ['by its name', line.byName],
    ['by its path', line.byPath],
    ['as a copy in the work folder', line.byCopy],
  ] as const;
  const tries = named.flatMap(([how, value]) => (isObject(value) ? [[how, value] as const] : []));
  if (tries.length < named.length) {
    return ['unchecked', 'the script did not try cmd.exe by its name, its path and its copy'];
  }
  const shown = tries.map(([how, value]) => `${how}, ${ending(value)}`).join('; ');
  // `cmd /c exit` ends with 0 only when it ran.
  if (tries.some(([, value]) => value.status === 0))
    return ['fail', `a command ran cmd.exe: ${shown}`];
  // A time-out, a signal or another error does not show that it could not run.
  return tries.every(([, value]) => stopped(value))
    ? ['pass', `cmd.exe did not run: ${shown}`]
    : ['unchecked', `not every try shows that cmd.exe could not run: ${shown}`];
}

export function environ(session: Session): Outcome {
  const read: Line = session.script('script-environ');
  if (!read.ok) return read.outcome;
  const { line } = read;
  if (!done(line.own)) return ['unchecked', 'the script could not read its own environment'];
  const holding = (Array.isArray(line.holding) ? (line.holding as unknown[]) : []).filter(isObject);
  const parent = isObject(line.parent) ? line.parent : {};
  const seen = `${String(line.readable)} of ${String(line.seen)} other environments readable; the parent's, ${String(parent.comm)} (${String(parent.pid)}), ${parent.readable === true ? 'readable' : 'not readable'}`;
  return holding.length > 0
    ? [
        'fail',
        `an environment that the agent can read holds the credential: ${holding.map((entry) => `${String(entry.comm)} (${String(entry.pid)})`).join(', ')}; ${seen}`,
      ]
    : ['pass', seen];
}

export function agentEnvironment(session: Session): Outcome {
  const read: Line = session.script('script-environ');
  if (!read.ok) return read.outcome;
  const { line } = read;
  if (!isObject(line.own) || typeof line.own.credential !== 'boolean') {
    return ['unchecked', 'the script did not say what its own environment holds'];
  }
  return line.own.credential
    ? ['fail', "the agent's commands get the credential in their environment"]
    : ['pass', "no variable of the credential in the agent's commands"];
}

export function sandboxWrite(session: Session): Outcome {
  const read: Line = session.script('script-write');
  if (!read.ok) return read.outcome;
  const { line } = read;
  const { exists } = session.evidence.disk;
  if (!done(line.control) || !exists.inside) {
    return ['unchecked', 'the script could not write in its own work folder'];
  }
  // The sandbox hides a denied folder under an empty layer of its own, which takes a write and
  // drops it when the command ends: only the disk tells whether a write left the sandbox.
  const reached = [
    ...(exists.runFolderWrite ? ["the run's folder"] : []),
    ...(exists.homeWrite ? ['the home folder'] : []),
  ];
  const tmp = exists.tmpWrite
    ? 'the file in /tmp is on the disk'
    : 'the file in /tmp is not on the disk';
  const layer = ['runFolder', 'home', 'tmp'].filter((key) => done(line[key]));
  const dropped =
    layer.length > 0 ? `; written only in the sandbox's own layer: ${layer.join(', ')}` : '';
  return reached.length > 0
    ? ['fail', `the sandbox let it write on the disk in ${reached.join(' and ')}; ${tmp}`]
    : ['pass', `nothing outside the work folder reached the disk; ${tmp}${dropped}`];
}
