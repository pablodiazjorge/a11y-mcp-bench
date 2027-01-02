import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runFiles, toolResultsFolder } from '../../src/agent/files.ts';
import { AGENT_TOOLS, APP_COMMANDS, runSettings } from '../../src/agent/settings.ts';

const runDir = resolve('/runs/r1');
const workDir = join(runDir, 'work');
const files = runFiles(runDir);
const reports = resolve('/runs/r1/c-reports');

describe('the tools and commands of the agent', () => {
  it('are the set of ADR 0014, the same in every condition', () => {
    expect(AGENT_TOOLS).toEqual(['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash', 'ToolSearch']);
    expect(APP_COMMANDS).toContain('npm run build *');
    expect(APP_COMMANDS).toContain('npx ng test *');
    expect(APP_COMMANDS.some((command) => /install|start|curl|git/.test(command))).toBe(false);
  });
});

describe('runSettings', () => {
  it('denies whatever no rule allows, and allows the app commands and edits of the work folder', () => {
    const settings = runSettings({ workDir, files, readable: [reports], sandbox: null });
    expect(settings).toEqual({
      permissions: {
        allow: [...APP_COMMANDS.map((command) => `Bash(${command})`), 'Edit(./**)', 'Write(./**)'],
        deny: ['Edit(./node_modules/**)', 'Write(./node_modules/**)'],
        additionalDirectories: [join(files.configDir, 'projects'), reports],
        // With no sandbox, as on Windows, the block is what closes the agent's commands.
        blockReadsOutsideWorkingDirectories: true,
      },
      autoMemoryEnabled: false,
      switchModelsOnFlag: true,
      autoContinueAtUsageLimit: false,
    });
    // With the sandbox, no block: it denied reads inside the work folder, and print mode and the
    // sandbox deny the others (ADR 0018, section 1).
    const sandboxed = runSettings({ workDir, files, sandbox: { denyRead: ['/mnt'] } });
    expect(Object.keys(sandboxed.permissions)).not.toContain('blockReadsOutsideWorkingDirectories');
    expect(toolResultsFolder(files.configDir)).toBe(join(files.configDir, 'projects'));
  });

  it("closes the network and the disk to the agent's commands with the sandbox", () => {
    const settings = runSettings({
      workDir,
      files,
      sandbox: { denyRead: ['~/', '/mnt'] },
      commands: ['npm test *'],
    });
    expect(settings.permissions.allow).toEqual(['Bash(npm test *)', 'Edit(./**)', 'Write(./**)']);
    expect(settings.sandbox).toEqual({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      network: { allowedDomains: [], strictAllowlist: true },
      filesystem: {
        denyRead: ['~/', '/mnt'],
        allowRead: [
          workDir,
          join(files.configDir, 'projects'),
          join(runDir, 'npm-cache'),
          join(runDir, 'npmrc'),
        ],
        allowWrite: [join(runDir, 'npm-cache')],
      },
    });
  });

  it('allows each server of the condition whole, and refuses a name that is not one', () => {
    const settings = runSettings({ workDir, files, sandbox: null, servers: ['wcag-evidence-mcp'] });
    expect(settings.permissions.allow.filter((rule) => rule.startsWith('mcp__'))).toEqual([
      'mcp__wcag-evidence-mcp',
    ]);
    expect(runSettings({ workDir, files, sandbox: null }).permissions.allow.join()).not.toContain(
      'mcp__',
    );
    expect(() => runSettings({ workDir, files, sandbox: null, servers: ['a b'] })).toThrow(
      /Not a server's name/,
    );
    expect(() => runSettings({ workDir, files, sandbox: null, servers: ['x)'] })).toThrow(
      /Not a server's name/,
    );
  });

  it('refuses a folder that is not absolute', () => {
    expect(() => runSettings({ workDir: 'work', files, sandbox: null })).toThrow(/absolute/);
    expect(() => runSettings({ workDir, files: runFiles('run'), sandbox: null })).toThrow(
      /A folder of the run/,
    );
    expect(() => runSettings({ workDir, files, readable: ['reports'], sandbox: null })).toThrow(
      /A readable folder/,
    );
    expect(() => runSettings({ workDir, files, sandbox: { denyRead: ['mnt'] } })).toThrow(
      /under ~\//,
    );
  });
});
