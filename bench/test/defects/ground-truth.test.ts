// Tests of the ground truth: the repository's file is the one that the catalog gives, and the
// format holds each study and pilot defect, by id, with the hashes of its files.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../../src/defects/catalog.ts';
import { FORMAT, GROUND_TRUTH, groundTruth } from '../../src/defects/ground-truth.ts';
import {
  APP_FILES,
  EMPTY_GIT_CONFIG,
  EXAMPLE_PATCH,
  isolatedGit,
  metadata,
  ROOT,
  tree,
} from './fixtures.ts';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe("the repository's ground truth", () => {
  it('is the one that the catalog gives: run `npm run gen` after a change of the defects or the suite', () => {
    const written: unknown = JSON.parse(readFileSync(join(ROOT, GROUND_TRUTH), 'utf8'));
    expect(written).toEqual(groundTruth(ROOT, loadCatalog(ROOT)));
  });
});

describe('groundTruth', () => {
  /**
   * A small git repository with the app's files, a hidden suite of one tracked file, and
   * `defects`; the suite's installed packages are ignored, and a flow that git does not track
   * is left out of the ground truth.
   */
  function repository(defects: Readonly<Record<string, string>>) {
    const made = tree({
      ...APP_FILES,
      '.gitignore': `node_modules/\n${EMPTY_GIT_CONFIG}\n`,
      'fixtures/shop-e2e/tests/flow.test.ts': 'flow\n',
      'fixtures/shop-e2e/node_modules/package/index.js': 'installed\n',
      'scripts/static-server.ts': 'server\n',
      ...defects,
    });
    const git = isolatedGit(made.root);
    expect(git('init', '--quiet').status).toBe(0);
    expect(git('add', '--all').status).toBe(0);
    writeFileSync(join(made.root, 'fixtures/shop-e2e/tests/untracked.test.ts'), 'new\n');
    return made;
  }
  const defect = (id: string, changes: Parameters<typeof metadata>[0] = {}) => ({
    [`fixtures/defects/${id}/defect.patch`]: EXAMPLE_PATCH,
    [`fixtures/defects/${id}/metadata.json`]: JSON.stringify(
      metadata({
        id,
        site: { ...metadata().site, mechanism: `the mechanism of ${id}` },
        ...changes,
      }),
    ),
  });

  it('holds the study and pilot defects by id, with the hashes of their files, and not the example', () => {
    const own = 'fixtures/defects/b-control/defect.test.ts > desktop > is marked up';
    const { root, remove } = repository({
      ...defect('example-description-contrast', { kind: 'example' }),
      ...defect('b-control', {
        stratum: 'control',
        ownTest: true,
        expectedFailures: [own],
        site: { ...metadata().site, mechanism: 'another mechanism' },
      }),
      'fixtures/defects/b-control/defect.test.ts': 'own test\n',
      ...defect('a-pilot', {
        kind: 'pilot',
        site: { ...metadata().site, mechanism: 'a pilot mechanism', element: '.price' },
      }),
    });
    try {
      const truth = groundTruth(root, loadCatalog(root));
      expect(truth.format).toBe(FORMAT);
      expect(truth.tasks.map(({ id, kind }) => `${id} ${kind}`)).toEqual([
        'a-pilot pilot',
        'b-control study',
      ]);
      expect(truth.tasks[1]).toEqual({
        id: 'b-control',
        kind: 'study',
        stratum: 'control',
        criteria: metadata().criteria,
        route: metadata().route,
        cause: metadata().cause,
        site: { ...metadata().site, mechanism: 'another mechanism' },
        expectedFailures: [own],
        sharedWithServer: metadata().sharedWithServer,
        sha256: { patch: sha256(EXAMPLE_PATCH), ownTest: sha256('own test\n') },
      });
      expect(truth.tasks[0]?.sha256.ownTest).toBeNull();
      expect(truth.counts.study).toEqual({
        'axe-core': 0,
        'keyboard-and-focus': 0,
        'angular-context': 0,
        control: 1,
      });
      expect(truth.counts.pilot['axe-core']).toBe(1);
      expect(truth.hiddenSuite).toEqual({
        'fixtures/shop-e2e/tests/flow.test.ts': sha256('flow\n'),
        'scripts/static-server.ts': sha256('server\n'),
      });
    } finally {
      remove();
    }
  });

  it('refuses a catalog with problems', () => {
    const { root, remove } = repository({ 'fixtures/defects/broken/metadata.json': '{}' });
    try {
      expect(() => groundTruth(root, loadCatalog(root))).toThrow(
        'the catalog has problems, so it has no ground truth',
      );
    } finally {
      remove();
    }
  });
});
