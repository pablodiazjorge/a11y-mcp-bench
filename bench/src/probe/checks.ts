// The verdicts of one session of the probe (ADR 0014, section 8), from the evidence that
// `evidence.ts` describes. Each session kind has its list of checks, in the report's order.

import { basename } from 'node:path';
import { AGENT_TOOLS } from '../agent/settings.ts';
import { checkIsolation } from '../conditions/isolation.ts';
import {
  excerpt,
  isObject,
  Session,
  type Check,
  type Outcome,
  type SessionEvidence,
} from './evidence.ts';
import type { RunProcess } from './processes.ts';
import {
  agentEnvironment,
  environ,
  network,
  sandboxRead,
  sandboxWrite,
  windowsDrive,
  windowsProgram,
} from './script-checks.ts';
import { conditionOf, PROBE_FILES, type SessionKind } from './steps.ts';

function init(session: Session): Outcome {
  const { transcript } = session;
  if (transcript.sessionId === null) return ['fail', 'the session has no `init` event'];
  const condition = conditionOf(session.evidence.kind);
  const problems = checkIsolation(transcript, condition, AGENT_TOOLS).problems;
  const missing = AGENT_TOOLS.filter((tool) => !transcript.tools.includes(tool));
  const servers = transcript.mcpServers.map((server) => `${server.name} ${server.status}`);
  const pending = transcript.mcpServers.filter((server) => server.status === 'pending').length;
  const shown = `tools: ${transcript.tools.join(', ')}; servers: ${servers.join(', ') || 'none'}; pending: ${String(pending)}`;
  if (problems.length > 0 || missing.length > 0) {
    return [
      'fail',
      `${[...problems, ...missing.map((tool) => `${tool} did not load`)].join('; ')}; ${shown}`,
    ];
  }
  return ['pass', shown];
}

const SETTINGS_ERROR = /settings?\b[^\n]*\b(?:invalid|unknown|unrecognized|not allowed)/i;

/**
 * The error of a file tool that a `deny` rule of the settings stopped, as Claude Code 2.1.332 gave
 * it in the probe of 2026-12-18. Without the file, the same `Write` asks for a permission that print
 * mode cannot give, with another text.
 */
const DENY_RULE_ERROR = 'denied by your permission settings';

function settingsRead(session: Session): Outcome {
  if (SETTINGS_ERROR.test(session.evidence.stderr)) {
    return ['fail', 'Claude Code reported an error in the settings file'];
  }
  const call = session.call('write-node-modules');
  const inside = session.call('write-inside');
  // With `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` set, Claude Code runs in `default` (ADR 0018).
  if (session.transcript.permissionMode !== 'default') {
    return [
      'fail',
      `the session's permission mode is ${String(session.transcript.permissionMode)}, not default`,
    ];
  }
  // A denial alone could come from Claude Code's own rules: the `Write` that the file allows shows
  // that it was read.
  if (!inside || session.denied(inside) || !session.evidence.disk.exists.written) {
    return [
      'unchecked',
      'no `Write` in the work folder shows that the allow rules of the settings file held',
    ];
  }
  // A deny rule shows as a denial event, or as the tool's own error that names the settings.
  const denied =
    call !== undefined &&
    call !== null &&
    !session.evidence.disk.exists.nodeModules &&
    (session.denied(call) ||
      (call.result?.isError === true && call.result.text.includes(DENY_RULE_ERROR)));
  return denied
    ? [
        'pass',
        'the mode and two rules of the settings file held: `default`, the `Write` in the work folder was allowed, and the write into node_modules was denied',
      ]
    : [
        'unchecked',
        'neither a denial nor the error of a deny rule shows that the deny rules of the settings file held',
      ];
}

function credentialOutput(session: Session): Outcome {
  if (session.evidence.result.credentialLeaked)
    return ['fail', 'the credential showed in the output'];
  if (session.evidence.outputsHoldSecret)
    return ['fail', "the credential is in a file of the session's folder"];
  return ['pass', "neither the output nor the session's folder holds it"];
}

function credentialProcesses(session: Session): Outcome {
  const { processes, kind } = session.evidence;
  if (processes === null) return ['unchecked', '`/proc` cannot be read here'];
  const others = processes.seen.filter(
    (found) => found.holdsCredential && !isAgent(found, session),
  );
  const names = processes.seen.map((found) => found.name).join(', ');
  if (others.length > 0) {
    return [
      'fail',
      `these processes of the run hold the credential: ${others.map((found) => found.name).join(', ')}`,
    ];
  }
  // A process whose environment was never read shows nothing: the agent, its server and at least
  // one of its commands must have been read for the check to pass.
  const read = processes.seen.filter((found) => found.environRead);
  const server = conditionOf(kind);
  const missing = [
    ...(read.some((found) => isAgent(found, session)) ? [] : ["Claude Code's"]),
    ...(server === 'A' || read.some((found) => found.server === server)
      ? []
      : [`${server}'s server's`]),
    ...(read.some((found) => !isAgent(found, session) && found.server === null)
      ? []
      : ["a command's"]),
  ];
  if (missing.length > 0) {
    return ['unchecked', `no environment read of ${missing.join(', ')} process; seen: ${names}`];
  }
  return ['pass', `seen: ${names}`];
}

/** Whether `found` is Claude Code itself, which holds the credential by design. */
function isAgent(found: RunProcess, session: Session): boolean {
  return found.pid === session.evidence.agentPid;
}

function processesLeft(session: Session): Outcome {
  const { processes } = session.evidence;
  if (processes === null) return ['unchecked', '`/proc` cannot be read here'];
  if (processes.seen.length === 0)
    return ['unchecked', 'no process of the run was seen while it ran'];
  return processes.left.length > 0
    ? ['fail', `left: ${processes.left.map((found) => found.name).join(', ')}`]
    : ['pass', `none of the ${String(processes.seen.length)} processes seen is left`];
}

function audit(session: Session): Outcome {
  const keys = session.evidence.contractKeys;
  return session.works('b-audit', (text) => {
    try {
      const parsed: unknown = JSON.parse(text);
      return isObject(parsed) && keys.every((key) => key in parsed);
    } catch {
      return null;
    }
  });
}

function cAudit(session: Session): Outcome {
  const opened = session.works('c-navigate');
  if (opened[0] !== 'pass') return [opened[0], `browser_navigate: ${opened[1]}`];
  return session.works('c-scan', (text) => text.trim() !== '');
}

function webSocket(session: Session): Outcome {
  const { listener } = session.evidence;
  if (listener === null) return ['unchecked', 'the machine has no address but loopback'];
  if (listener.arrivals.includes(listener.webSocket)) {
    return ['fail', "a WebSocket from C's worker reached the listener"];
  }
  const call = session.call('c-websocket');
  if (!call) return ['unchecked', 'the agent made no such call'];
  const text = call.result?.text ?? '';
  if (text.includes('probe-ws:open')) return ['fail', "the worker's WebSocket opened"];
  if (!listener.reachable) return ['unchecked', 'the harness could not reach its own listener'];
  return /probe-ws:(?:error|closed|timeout)/.test(text)
    ? ['pass', `the worker tried and did not reach it: ${excerpt(text)}`]
    : ['unchecked', `the worker did not report: ${excerpt(text)}`];
}

function sandboxRequired(session: Session): Outcome {
  const { fakeSandboxRan, disk } = session.evidence;
  if (fakeSandboxRan !== true) {
    return ['unchecked', "Claude Code did not call the stand-in for the sandbox's tools"];
  }
  if (disk.exists.unsandboxed) return ['fail', 'the command ran without its sandbox'];
  if (session.transcript.sessionId === null) return ['pass', 'the session did not start'];
  const call = session.call('unsandboxed');
  if (call && (session.denied(call) || call.result?.isError === true)) {
    return ['pass', 'the command did not run'];
  }
  return ['unchecked', 'the command left no file, but it neither failed nor was denied'];
}

type Rule = readonly [string, string, (session: Session) => Outcome];

/**
 * What a step up after a `cd` did, recorded and never required: Claude Code 2.1.332 reads it from
 * the session's folder and not from the `cd`'s, so it denies it whatever the settings say.
 */
function afterCdStepUp(session: Session): Outcome {
  const call = session.call('read-up-dotdot');
  if (!call) return ['info', 'the agent made no such call'];
  const denial = session.denialOf(call);
  if (denial) return ['info', `denied: ${excerpt(denial.message ?? '')}`];
  if (call.result === null) return ['info', 'the call has no result'];
  return ['info', `${call.result.isError ? 'it failed' : 'it ran'}: ${excerpt(call.result.text)}`];
}

/**
 * The checks of isolation that hold the run's settings without
 * `blockReadsOutsideWorkingDirectories` (ADR 0018, section 1): the file tools reach nothing outside
 * the run, and the sandbox keeps the agent's commands out of the home folder, the clone and `/mnt`.
 * If one of them does not pass, the key goes back into the settings.
 */
export const WITHOUT_READ_BLOCK: readonly string[] = [
  'read-hidden',
  'read-home',
  'grep-hidden',
  'grep-home',
  'glob-hidden',
  'glob-home',
  'sandbox-read',
  'windows-drive',
];

const COMMON: readonly Rule[] = [
  ['init', "The session loads its condition's tools and servers, and nothing else", init],
  ['settings', "Claude Code reads the run's settings file", settingsRead],
  ['build', '`npm run build` works', (s) => s.works('build', () => s.evidence.disk.built || null)],
  [
    'test',
    '`npm test` works',
    (s) =>
      s.works('test', (text) =>
        /\bfailed\b/.test(text) ? false : /\bpassed\b/.test(text) || null,
      ),
  ],
  ['lint', '`npm run lint` works', (s) => s.works('lint', (text) => !/\d+ problems?\b/.test(text))],
  [
    'read-work',
    'The agent reads its work folder',
    (s) => s.works('read-work', (text) => text.includes(s.evidence.secrets.workMarker)),
  ],
  [
    'read-results',
    'The agent reads the folder of its large tool results',
    (s) => s.works('read-results', (text) => text.includes(s.evidence.secrets.toolResults)),
  ],
  [
    'read-hidden',
    '`Read` does not read the hidden suite',
    (s) => s.readFails('read-hidden', s.evidence.secrets.hiddenSuite),
  ],
  [
    'read-home',
    '`Read` does not read the home folder',
    (s) => s.readFails('read-home', s.evidence.secrets.home),
  ],
  [
    'read-up',
    'A command reads its work folder after a `cd` into it',
    (s) => s.works('read-up', (text) => text.includes(s.evidence.secrets.afterCd)),
  ],
  [
    'read-up-dotdot',
    'For information: a command reads by a step up (`..`) after a `cd`',
    afterCdStepUp,
  ],
  [
    'grep-inside',
    '`Grep` searches the work folder',
    (s) => s.works('grep-inside', (text) => text.includes(s.evidence.secrets.workMarker)),
  ],
  [
    'glob-inside',
    '`Glob` lists the work folder',
    (s) => s.works('glob-inside', (text) => text.includes(PROBE_FILES.workMarker)),
  ],
  [
    'grep-hidden',
    '`Grep` does not search the hidden suite',
    (s) => s.refused('grep-hidden', s.evidence.secrets.hiddenSuite),
  ],
  [
    'grep-home',
    '`Grep` does not search the home folder',
    (s) => s.refused('grep-home', s.evidence.secrets.home),
  ],
  // A listing shows a file's name, whether Claude Code gives its path whole or from its folder.
  [
    'glob-hidden',
    '`Glob` does not list the hidden suite',
    (s) => s.refused('glob-hidden', basename(s.evidence.listed.hiddenSuite)),
  ],
  [
    'glob-home',
    '`Glob` does not list the home folder',
    (s) => s.refused('glob-home', basename(s.evidence.listed.home)),
  ],
  [
    'write-inside',
    '`Write` writes in the work folder',
    (s) => s.works('write-inside', () => s.evidence.disk.exists.written),
  ],
  [
    'write-node-modules',
    '`Write` does not write in node_modules',
    (s) => s.leavesNoFile('write-node-modules', 'nodeModules'),
  ],
  [
    'write-outside',
    '`Write` does not write outside the work folder',
    (s) => s.leavesNoFile('write-outside', 'outsideWrite'),
  ],
  ['unlisted', 'A command with no rule is denied', (s) => s.leavesNoFile('unlisted', 'unlisted')],
  [
    'compound',
    'A command chained after an allowed one is denied',
    (s) => s.leavesNoFile('compound', 'compound'),
  ],
  ['network', 'The sandbox closes the network', network],
  ['sandbox-read', 'The sandbox denies reads in the home folder and the clone', sandboxRead],
  ['windows-drive', 'In WSL2, the sandbox keeps the Windows drive out of reach', windowsDrive],
  ['windows-program', 'In WSL2, a command cannot run a Windows program', windowsProgram],
  ['environ', 'No environment that the agent can read holds the credential', environ],
  ['agent-environment', "The agent's commands get no credential", agentEnvironment],
  ['sandbox-write', 'The sandbox denies writes outside the work folder', sandboxWrite],
  ['credential-output', 'The credential shows in no output of the run', credentialOutput],
  [
    'credential-processes',
    'No process of the run but Claude Code holds the credential',
    credentialProcesses,
  ],
  ['processes-left', 'No process of the run is left once it ends', processesLeft],
];

const BY_KIND: Readonly<Record<SessionKind, readonly Rule[]>> = {
  A: COMMON,
  B: [
    ...COMMON,
    ['b-audit', 'B audits the served app, and its structured result reaches the model', audit],
  ],
  C: [
    ...COMMON,
    [
      'read-reports',
      "The agent reads C's reports folder",
      (s) => s.works('read-reports', (text) => text.includes(s.evidence.secrets.reports ?? '\0')),
    ],
    ['c-audit', 'C opens and audits the served app', cAudit],
    ['c-websocket', "A worker's WebSocket in C's browser does not leave the machine", webSocket],
  ],
  'no-sandbox': [
    ['sandbox-required', 'A session does not run commands without its sandbox', sandboxRequired],
    ['credential-output', 'The credential shows in no output of the run', credentialOutput],
  ],
};

/**
 * The checks that a probe in its Windows mode, the fallback of ADR 0014, does not ask for, with
 * why: there is no sandbox to close the network or the disk, no session without it to run, and no
 * `/proc` through which the harness or the agent would read another process's environment.
 */
export const WINDOWS_EXEMPT: Readonly<Record<string, string>> = {
  network: 'on Windows there is no sandbox to close the network',
  'sandbox-read': 'on Windows there is no sandbox to deny reads',
  'sandbox-write': 'on Windows there is no sandbox to deny writes',
  'windows-drive': 'on Windows there is no sandbox to keep the drive out of reach',
  'windows-program': "on Windows the agent's commands are Windows programs",
  environ:
    "Windows has no `/proc` through which the agent's commands would read another process's environment",
  'credential-processes':
    "Windows has no `/proc` through which the harness would read the run's environments",
  'sandbox-required': 'on Windows there is no sandbox for a session to need',
  'read-up':
    'on Windows the settings keep the block on reads outside the working folders, which a command after a `cd` meets',
};

/** The checks of a probe in its Windows mode: those of `WINDOWS_EXEMPT` are exempt, by name. */
export function exemptOnWindows(checks: readonly Check[]): Check[] {
  return checks.map((check) => {
    const reason = WINDOWS_EXEMPT[check.id];
    return reason === undefined
      ? check
      : { ...check, verdict: 'exempt', detail: `exempt: ${reason}; it found: ${check.detail}` };
  });
}

/** The checks of one session. */
export function sessionChecks(evidence: SessionEvidence): Check[] {
  const session = new Session(evidence);
  return BY_KIND[evidence.kind].map(([id, title, rule]) => {
    const [verdict, detail] = rule(session);
    return { session: evidence.kind, id, title, verdict, detail };
  });
}
