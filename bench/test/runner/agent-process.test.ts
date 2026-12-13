// Tests of the check that a process left by a crashed runner is still the agent of its attempt,
// with the reads of `/proc` and of the Windows command line given as doubles.

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runFiles } from '../../src/agent/files.ts';
import { isAgentOf, type ProcessReader } from '../../src/runner/agent-process.ts';

const FOLDER = join('outputs', 'pilot-1', 'runs', '0003-1');
const EXECUTABLE = '/clone/node_modules/@anthropic-ai/claude-code/bin/claude';
const files = runFiles(FOLDER);

/** A reader of Linux whose process 42 has `environ` and `cmdline` as given. */
function linux(environ: string[] | null, cmdline: string[] | null): ProcessReader {
  const read = (entries: string[] | null) =>
    entries === null ? null : Buffer.from(`${entries.join('\0')}\0`);
  return {
    platform: 'linux',
    readFile: (path) =>
      path === '/proc/42/environ'
        ? read(environ)
        : path === '/proc/42/cmdline'
          ? read(cmdline)
          : null,
    commandLine: () => {
      throw new Error('Linux reads /proc');
    },
  };
}

function windows(line: string | null): ProcessReader {
  return {
    platform: 'win32',
    readFile: () => {
      throw new Error('Windows reads the command line');
    },
    commandLine: (pid) => (pid === 42 ? line : null),
  };
}

describe('isAgentOf', () => {
  it("on Linux, knows the agent by its attempt's configuration folder or by Claude Code's command", () => {
    const own = `CLAUDE_CONFIG_DIR=${files.configDir}`;
    expect(isAgentOf(42, FOLDER, EXECUTABLE, linux(['PATH=/usr/bin', own], null))).toBe(true);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, linux(null, [EXECUTABLE, '--print']))).toBe(true);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, linux(null, ['/usr/bin/node', EXECUTABLE]))).toBe(
      true,
    );
  });

  it('on Linux, refuses another process, the agent of another attempt and a process that is gone', () => {
    const other = `CLAUDE_CONFIG_DIR=${runFiles(join('outputs', 'pilot-1', 'runs', '0004-1')).configDir}`;
    const reader = linux([other], ['/usr/bin/bash', '-c', EXECUTABLE]);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, reader)).toBe(false);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, linux(null, null))).toBe(false);
    expect(
      isAgentOf(7, FOLDER, EXECUTABLE, linux([`CLAUDE_CONFIG_DIR=${files.configDir}`], null)),
    ).toBe(false);
    expect(isAgentOf(0, FOLDER, EXECUTABLE, linux(null, [EXECUTABLE]))).toBe(false);
  });

  it("on Windows, knows the agent by Claude Code and the attempt's settings in its command line", () => {
    const line = `"C:\\clone\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude" --settings ${files.settings.replaceAll('/', '\\')}`;
    expect(isAgentOf(42, FOLDER, EXECUTABLE, windows(line))).toBe(true);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, windows(line.toUpperCase()))).toBe(true);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, windows(`notepad.exe ${files.settings}`))).toBe(false);
    expect(isAgentOf(42, FOLDER, EXECUTABLE, windows(`${EXECUTABLE} --settings other.json`))).toBe(
      false,
    );
    expect(isAgentOf(42, FOLDER, EXECUTABLE, windows(null))).toBe(false);
  });
});
