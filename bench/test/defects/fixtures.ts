// What the tests of the defect tooling share: the example's metadata and patch, a metadata maker,
// and a small repository in a temporary folder with the app's route and product files.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Defect } from '../../src/defects/catalog.ts';
import type { Metadata } from '../../src/defects/schema.ts';

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const EXAMPLE = join(ROOT, 'fixtures', 'defects', 'example-description-contrast');

/** The example defect's patch. */
export const EXAMPLE_PATCH = readFileSync(join(EXAMPLE, 'defect.patch'), 'utf8');

/** The example defect's metadata. */
export const EXAMPLE_METADATA = JSON.parse(
  readFileSync(join(EXAMPLE, 'metadata.json'), 'utf8'),
) as Metadata;

/** A study defect's metadata, from the example's, with `changes`. */
export function metadata(changes: Partial<Metadata> = {}): Metadata {
  return { ...EXAMPLE_METADATA, kind: 'study', ...changes };
}

/** A well-formed defect, with `changes` to the example's metadata. */
export function defect(changes: Partial<Metadata> = {}): Defect {
  const data = metadata(changes);
  return {
    metadata: data,
    folder: `fixtures/defects/${data.id}`,
    patch: { files: [data.cause.file], removed: [] },
  };
}

/** A temporary folder with `files`, by path from its root, which `remove` deletes. */
export function tree(files: Readonly<Record<string, string>>): {
  root: string;
  remove: () => void;
} {
  // The real path: on Windows the temporary folder can come in its short form, which a child
  // process may report in its long form.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'defect-tooling-')));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return {
    root,
    remove: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** The app's files that the catalog reads, as the repository has them. */
export const APP_FILES: Readonly<Record<string, string>> = Object.fromEntries(
  [
    'fixtures/shop/src/app/app.routes.ts',
    'fixtures/shop/src/app/data/products.ts',
    'fixtures/shop/src/app/data/mock-api.ts',
    'fixtures/shop/src/app/pages/product/product-page.css',
  ].map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]),
);
