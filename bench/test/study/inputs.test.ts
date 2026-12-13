// Tests of the inputs of the study's lock that are in git, and of the configuration that the
// runner makes from them.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GIT_ENTRIES, lockConfig, type RunnerEntry } from '../../src/study/inputs.ts';
import { ROOT } from '../defects/fixtures.ts';

describe('the inputs in git', () => {
  it('name files and folders of the repository, each once', () => {
    for (const entry of GIT_ENTRIES) {
      expect(existsSync(join(ROOT, entry.path)), entry.path).toBe(true);
    }
    expect(new Set(GIT_ENTRIES.map((entry) => entry.path)).size).toBe(GIT_ENTRIES.length);
  });

  it('hold what decides a run and its grade: the harness, the app, the suite, B and the pins', () => {
    expect(GIT_ENTRIES.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([
        'bench/src',
        'bench/scripts/study.ts',
        'fixtures/shop',
        'fixtures/shop-e2e',
        'fixtures/defects',
        'packages/wcag-evidence-mcp',
        'scripts/static-server.ts',
        'scripts/lighthouse.ts',
        'package.json',
        'bench/package.json',
        'package-lock.json',
        '.npmrc',
      ]),
    );
  });

  it("make a configuration with the runner's inputs and the study's settings, each name once", () => {
    const outside: RunnerEntry[] = [
      { name: 'chromium', kind: 'folder', where: 'outside', path: '/opt/chromium' },
      { name: 'model', kind: 'value', value: 'a-model' },
    ];

    expect(lockConfig(outside).entries).toStrictEqual([...GIT_ENTRIES, ...outside]);
    expect(lockConfig(outside, 'bench/study/pilot.json').entries).toStrictEqual([
      ...GIT_ENTRIES,
      { name: 'study-settings', kind: 'file', where: 'git', path: 'bench/study/pilot.json' },
      ...outside,
    ]);
    expect(() => lockConfig([{ name: 'ground-truth', kind: 'node' }])).toThrow(/same name/);
  });
});
