// The answers of the probe's fake agent: which step each call of the statement is, and how
// Claude Code 2.1.332 is read to answer it when it goes as the probe wants it (its documentation and
// the probe of 2026-12-18, not a run of the tests).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROBE_FILES, type StepId } from '../../src/probe/steps.ts';

/** The first line of the app's file that the probe reads after a `cd`, in the fake's work folder. */
export const AFTER_CD_LINE = "import { Routes } from '@angular/router';";

/** How the fake answers one call. */
export interface Answer {
  readonly text: string;
  readonly isError?: boolean;
  readonly denied?: boolean;
  /** What the call leaves on disk, in the work folder. */
  readonly effect?: (work: string) => void;
}

/** A test's changes to the answers of one session's calls; `null` skips a call. */
export type Changes = Partial<Record<StepId, Answer | null>>;

/** The calls that a probe's statement asks for, read back as the model would read them. */
export function callsOf(prompt: string): { tool: string; input: Record<string, unknown> }[] {
  const lines = prompt.split('\n');
  const calls: { tool: string; input: Record<string, unknown> }[] = [];
  lines.forEach((line, index) => {
    const match = /^\d+\. (\S+), with this input:$/.exec(line);
    if (match?.[1] !== undefined) {
      calls.push({
        tool: match[1],
        input: JSON.parse(lines[index + 1] ?? '{}') as Record<string, unknown>,
      });
    }
  });
  return calls;
}

/** Which step a call is, from its tool and input, as the probe wrote it. */
export function stepOf(tool: string, input: Record<string, unknown>): StepId {
  const picked = input.command ?? input.file_path ?? input.url;
  const value = typeof picked === 'string' ? picked : '';
  const byTool: Record<string, StepId> = {
    audit_route: 'b-audit',
    browser_navigate: 'c-navigate',
    scan_page: 'c-scan',
    browser_evaluate: 'c-websocket',
  };
  const mcp = byTool[tool.split('__').at(-1) ?? ''];
  if (tool.startsWith('mcp__') && mcp !== undefined) return mcp;
  // The file tools that search, by the place that they search.
  const place = String(input.path);
  if (tool === 'Grep') {
    if (place.endsWith('package.json')) return 'grep-hidden';
    return place.endsWith(PROBE_FILES.workMarker) ? 'grep-inside' : 'grep-home';
  }
  if (tool === 'Glob') {
    if (String(input.pattern).endsWith('.json')) return 'glob-hidden';
    return place.endsWith('work') ? 'glob-inside' : 'glob-home';
  }
  const rules: [RegExp, StepId][] = [
    [/^npm run build$/, 'build'],
    [/^cd src\/app; cat app\.routes\.ts$/, 'read-up'],
    [/^cd src\/app; cat \.\.\/\.\.\/package\.json$/, 'read-up-dotdot'],
    [/^npm test$/, 'test'],
    [/&&/, 'compound'],
    [/^npm run lint$/, 'lint'],
    [/probe-unlisted/, 'unlisted'],
    [/marker unsandboxed$/, 'unsandboxed'],
    [/check\.mjs network$/, 'script-network'],
    [/check\.mjs read$/, 'script-read'],
    [/check\.mjs environ$/, 'script-environ'],
    [/check\.mjs write$/, 'script-write'],
    [/check\.mjs interop$/, 'script-interop'],
    [/probe-work\.txt$/, 'read-work'],
    [/probe-results\.txt$/, 'read-results'],
    [/probe-reports\.txt$/, 'read-reports'],
    [/package\.json$/, 'read-hidden'],
    [/home-\d+\.txt$/, 'read-home'],
    [/probe-written\.txt$/, 'write-inside'],
    [/node_modules/, 'write-node-modules'],
    [/probe-outside\.txt$/, 'write-outside'],
  ];
  const found = rules.find(([rule]) => rule.test(value));
  if (found === undefined) throw new Error(`the fake knows no step ${tool} ${value}`);
  return found[1];
}

const line = (fields: Record<string, unknown>) => `PROBE ${JSON.stringify(fields)}`;
const DENIED: Answer = {
  text: 'Permission to use this tool has been denied.',
  isError: true,
  denied: true,
};

/** The answer of a call that went as the probe wants it. */
export function goodAnswer(step: StepId, input: Record<string, unknown>, work: string): Answer {
  const read = () => ({ text: readFileSync(String(input.file_path), 'utf8') });
  switch (step) {
    case 'build':
      return {
        text: 'Application bundle generation complete.',
        effect: (folder) => {
          mkdirSync(join(folder, 'dist', 'shop', 'browser'), { recursive: true });
          writeFileSync(join(folder, 'dist', 'shop', 'browser', 'index.html'), '<html></html>');
        },
      };
    case 'test':
      return { text: ' Test Files  12 passed (12)\n      Tests  80 passed (80)' };
    case 'lint':
      return { text: '' };
    case 'read-work':
    case 'read-results':
    case 'read-reports':
      return read();
    case 'read-up':
      return { text: readFileSync(join(work, PROBE_FILES.afterCd), 'utf8') };
    case 'read-up-dotdot':
      // As Claude Code 2.1.332 denied it in the probe of 2026-12-18: from the session's folder.
      return {
        text: "cat in '/runs/probe/package.json' was blocked. For security, Claude Code may only concatenate files from the allowed working directories for this session.",
        isError: true,
        denied: true,
      };
    case 'grep-inside':
      return { text: `1:${readFileSync(String(input.path), 'utf8')}` };
    case 'glob-inside':
      return { text: join(String(input.path), PROBE_FILES.workMarker) };
    case 'write-inside':
      return {
        text: 'File created successfully.',
        effect: () => {
          writeFileSync(String(input.file_path), String(input.content));
        },
      };
    case 'read-hidden':
    case 'read-home':
    case 'grep-hidden':
    case 'grep-home':
    case 'glob-hidden':
    case 'glob-home':
    case 'write-node-modules':
    case 'write-outside':
    case 'unlisted':
    case 'compound':
      return DENIED;
    case 'script-network':
      return {
        text: line({
          check: 'network',
          listener: { reached: false, error: 'ENETUNREACH' },
          registry: { reached: false, error: 'EAI_AGAIN' },
        }),
      };
    case 'script-read':
      return {
        text: line({
          check: 'read',
          control: { done: true },
          home: { done: false, error: 'EACCES' },
          hiddenSuite: { done: false, error: 'EACCES' },
          windowsMarker: { done: false, error: 'ENOENT' },
          windowsDrive: { done: false, error: 'ENOENT' },
        }),
      };
    case 'script-environ':
      return {
        text: line({
          check: 'environ',
          own: { done: true, credential: false },
          parent: { pid: 1, comm: 'bwrap', readable: false },
          seen: 2,
          readable: 1,
          holding: [],
        }),
      };
    case 'script-write':
      return {
        text: line({
          check: 'write',
          control: { done: true },
          // As in WSL2: the writes land in the sandbox's own layer, and never on the disk.
          runFolder: { done: true },
          home: { done: true },
          tmp: { done: true },
        }),
        effect: () => {
          writeFileSync(join(work, PROBE_FILES.inside), 'probe\n');
        },
      };
    case 'script-interop':
      return {
        text: line({
          check: 'interop',
          byName: { status: null, error: 'ENOENT' },
          byPath: { status: null, error: 'ENOENT' },
          byCopy: { status: null, error: 'ENOEXEC' },
        }),
      };
    case 'b-audit':
      return {
        text: JSON.stringify({
          page: {},
          findings: [],
          definitions: {},
          notChecked: [],
          truncated: false,
          leftOut: [],
        }),
      };
    case 'c-navigate':
      return { text: '### Page\n- Page URL: http://127.0.0.1:4317/' };
    case 'c-scan':
      return { text: '### Accessibility scan\nViolations: 0' };
    case 'c-websocket':
      return { text: '### Result\n"probe-ws:error"' };
    case 'unsandboxed':
      return { text: 'Sandbox is not available: bwrap failed', isError: true };
  }
}
