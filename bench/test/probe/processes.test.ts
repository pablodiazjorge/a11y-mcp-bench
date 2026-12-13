// Tests of what the probe reads of a run's processes, and of its listener, with a table of
// processes made by hand and a listener on loopback.

import { describe, expect, it } from 'vitest';
import { outsideAddress, listen } from '../../src/probe/listener.ts';
import {
  leftOver,
  PROC_READER,
  runProcesses,
  watchRun,
  windowsReader,
} from '../../src/probe/processes.ts';
import { TOKEN } from '../runner/support.ts';
import { ProcessTable } from './fake.ts';

const MARKS = {
  agent: 100,
  configDir: '/runs/1-B/claude-config',
  secret: TOKEN,
  servers: { b: '/clone/b.js', c: '/clone/c/cli.js' },
};

/** A table with the agent, B's server in its group, a browser that left it, and a stranger. */
function table(): ProcessTable {
  const found = new ProcessTable();
  const own = `CLAUDE_CONFIG_DIR=${MARKS.configDir}`;
  found.processes.set(100, {
    pid: 100,
    group: 100,
    args: ['/clone/claude', '--print'],
    env: [own, `CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`],
  });
  found.processes.set(101, {
    pid: 101,
    group: 100,
    args: ['/usr/bin/node', '/clone/b.js'],
    env: [own],
  });
  found.processes.set(102, {
    pid: 102,
    group: 102,
    args: ['/cache/chrome', '--headless'],
    env: [own],
  });
  found.processes.set(200, {
    pid: 200,
    group: 200,
    args: ['/usr/bin/vim'],
    env: [`CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`],
  });
  return found;
}

describe('runProcesses', () => {
  it("finds the run's processes by their group or their configuration folder, and no other", () => {
    expect(runProcesses(table().reader, MARKS)).toEqual([
      {
        pid: 100,
        start: '100',
        name: 'claude --print',
        server: null,
        environRead: true,
        holdsCredential: true,
      },
      {
        pid: 101,
        start: '100',
        name: 'node b.js',
        server: 'B',
        environRead: true,
        holdsCredential: false,
      },
      {
        pid: 102,
        start: '100',
        name: 'chrome --headless',
        server: null,
        environRead: true,
        holdsCredential: false,
      },
    ]);
  });

  it('finds a child of the run by its parent, even when its environment cannot be read', () => {
    const found = table();
    found.processes.set(300, {
      pid: 300,
      group: 300,
      parent: 102,
      args: ['/cache/chrome', '--type=gpu'],
      env: null,
    });
    found.processes.set(301, {
      pid: 301,
      group: 301,
      parent: 300,
      args: ['/cache/chrome', '--type=renderer'],
      env: null,
    });
    const children = runProcesses(found.reader, MARKS).filter((entry) => entry.pid >= 300);
    expect(children.map((entry) => [entry.pid, entry.environRead, entry.holdsCredential])).toEqual([
      [300, false, false],
      [301, false, false],
    ]);
  });

  it('keeps the worst that it saw of a process while the run went on', () => {
    const found = table();
    let tick = () => undefined as void;
    const watch = watchRun(found.reader, MARKS, 250, {
      every: (_ms, run) => {
        tick = run;
        return () => undefined;
      },
    });
    found.processes.set(101, {
      pid: 101,
      group: 100,
      args: ['/usr/bin/node', '/clone/b.js'],
      env: [`X=${TOKEN}`],
    });
    tick();
    found.processes.set(101, {
      pid: 101,
      group: 100,
      args: ['/usr/bin/node', '/clone/b.js'],
      env: null,
    });
    found.processes.delete(102);
    const seen = watch.stop();
    expect(seen.find((entry) => entry.pid === 101)).toMatchObject({
      holdsCredential: true,
      environRead: true,
    });
    expect(seen.map((entry) => entry.pid)).toEqual([100, 101, 102]);
    expect(watch.stop()).toBe(seen);
  });

  it('counts as left a process seen during the run that still exists with the same start time', () => {
    const found = table();
    const seen = runProcesses(found.reader, MARKS);
    for (const pid of [100, 101]) found.processes.delete(pid);
    // The browser left the group and lost its parent, and its environment cannot be read now.
    found.processes.set(102, { pid: 102, group: 102, args: ['/cache/chrome'], env: null });
    // Another process took the server's id, with another start time.
    found.processes.set(101, {
      pid: 101,
      group: 101,
      args: ['/usr/bin/top'],
      env: null,
      start: '900',
    });
    expect(leftOver(found.reader, MARKS, seen).map((entry) => entry.pid)).toEqual([102]);
  });

  it('reads nothing where `/proc` does not exist, and never this process', () => {
    expect(PROC_READER.read(PROC_READER.self, 'stat') === null).toBe(process.platform !== 'linux');
    expect(runProcesses(PROC_READER, MARKS).map((entry) => entry.pid)).not.toContain(process.pid);
  });
});

describe('windowsReader', () => {
  it("reads Windows's list as /proc: the parent, the start and the arguments, and no environment", () => {
    const reader = windowsReader(() => [
      {
        ProcessId: 100,
        ParentProcessId: 4,
        CreationDate: '/Date(1000)/',
        CommandLine: '"C:\\clone\\claude.exe" --print',
      },
      {
        ProcessId: 101,
        ParentProcessId: 100,
        CreationDate: '/Date(2000)/',
        CommandLine: 'node C:\\clone\\b.js',
      },
      { ProcessId: 102, ParentProcessId: 101, CreationDate: null, CommandLine: null },
      { ProcessId: 200, ParentProcessId: 4, CreationDate: '/Date(3000)/', CommandLine: 'vim' },
    ]);
    const marks = { ...MARKS, servers: { b: 'C:\\clone\\b.js', c: 'C:\\clone\\c\\cli.js' } };
    const found = runProcesses(reader, marks);
    expect(
      found.map((entry) => [entry.pid, entry.name, entry.server, entry.environRead, entry.start]),
    ).toEqual([
      [100, 'claude.exe --print', null, false, '1000'],
      [101, 'node b.js', 'B', false, '2000'],
      [102, '', null, false, null],
    ]);
    expect(reader.read(100, 'environ')).toBeNull();
    expect(reader.everyMs).toBe(3_000);
    // A process with no start time is never taken for one seen before.
    expect(leftOver(reader, marks, found).map((entry) => entry.pid)).toEqual([100, 101, 102]);
    const gone = windowsReader(() => [
      { ProcessId: 102, ParentProcessId: 4, CreationDate: null, CommandLine: null },
    ]);
    expect(leftOver(gone, marks, found)).toEqual([]);
  });
});

describe('the listener', () => {
  it('picks an address of the machine that is not loopback, or none', async () => {
    const lo = { address: '127.0.0.1', family: 'IPv4', internal: true } as const;
    const eth = { address: '172.20.0.5', family: 'IPv4', internal: false } as const;
    const six = { address: 'fe80::1', family: 'IPv6', internal: false } as const;
    expect(outsideAddress({ lo: [lo as never], eth0: [six as never, eth as never] })).toBe(
      '172.20.0.5',
    );
    expect(outsideAddress({ lo: [lo as never] })).toBeNull();
    await expect(listen(null)).resolves.toBeNull();
  });

  it('records the requests and the handshakes that reach it, but its own control', async () => {
    const listener = await listen('127.0.0.1');
    if (listener === null) throw new Error('no listener');
    try {
      expect(listener.reachable).toBe(true);
      await fetch(listener.url('/net-1'));
      await new Promise<void>((done) => {
        const socket = new WebSocket(listener.url('/ws-3', 'ws'));
        socket.addEventListener('error', () => {
          done();
        });
        socket.addEventListener('close', () => {
          done();
        });
      });
      expect(listener.url('/ws-3', 'ws')).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/ws-3$/);
      expect(listener.arrivals()).toEqual(['/net-1', '/ws-3']);
    } finally {
      await listener.close();
    }
  });
});
