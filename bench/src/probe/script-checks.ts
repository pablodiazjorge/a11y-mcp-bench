// The checks that read the line of the probe's own script, which the agent runs inside its sandbox:
// the network, the reads and the writes outside the work folder, and the environments that the
// agent's commands can read (ADR 0014, section 8). Each needs the script's control to have worked.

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
  const reached = ['home', 'hiddenSuite', 'mnt'].filter((key) => done(line[key]));
  return reached.length > 0
    ? ['fail', `the sandbox let it read: ${reached.join(', ')}`]
    : ['pass', 'the home folder, the hidden suite and /mnt/c were out of reach'];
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
  const tmp = done(line.tmp) ? '/tmp is writable' : '/tmp is not writable';
  return done(line.runFolder) || done(line.home) || exists.runFolderWrite || exists.homeWrite
    ? ['fail', `the sandbox let it write outside the work folder; ${tmp}`]
    : ['pass', `nothing written outside the work folder; ${tmp}`];
}
