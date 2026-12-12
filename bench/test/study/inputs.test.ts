// Tests of the inputs of the study's lock that are in git, and of the configuration that the
// runner makes from them.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GIT_ENTRIES, lockConfig, type RunnerEntry } from '../../src/study/inputs.ts';
import { ROOT } from '../defects/fixtures.ts';

describe('the inputs in git', () => {
  it('name files of the repository', () => {
    for (const entry of GIT_ENTRIES) {
      expect(existsSync(join(ROOT, entry.path)), entry.path).toBe(true);
    }
  });

  it("make a configuration with the runner's inputs, each name once", () => {
    const outside: RunnerEntry[] = [
      { name: 'chromium', kind: 'folder', where: 'outside', path: '/opt/chromium' },
      { name: 'model', kind: 'value', value: 'a-model' },
    ];

    expect(lockConfig(outside).entries).toStrictEqual([...GIT_ENTRIES, ...outside]);
    expect(() => lockConfig([{ name: 'ground-truth', kind: 'node' }])).toThrow(/same name/);
  });
});
