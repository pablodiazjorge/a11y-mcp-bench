// Finds the Claude Code that the benchmark pins (ADR 0014, section 3). The package
// `@anthropic-ai/claude-code` ships a placeholder as its `bin/claude.exe`, which its install
// script replaces with the native binary of a platform package. The repository runs no install
// script, so the harness starts the binary of the platform package itself, after checking that
// it is the version that `bench/package.json` pins. It never runs the binary to ask its version.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CLAUDE_CODE_PACKAGE = '@anthropic-ai/claude-code';

/** The system that runs the agent. */
export interface Platform {
  readonly os: NodeJS.Platform;
  readonly arch: string;
  /** A Linux whose C library is musl, such as Alpine, which has packages of its own. */
  readonly musl: boolean;
}

/** The platform packages of `@anthropic-ai/claude-code` 2.1.332, by `os-arch[-musl]`. */
const PLATFORMS = new Set([
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-arm64-musl',
  'linux-x64',
  'linux-x64-musl',
  'win32-arm64',
  'win32-x64',
]);

/** The platform package for a system, and the name of its binary. */
export function platformPackage(platform: Platform): { name: string; binary: string } {
  const key = `${platform.os}-${platform.arch}${platform.musl ? '-musl' : ''}`;
  if (!PLATFORMS.has(key)) throw new Error(`Claude Code has no package for ${key}`);
  return {
    name: `${CLAUDE_CODE_PACKAGE}-${key}`,
    binary: platform.os === 'win32' ? 'claude.exe' : 'claude',
  };
}

/**
 * Whether Node runs on musl: its diagnostic report names the glibc version, and on musl it has
 * none. The same test as the package's install script.
 */
export function isMusl(os: NodeJS.Platform, report: unknown): boolean {
  if (os !== 'linux') return false;
  const header =
    typeof report === 'object' && report !== null
      ? (report as { header?: { glibcVersionRuntime?: unknown } }).header
      : undefined;
  return header?.glibcVersionRuntime === undefined;
}

/** The system that this process runs on. */
export function currentPlatform(): Platform {
  return {
    os: process.platform,
    arch: process.arch,
    musl: isMusl(
      process.platform,
      process.platform === 'linux' ? process.report.getReport() : null,
    ),
  };
}

/** The version of Claude Code that a `bench/package.json` pins, which must be exact. */
export function pinnedVersion(benchManifest: string): string {
  const manifest = JSON.parse(benchManifest) as { devDependencies?: Record<string, string> };
  const version = manifest.devDependencies?.[CLAUDE_CODE_PACKAGE];
  if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(
      `bench/package.json must pin ${CLAUDE_CODE_PACKAGE} to an exact version, not ${String(version)}`,
    );
  }
  return version;
}

/** The pinned Claude Code: the binary to start and its version. */
export interface ClaudeCodeBinary {
  readonly executable: string;
  readonly version: string;
}

/**
 * The binary of the pinned Claude Code in the repository at `root`, for `platform`. It fails
 * when the platform package is missing, holds another version or has no binary.
 */
export function resolveClaudeCode(
  root: string,
  platform: Platform = currentPlatform(),
): ClaudeCodeBinary {
  const version = pinnedVersion(readFileSync(join(root, 'bench', 'package.json'), 'utf8'));
  const { name, binary } = platformPackage(platform);
  const folder = join(root, 'node_modules', ...name.split('/'));
  const manifest = join(folder, 'package.json');
  if (!existsSync(manifest)) {
    throw new Error(`${name} is not installed; run npm ci on the system that runs the study`);
  }
  const installed = (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }).version;
  if (installed !== version) {
    throw new Error(`${name} is ${String(installed)}, but bench/package.json pins ${version}`);
  }
  const executable = join(folder, binary);
  if (!existsSync(executable)) throw new Error(`${name} has no ${binary}`);
  return { executable, version };
}
