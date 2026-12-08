// Tests of what the hidden suite reads: the digest that a verification checks, and the files that
// git tracks, which the ground truth hashes.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { suiteDigest, trackedFiles } from '../../src/defects/suite.ts';
import { isolatedGit, tree } from './fixtures.ts';

const FILES = {
  'fixtures/shop-e2e/tests/flow.test.ts': 'flow\n',
  'fixtures/shop-e2e/node_modules/package/index.js': 'installed\n',
  'scripts/static-server.ts': 'server\n',
  'fixtures/defects/a-defect/defect.test.ts': 'own test\n',
  'fixtures/defects/a-defect/metadata.json': '{}\n',
  'fixtures/shop/src/main.ts': 'app\n',
};

describe('suiteDigest', () => {
  it('changes with a flow, the static server or an own test, and with nothing else', () => {
    const { root, remove } = tree(FILES);
    try {
      const first = suiteDigest(root);
      expect(suiteDigest(root)).toBe(first);
      for (const file of [
        'fixtures/shop-e2e/node_modules/package/index.js',
        'fixtures/defects/a-defect/metadata.json',
        'fixtures/shop/src/main.ts',
      ]) {
        writeFileSync(join(root, file), 'changed\n');
        expect(suiteDigest(root), file).toBe(first);
      }
      let last = first;
      for (const file of [
        'fixtures/shop-e2e/tests/flow.test.ts',
        'scripts/static-server.ts',
        'fixtures/defects/a-defect/defect.test.ts',
      ]) {
        writeFileSync(join(root, file), 'changed\n');
        expect(suiteDigest(root), file).not.toBe(last);
        last = suiteDigest(root);
      }
    } finally {
      remove();
    }
  });
});

describe('trackedFiles', () => {
  /** A repository in a test's folder, whose index tracks the flow and the static server. */
  function repository() {
    const made = tree(FILES);
    const git = isolatedGit(made.root);
    expect(git('init', '--quiet').status).toBe(0);
    expect(git('add', 'fixtures/shop-e2e/tests', 'scripts').status).toBe(0);
    writeFileSync(join(made.root, 'fixtures/shop-e2e/tests/untracked.test.ts'), 'new\n');
    return made;
  }
  const TRACKED = ['fixtures/shop-e2e/tests/flow.test.ts', 'scripts/static-server.ts'];

  it('lists the files that git tracks, sorted, and not one that it does not', () => {
    const { root, remove } = repository();
    try {
      expect(trackedFiles(root, ['fixtures/shop-e2e', 'scripts/static-server.ts'])).toEqual(
        TRACKED,
      );
    } finally {
      remove();
    }
  });

  it("lists the repository's own index, whatever GIT_INDEX_FILE a hook left", () => {
    const { root, remove } = repository();
    // An index with nothing in it, as a hook's partial commit could point git at.
    vi.stubEnv('GIT_INDEX_FILE', join(root, 'another.index'));
    try {
      expect(trackedFiles(root, ['fixtures/shop-e2e', 'scripts/static-server.ts'])).toEqual(
        TRACKED,
      );
    } finally {
      vi.unstubAllEnvs();
      remove();
    }
  });

  it('fails outside a repository', () => {
    const { root, remove } = tree(FILES);
    // So that git does not find a repository above the temporary folder.
    vi.stubEnv('GIT_CEILING_DIRECTORIES', dirname(root));
    try {
      expect(() => trackedFiles(root, ['fixtures/shop-e2e'])).toThrow('git ls-files failed');
    } finally {
      vi.unstubAllEnvs();
      remove();
    }
  });
});
