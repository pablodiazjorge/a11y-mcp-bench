// Tests of the environment in which the study lock runs git.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitEnv } from '../../src/study/git.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('gitEnv', () => {
  it('turns off replacements, optional locks, prompts and patterns, and drops the variables of a hook', () => {
    vi.stubEnv('GIT_DIR', '/another/repository');
    vi.stubEnv('GIT_NO_REPLACE_OBJECTS', '');
    const env = gitEnv({ GIT_CEILING_DIRECTORIES: '/tmp' });

    expect(env).toMatchObject({
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      GIT_LITERAL_PATHSPECS: '1',
      GIT_CEILING_DIRECTORIES: '/tmp',
    });
    expect(env.GIT_DIR).toBeUndefined();
  });
});
