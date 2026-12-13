// Tests of how the runner reads its credential: from a file that its owner alone can read, in the
// home folder that the agent's sandbox denies, never from its environment, which every process that
// it starts would inherit.

import { chmodSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CREDENTIAL_VARIABLES,
  readCredential,
  StartRefused,
  type StartTools,
} from '../../src/runner/start.ts';
import { cleanUp, temporary, TOKEN } from './support.ts';

afterEach(cleanUp);

type Tools = Pick<StartTools, 'env' | 'platform' | 'fileMode' | 'home'>;

/** A home folder with the study's outputs in it, and the tools that read a credential on Linux. */
function place(changes: Partial<Tools> = {}) {
  const home = temporary();
  const outputs = join(home, 'outputs');
  const tools: Tools = { env: {}, platform: 'linux', fileMode: () => 0o100600, home, ...changes };
  const written = (content: string, folder = join(home, 'secrets')) => {
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'credential');
    writeFileSync(file, content);
    return file;
  };
  return { home, outputs, tools, written };
}

const TOKEN_LINE = () => `${CREDENTIAL_VARIABLES.subscription}=${TOKEN}\n`;

describe('readCredential', () => {
  it('reads one credential of either kind from a file that its owner alone can read', () => {
    const { tools, outputs, written } = place();
    expect(readCredential(written(TOKEN_LINE()), tools, outputs)).toEqual({
      kind: 'subscription',
      token: TOKEN,
    });
    const key = written(`${CREDENTIAL_VARIABLES['api-key']}=a-key\r\n`);
    expect(readCredential(key, tools, outputs)).toEqual({ kind: 'api-key', key: 'a-key' });
  });

  it('refuses a file that others can read, a credential in the environment, and any other content', () => {
    for (const mode of [0o100640, 0o100604, 0o100666]) {
      const { tools, outputs, written } = place({ fileMode: () => mode });
      expect(() => readCredential(written(TOKEN_LINE()), tools, outputs)).toThrow(
        'can be read by others',
      );
    }
    for (const name of Object.values(CREDENTIAL_VARIABLES)) {
      const { tools, outputs, written } = place({ env: { [name]: 'x' } });
      expect(() => readCredential(written(TOKEN_LINE()), tools, outputs)).toThrow(`unset ${name}`);
    }
    const { tools, outputs, written } = place();
    for (const content of [
      '',
      `${TOKEN}\n`,
      'OTHER=x\n',
      `${CREDENTIAL_VARIABLES.subscription}=a\n${CREDENTIAL_VARIABLES.subscription}=b\n`,
    ]) {
      expect(() => readCredential(written(content), tools, outputs)).toThrow(StartRefused);
    }
  });

  it('refuses a file outside the home folder or inside the outputs, where the agent can read it', () => {
    const { tools, outputs, written } = place();
    const outside = written(TOKEN_LINE(), temporary());
    const inOutputs = written(TOKEN_LINE(), join(outputs, 'pilot-1'));
    for (const file of [outside, inOutputs]) {
      expect(() => readCredential(file, tools, outputs)).toThrow('must lie in the home folder');
    }
    // Windows has no sandbox and no mode to check: the place and the mode are its declared limit.
    const windows = { ...tools, platform: 'win32' as const, fileMode: () => 0o100666 };
    expect(readCredential(outside, windows, outputs).kind).toBe('subscription');
    expect(readCredential(inOutputs, windows, outputs).kind).toBe('subscription');
  });

  it.skipIf(process.platform === 'win32')('reads the mode that chmod gives a real file', () => {
    const { tools, outputs, written } = place({
      platform: process.platform,
      fileMode: (path) => statSync(path).mode,
    });
    const file = written(TOKEN_LINE());
    chmodSync(file, 0o644);
    expect(() => readCredential(file, tools, outputs)).toThrow('can be read by others');
    chmodSync(file, 0o600);
    expect(readCredential(file, tools, outputs).kind).toBe('subscription');
  });
});
