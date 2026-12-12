// C as installed from the lockfile: the version and the license that the study reports. It reads
// files only: C cannot start without the native module of `re2`, which npm does not build here.

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { C_PACKAGE } from '../../src/conditions/conditions.ts';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const manifest = (path: string) =>
  JSON.parse(readFileSync(join(ROOT, path, 'package.json'), 'utf8')) as {
    version: string;
    license: string;
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  };

describe('C, as installed', () => {
  const folder = join('node_modules', C_PACKAGE);

  it('is the version that bench pins, under the MIT license, with its notices', () => {
    expect(manifest('bench').devDependencies?.[C_PACKAGE]).toBe('6.0.0');
    expect(manifest(folder)).toMatchObject({ version: '6.0.0', license: 'MIT' });
    expect(readFileSync(join(ROOT, folder, 'LICENSE'), 'utf8')).toMatch(/^MIT License/);
    // It holds code adapted from Playwright MCP, under Apache-2.0, which this file credits.
    expect(existsSync(join(ROOT, folder, 'NOTICE.md'))).toBe(true);
  });

  it('pins the axe-core and Playwright of B', () => {
    const c = manifest(folder).dependencies ?? {};
    const b = manifest(join('packages', 'wcag-evidence-mcp')).dependencies ?? {};
    expect(c['axe-core']).toBe(b['axe-core']);
    expect(c['playwright-core']).toBe(b['playwright-core']);
  });

  it('loads the ws that the root overrides, past the advisory of the 8.22.0 that C pins', () => {
    const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      overrides?: Record<string, Record<string, string>>;
    };
    expect(manifest(folder).dependencies?.ws).toBe('8.22.0');
    expect(root.overrides).toEqual({ [C_PACKAGE]: { ws: '8.23.0' } });
    const ws = createRequire(join(ROOT, folder, 'package.json')).resolve('ws/package.json');
    expect((JSON.parse(readFileSync(ws, 'utf8')) as { version: string }).version).toBe('8.23.0');
  });
});
