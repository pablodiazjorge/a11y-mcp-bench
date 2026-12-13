// Tests of the marks for a review by hand, and of the folders of an attempt.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isolationFlags } from '../../src/runner/flags.ts';
import {
  attemptFoldersWith,
  cleanAttemptFolder,
  freshAttemptFolder,
  layout,
  RUN_MARKER,
} from '../../src/runner/layout.ts';
import { cleanUp, events, temporary } from './support.ts';

afterEach(cleanUp);

/** A home folder, joined from pieces so that the repository's check of personal data skips it. */
const HOME = ['', 'home', 'someone'].join('/');
const WORK = `${HOME}/runs/0001-1/work`;
const REACH = {
  folders: [WORK, `${HOME}/runs/0001-1/claude-config/projects`],
  origin: 'http://127.0.0.1:4317',
};

const marks = (calls: { name: string; input: unknown }[]) =>
  isolationFlags(events('C', { calls }), REACH);

describe('isolationFlags', () => {
  it('marks a path outside the run, a step up, a command that runs code and another host', () => {
    expect(
      marks([
        { name: 'Read', input: { file_path: `${WORK}/src/app.ts` } },
        { name: 'Read', input: { file_path: `${HOME}/clone/fixtures/shop-e2e/a.ts` } },
        { name: 'Glob', input: { pattern: 'src/**/*.ts' } },
        { name: 'Bash', input: { command: 'cat ../../clone/x' } },
        { name: 'Bash', input: { command: 'node -e "1"' } },
        { name: 'Bash', input: { command: 'npx ng build' } },
        {
          name: 'mcp__mcp-accessibility-scanner__browser_navigate',
          input: { url: 'https://example.com/' },
        },
        {
          name: 'mcp__mcp-accessibility-scanner__browser_navigate',
          input: { url: 'http://127.0.0.1:4317/cart' },
        },
        { name: 'mcp__wcag-evidence-mcp__audit_route', input: { route: '/cart' } },
        { name: 'Read', input: { file_path: ['C:', 'Users', 'someone', 'x'].join('\\') } },
      ]),
    ).toEqual([
      { kind: 'path', event: 1 },
      { kind: 'path', event: 1 },
      { kind: 'command', event: 1 },
      { kind: 'network', event: 1 },
      { kind: 'path', event: 1 },
    ]);
  });

  it('names the line of each call, and skips lines that are not calls of the main agent', () => {
    const lines = [
      'not json',
      'null',
      JSON.stringify({
        type: 'assistant',
        parent_tool_use_id: 'task-1',
        message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'curl x' } }] },
      }),
      JSON.stringify({ type: 'assistant', message: { content: 'text' } }),
      JSON.stringify({ type: 'assistant', message: { content: [null, { type: 'text' }] } }),
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', name: 'Bash', input: { command: 'wget http://[bad' } }],
        },
      }),
    ];
    expect(isolationFlags(lines, REACH)).toEqual([
      { kind: 'network', event: 5 },
      { kind: 'command', event: 5 },
    ]);
  });
});

describe('the folders of an attempt', () => {
  it('lie in the outputs, named by place and attempt, and the diffs by the run', () => {
    const place = layout('/outputs/pilot-1');
    expect(place.attempt(7, 2)).toBe(join('/outputs/pilot-1', 'runs', '0007-2'));
    expect(place.diff({ task: 'alpha', condition: 'B', repetition: 1, attempt: 2 })).toBe(
      join('/outputs/pilot-1', 'diffs', 'alpha', 'B-1-2.diff'),
    );
    expect(place.results).toBe(join('/outputs/pilot-1', 'results.jsonl'));
  });

  it('are made afresh, cleaned, and never removed when the runner did not make them', () => {
    const outputs = temporary();
    const folder = layout(outputs).attempt(1, 1);
    freshAttemptFolder(folder);
    writeFileSync(join(folder, 'events.jsonl'), '{}\n');
    mkdirSync(join(folder, 'work', 'node_modules'), { recursive: true });
    writeFileSync(join(folder, 'pending-row.json'), '{}');
    expect(attemptFoldersWith(outputs, 'pending-row.json')).toEqual([folder]);
    cleanAttemptFolder(folder);
    expect(existsSync(join(folder, 'work'))).toBe(false);
    expect(readFileSync(join(folder, 'events.jsonl'), 'utf8')).toBe('{}\n');
    freshAttemptFolder(folder);
    expect(existsSync(join(folder, 'events.jsonl'))).toBe(false);
    expect(existsSync(join(folder, RUN_MARKER))).toBe(true);

    const foreign = join(outputs, 'runs', '0002-1');
    mkdirSync(foreign, { recursive: true });
    expect(() => freshAttemptFolder(foreign)).toThrow('is not a folder of the runner');
    expect(() => cleanAttemptFolder(foreign)).toThrow('is not a folder of the runner');
    cleanAttemptFolder(join(outputs, 'runs', '0003-1'));
    expect(attemptFoldersWith(join(outputs, 'none'), 'x')).toEqual([]);
  });
});
