// Tests of how the harness finds the pinned Claude Code, on a small repository in a temporary
// folder, and on this repository's own install. None of them runs Claude Code.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  currentPlatform,
  isMusl,
  pinnedVersion,
  platformPackage,
  resolveClaudeCode,
  type Platform,
} from '../../src/agent/binary.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LINUX: Platform = { os: 'linux', arch: 'x64', musl: false };

describe('platformPackage', () => {
  it('names the platform package and its binary', () => {
    expect(platformPackage({ os: 'win32', arch: 'x64', musl: false })).toEqual({
      name: '@anthropic-ai/claude-code-win32-x64',
      binary: 'claude.exe',
    });
    expect(platformPackage({ os: 'linux', arch: 'arm64', musl: true })).toEqual({
      name: '@anthropic-ai/claude-code-linux-arm64-musl',
      binary: 'claude',
    });
    expect(platformPackage({ os: 'darwin', arch: 'arm64', musl: false }).binary).toBe('claude');
  });

  it('refuses a system that Claude Code has no package for', () => {
    expect(() => platformPackage({ os: 'freebsd', arch: 'x64', musl: false })).toThrow(
      /freebsd-x64/,
    );
    expect(() => platformPackage({ os: 'linux', arch: 'ia32', musl: false })).toThrow(/linux-ia32/);
  });
});

describe('isMusl', () => {
  it('reads the C library from the diagnostic report, on Linux only', () => {
    expect(isMusl('darwin', null)).toBe(false);
    expect(isMusl('linux', { header: { glibcVersionRuntime: '2.39' } })).toBe(false);
    expect(isMusl('linux', { header: {} })).toBe(true);
    expect(isMusl('linux', null)).toBe(true);
  });

  it("describes this process's system", () => {
    const platform = currentPlatform();
    expect(platform.os).toBe(process.platform);
    expect(platform.arch).toBe(process.arch);
    if (process.platform !== 'linux') expect(platform.musl).toBe(false);
  });
});

describe('pinnedVersion', () => {
  it('reads an exact version and refuses anything else', () => {
    const manifest = (version?: string) =>
      JSON.stringify({
        devDependencies: version === undefined ? {} : { '@anthropic-ai/claude-code': version },
      });
    expect(pinnedVersion(manifest('2.1.332'))).toBe('2.1.332');
    expect(() => pinnedVersion(manifest('^2.1.332'))).toThrow(/exact version, not \^2.1.332/);
    expect(() => pinnedVersion(manifest())).toThrow(/not undefined/);
    expect(() => pinnedVersion('{}')).toThrow(/exact version/);
  });
});

describe('resolveClaudeCode', () => {
  let root = '';

  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  /** A repository that pins 2.1.332, with the Linux package at `installed`, if any. */
  function repository(installed?: string, binary = true): string {
    root = mkdtempSync(join(tmpdir(), 'a11y-mcp-bench-binary-'));
    mkdirSync(join(root, 'bench'));
    writeFileSync(
      join(root, 'bench', 'package.json'),
      JSON.stringify({ devDependencies: { '@anthropic-ai/claude-code': '2.1.332' } }),
    );
    if (installed !== undefined) {
      const folder = join(root, 'node_modules', '@anthropic-ai', 'claude-code-linux-x64');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'package.json'), JSON.stringify({ version: installed }));
      if (binary) writeFileSync(join(folder, 'claude'), 'a stand-in, never run');
    }
    return root;
  }

  it('gives the binary of the platform package and the pinned version', () => {
    const repo = repository('2.1.332');
    expect(resolveClaudeCode(repo, LINUX)).toEqual({
      executable: join(repo, 'node_modules', '@anthropic-ai', 'claude-code-linux-x64', 'claude'),
      version: '2.1.332',
    });
  });

  it('refuses a missing package, another version and a package without its binary', () => {
    expect(() => resolveClaudeCode(repository(), LINUX)).toThrow(/is not installed/);
    rmSync(root, { recursive: true, force: true });
    expect(() => resolveClaudeCode(repository('2.1.331'), LINUX)).toThrow(
      /is 2.1.331, but bench\/package.json pins 2.1.332/,
    );
    rmSync(root, { recursive: true, force: true });
    expect(() => resolveClaudeCode(repository('2.1.332', false), LINUX)).toThrow(/has no claude/);
  });

  it('finds the Claude Code that this repository pins and installs, for this system', () => {
    const pinned = resolveClaudeCode(ROOT);
    expect(pinned.version).toBe('2.1.332');
    expect(existsSync(pinned.executable)).toBe(true);
  });
});
