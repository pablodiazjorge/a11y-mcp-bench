// Writes `fixtures/defects/ground-truth.json` from the catalog of defects; `npm run gen` runs it,
// then Prettier on the file. A test fails when the file differs from what this writes.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../src/defects/catalog.ts';
import { GROUND_TRUTH, groundTruth } from '../src/defects/ground-truth.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
writeFileSync(
  join(root, GROUND_TRUTH),
  `${JSON.stringify(groundTruth(root, loadCatalog(root)), null, 2)}\n`,
);
console.log(`wrote ${GROUND_TRUTH}`);
