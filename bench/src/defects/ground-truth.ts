// The ground truth of the study and the pilot: for each task, the defect that it seeds and the
// hidden tests that show it fixed, derived from the folders of `fixtures/defects` and written by
// `npm run gen` to `fixtures/defects/ground-truth.json`. The harness, the grader and the report
// will read it, and the study's lock, which freezes the study's inputs before its first run, will
// hash it. The hashes are of the files' bytes as the working tree holds them. `.gitattributes`
// gives every checkout LF line endings, so they are the same on every system; a file that an
// editor saves with CRLF changes its hash on that machine, and the test of this file fails there
// until the file has LF again.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFECT_FILES, PATHS, type Catalog } from './catalog.ts';
import { PLAN, type Metadata, type Stratum } from './schema.ts';
import { SUITE_PATHS, trackedFiles } from './suite.ts';

/** Where `npm run gen` writes the ground truth, from the root of the repository. */
export const GROUND_TRUTH = `${PATHS.defects}/ground-truth.json`;

/** The version of the format, which a reader checks before it trusts the rest. */
export const FORMAT = 1;

/** One task: a defect of the study or of the pilot, and how a fix of it is scored. */
export interface Task {
  readonly id: string;
  readonly kind: 'study' | 'pilot';
  readonly stratum: Stratum;
  readonly criteria: Metadata['criteria'];
  readonly route: string;
  readonly cause: Metadata['cause'];
  readonly site: Metadata['site'];
  readonly expectedFailures: readonly string[];
  readonly sharedWithServer: Metadata['sharedWithServer'];
  /** SHA-256 of the defect's patch, and of its own hidden test when it has one. */
  readonly sha256: { readonly patch: string; readonly ownTest: string | null };
}

/** The ground truth, as `fixtures/defects/ground-truth.json` holds it. */
export interface GroundTruth {
  readonly format: number;
  /** The tasks of each kind, by stratum. */
  readonly counts: Readonly<Record<'study' | 'pilot', Readonly<Record<Stratum, number>>>>;
  /**
   * SHA-256 of each file of the hidden suite that git tracks (the flows with their support and
   * settings, and the static server that their support imports), by its path from the root.
   */
  readonly hiddenSuite: Readonly<Record<string, string>>;
  readonly tasks: readonly Task[];
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The ground truth of the catalog read from `root`: its study and pilot defects, by id, and not the
 * example, which enters neither. A catalog with problems has none, since `check` refuses it.
 */
export function groundTruth(root: string, catalog: Catalog): GroundTruth {
  if (catalog.problems.length > 0) {
    throw new Error(
      `the catalog has problems, so it has no ground truth:\n${catalog.problems.join('\n')}`,
    );
  }
  const strata = Object.keys(PLAN.target) as Stratum[];
  const count = (kind: 'study' | 'pilot') =>
    Object.fromEntries(
      strata.map((stratum) => [
        stratum,
        catalog.defects.filter(
          ({ metadata }) => metadata.kind === kind && metadata.stratum === stratum,
        ).length,
      ]),
    ) as Record<Stratum, number>;
  const tasks = catalog.defects.flatMap(({ metadata, folder }): Task[] => {
    if (metadata.kind === 'example') return [];
    const file = (name: string) => readFileSync(join(root, folder, name));
    return [
      {
        id: metadata.id,
        kind: metadata.kind,
        stratum: metadata.stratum,
        criteria: metadata.criteria,
        route: metadata.route,
        cause: metadata.cause,
        site: metadata.site,
        expectedFailures: metadata.expectedFailures,
        sharedWithServer: metadata.sharedWithServer,
        sha256: {
          patch: sha256(file(DEFECT_FILES.patch)),
          ownTest: metadata.ownTest ? sha256(file(DEFECT_FILES.ownTest)) : null,
        },
      },
    ];
  });
  return {
    format: FORMAT,
    counts: { study: count('study'), pilot: count('pilot') },
    hiddenSuite: Object.fromEntries(
      trackedFiles(root, SUITE_PATHS).map((path) => [path, sha256(readFileSync(join(root, path)))]),
    ),
    tasks,
  };
}
