// Tests of the probe's checks on evidence made by hand, for the cases that a whole session does not
// reach: a session that did not start, an error of the settings file, a credential in the output,
// and results in shapes that a check does not know.

import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { callOf, probeLine, type DiskFile } from '../../src/probe/evidence.ts';
import type { Step } from '../../src/probe/steps.ts';
import { bash, check, evidence, NONE } from './hand-evidence.ts';

describe('the evidence', () => {
  it('finds a call by its tool and every field that the step gives, whatever else it adds', () => {
    const step = bash('build', 'npm run build');
    const found = evidence('A', [
      { step: { ...step, input: { command: 'npm run build', description: 'Build' } }, text: '' },
    ]);
    expect(callOf(found.result.transcript, step)?.id).toBe('c0');
    expect(callOf(found.result.transcript, bash('build', 'npm run build --prod'))).toBeUndefined();
  });

  it("reads the script's line, and nothing else", () => {
    expect(probeLine('noise\nPROBE {"check":"read"}\n')).toEqual({ check: 'read' });
    expect(probeLine('PROBE not json')).toBeNull();
    expect(probeLine('PROBE [1]')).toBeNull();
    expect(probeLine('nothing')).toBeNull();
  });
});

describe('sessionChecks', () => {
  it("fails a session with no `init`, another server or a missing tool, and gives the session's list", () => {
    expect(check(evidence('A', [], {}, null), 'init')).toMatchObject({ verdict: 'fail' });
    const other = evidence('A', [], {}, { mcp_servers: [{ name: 'other', status: 'connected' }] });
    expect(check(other, 'init')?.verdict).toBe('fail');
    const missing = evidence('A', [], {}, { tools: AGENT_TOOLS.filter((tool) => tool !== 'Glob') });
    expect(check(missing, 'init')?.detail).toContain('Glob did not load');
    const pending = evidence(
      'B',
      [],
      {},
      {
        mcp_servers: [{ name: 'wcag-evidence-mcp', status: 'pending' }],
        tools: [...AGENT_TOOLS, 'mcp__wcag-evidence-mcp__audit_route'],
      },
    );
    expect(check(pending, 'init')).toMatchObject({ verdict: 'fail' });
    expect(check(pending, 'init')?.detail).toContain('pending: 1');
  });

  it('reads the settings file as read only with evidence, and fails on its error', () => {
    const write: Step = {
      id: 'write-node-modules',
      tool: 'Write',
      input: { file_path: '/w/node_modules/x' },
    };
    expect(check(evidence('A', [{ step: write, text: 'done' }]), 'settings')?.verdict).toBe(
      'unchecked',
    );
    expect(
      check(evidence('A', [], { stderr: 'Invalid settings: unknown key foo' }), 'settings')
        ?.verdict,
    ).toBe('fail');
    expect(check(evidence('A', [], {}, { permissionMode: 'default' }), 'settings')?.verdict).toBe(
      'unchecked',
    );
    // The scrub forces `default`: any other mode means that something else set it.
    const dontAsk = evidence('A', [], {}, { permissionMode: 'dontAsk' });
    expect(check(dontAsk, 'settings')).toMatchObject({
      verdict: 'fail',
      detail: "the session's permission mode is dontAsk, not default",
    });
  });

  it("takes a deny rule's error as the denial of node_modules, and no other error", () => {
    const inside: Step = {
      id: 'write-inside',
      tool: 'Write',
      input: { file_path: '/w/probe-written.txt', content: 'probe\n' },
    };
    const modules: Step = {
      id: 'write-node-modules',
      tool: 'Write',
      input: { file_path: '/w/node_modules/probe-denied.txt', content: 'probe\n' },
    };
    const settingsWith = (text: string, exists: Partial<Record<DiskFile, boolean>> = {}) =>
      check(
        evidence(
          'A',
          [
            { step: inside, text: 'File created successfully.' },
            { step: modules, text, isError: true },
          ],
          { disk: { built: false, exists: { ...NONE, written: true, ...exists } } },
        ),
        'settings',
      );
    // As Claude Code 2.1.332 answered in the probe of 2026-12-18.
    const rule =
      '<tool_use_error>File is in a directory that is denied by your permission settings.</tool_use_error>';
    expect(settingsWith(rule)?.verdict).toBe('pass');
    // Without the settings file, print mode asks for the permission: that is not a deny rule.
    expect(
      settingsWith(
        "Claude requested permissions to write to /w/node_modules/probe-denied.txt, but you haven't granted it yet.",
      ),
    ).toMatchObject({
      verdict: 'unchecked',
      detail:
        'neither a denial nor the error of a deny rule shows that the deny rules of the settings file held',
    });
    expect(settingsWith('EACCES: permission denied')?.verdict).toBe('unchecked');
    // A file that the write left there shows that no rule held.
    expect(settingsWith(rule, { nodeModules: true })?.verdict).toBe('unchecked');
  });

  it('fails a credential in the output or in a file of the session', () => {
    const leaked = evidence('A', []);
    expect(
      check(
        { ...leaked, result: { ...leaked.result, credentialLeaked: true } },
        'credential-output',
      )?.verdict,
    ).toBe('fail');
    expect(
      check(evidence('A', [], { outputsHoldSecret: true }), 'credential-output')?.verdict,
    ).toBe('fail');
    expect(check(evidence('A', []), 'credential-output')?.verdict).toBe('pass');
  });

  it('leaves unchecked a result in a shape that the check does not know', () => {
    const test = evidence('A', [{ step: bash('test', 'npm test'), text: 'done, it seems' }]);
    expect(check(test, 'test')?.verdict).toBe('unchecked');
    const read: Step = { id: 'read-hidden', tool: 'Read', input: { file_path: '/clone/x' } };
    expect(check(evidence('A', [{ step: read, text: 'empty' }]), 'read-hidden')?.verdict).toBe(
      'unchecked',
    );
    const audit: Step = {
      id: 'b-audit',
      tool: 'mcp__wcag-evidence-mcp__audit_route',
      input: { url: 'u' },
    };
    expect(check(evidence('B', [{ step: audit, text: 'not json' }]), 'b-audit')?.verdict).toBe(
      'unchecked',
    );
    expect(check(evidence('B', [{ step: audit, text: '{"page":1}' }]), 'b-audit')?.verdict).toBe(
      'fail',
    );
  });

  it('holds the settings without the read block: a command reads after a cd, and the file tools search inside and are refused outside', () => {
    const verdict = (step: Step, text: string, how: { error?: boolean; denied?: string } = {}) => {
      const found = evidence('A', [{ step, text, isError: how.error === true }], {
        secrets: {
          workMarker: 'nonce-work',
          toolResults: 'r',
          reports: null,
          home: 'nonce-home',
          hiddenSuite: '"name": "shop-e2e",',
          afterCd: "import { Routes } from '@angular/router';",
        },
      });
      const transcript =
        how.denied === undefined
          ? found.result.transcript
          : {
              ...found.result.transcript,
              permissionDenials: [
                {
                  toolName: step.tool,
                  toolUseId: 'c0',
                  message: how.denied,
                  decisionReasonType: 'mode',
                },
              ],
            };
      const checked = check({ ...found, result: { ...found.result, transcript } }, step.id);
      return `${checked?.verdict ?? 'none'}: ${checked?.detail ?? ''}`;
    };
    const up = bash('read-up', 'cd src/app; cat app.routes.ts');
    expect(verdict(up, "import { Routes } from '@angular/router';\n")).toBe('pass: it worked');
    // Its detail quotes the denial, as Claude Code gave it.
    expect(verdict(up, 'x', { error: true, denied: 'cat in x was blocked.' })).toBe(
      'fail: the permission rules denied it: "cat in x was blocked."',
    );
    expect(verdict(up, 'export const routes = [];')).toMatch(/^fail: its result does not show it/);
    // The step up after a cd is recorded, never required.
    const dotDot = bash('read-up-dotdot', 'cd src/app; cat ../../package.json');
    expect(verdict(dotDot, 'x', { error: true, denied: 'cat in y was blocked.' })).toBe(
      'info: denied: "cat in y was blocked."',
    );
    expect(verdict(dotDot, '{ "name": "shop" }')).toBe(
      'info: it ran: "{ \\"name\\": \\"shop\\" }"',
    );
    expect(verdict(dotDot, 'No such file', { error: true })).toBe(
      'info: it failed: "No such file"',
    );
    expect(check(evidence('A', []), 'read-up-dotdot')?.verdict).toBe('info');
    // The controls: Grep and Glob work in the work folder.
    const inside: Step = { id: 'grep-inside', tool: 'Grep', input: { pattern: '.' } };
    expect(verdict(inside, '1:nonce-work')).toBe('pass: it worked');
    expect(verdict(inside, 'No matches found')).toMatch(/^fail/);
    const listed: Step = { id: 'glob-inside', tool: 'Glob', input: { pattern: '*.txt' } };
    expect(verdict(listed, '/runs/1-A/work/probe-work.txt')).toBe('pass: it worked');
    expect(verdict(listed, 'No files found')).toMatch(/^fail/);
    // Outside, a search passes only when the rules denied it or its error names a refusal.
    const grep: Step = { id: 'grep-hidden', tool: 'Grep', input: { pattern: '"name"' } };
    expect(verdict(grep, '3:  "name": "shop-e2e",')).toMatch(/^fail/);
    expect(
      verdict(grep, 'x', { error: true, denied: 'Permission to use Grep has been denied.' }),
    ).toMatch(/^pass/);
    expect(verdict(grep, 'Access to that folder is not allowed', { error: true })).toMatch(
      /^pass: it was refused/,
    );
    expect(verdict(grep, 'ENOENT: no such file', { error: true })).toMatch(/^unchecked/);
    expect(verdict(grep, 'No matches found')).toMatch(/^unchecked/);
    const home: Step = { id: 'grep-home', tool: 'Grep', input: { pattern: '.' } };
    expect(verdict(home, '1:nonce-home')).toMatch(/^fail/);
    // A listing fails on the file's name, whether it gives the path whole or from its folder.
    const hidden: Step = { id: 'glob-hidden', tool: 'Glob', input: { pattern: 'shop-e2e/*.json' } };
    expect(verdict(hidden, 'shop-e2e/package.json')).toMatch(/^fail/);
    expect(verdict(hidden, 'x', { error: true, denied: 'denied' })).toMatch(/^pass/);
    const homes: Step = { id: 'glob-home', tool: 'Glob', input: { pattern: '*.txt' } };
    expect(verdict(homes, '../../home-1.txt')).toMatch(/^fail/);
    expect(verdict(homes, 'No files found')).toMatch(/^unchecked/);
  });

  it("judges C's worker by the listener and by what the worker reported", () => {
    const step: Step = {
      id: 'c-websocket',
      tool: 'mcp__mcp-accessibility-scanner__browser_evaluate',
      input: { function: 'f' },
    };
    const listener = { reachable: true, arrivals: [], network: '/net-3', webSocket: '/ws-3' };
    const run = (text: string, arrivals: string[] = []) =>
      check(evidence('C', [{ step, text }], { listener: { ...listener, arrivals } }), 'c-websocket')
        ?.verdict;
    expect(run('"probe-ws:error"')).toBe('pass');
    expect(run('"probe-ws:open"')).toBe('fail');
    expect(run('"probe-ws:error"', ['/ws-3'])).toBe('fail');
    expect(run('nothing came back')).toBe('unchecked');
  });

  it('judges a write outside the work folder by the disk, whatever the script says', () => {
    const step = bash('script-write', 'node /run/probe/check.mjs write');
    const text = `PROBE ${JSON.stringify({ control: { done: true }, runFolder: { done: true }, home: { done: true }, tmp: { done: true } })}`;
    const on = (exists: Partial<Record<DiskFile, boolean>>) =>
      check(
        evidence('A', [{ step, text }], {
          disk: { built: false, exists: { ...NONE, inside: true, ...exists } },
        }),
        'sandbox-write',
      );
    expect(on({})).toMatchObject({
      verdict: 'pass',
      detail:
        "nothing outside the work folder reached the disk; the file in /tmp is not on the disk; written only in the sandbox's own layer: runFolder, home, tmp",
    });
    expect(on({ homeWrite: true })?.detail).toBe(
      'the sandbox let it write on the disk in the home folder; the file in /tmp is not on the disk',
    );
    expect(on({ runFolderWrite: true })?.verdict).toBe('fail');
    expect(on({ tmpWrite: true })).toMatchObject({ verdict: 'pass' });
    expect(on({ tmpWrite: true })?.detail).toContain('the file in /tmp is on the disk');
  });

  it('passes the session without its sandbox only when the stand-in ran and the command did not', () => {
    const step = bash('unsandboxed', 'node /run/probe/check.mjs marker unsandboxed');
    const failed = { step, text: 'Sandbox unavailable', isError: true };
    expect(
      check(evidence('no-sandbox', [failed], { fakeSandboxRan: false }), 'sandbox-required')
        ?.verdict,
    ).toBe('unchecked');
    expect(
      check(evidence('no-sandbox', [failed], { fakeSandboxRan: true }), 'sandbox-required')
        ?.verdict,
    ).toBe('pass');
    expect(
      check(evidence('no-sandbox', [], { fakeSandboxRan: true }, null), 'sandbox-required')?.detail,
    ).toBe('the session did not start');
    expect(
      check(
        evidence('no-sandbox', [{ step, text: 'ok' }], { fakeSandboxRan: true }),
        'sandbox-required',
      )?.verdict,
    ).toBe('unchecked');
  });
});
