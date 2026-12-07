// The catalog of defects: every folder of `fixtures/defects`, read as data, and the rules of ADR
// 0011 that need no build (decisions 1, 4, 5 and 8). The rules that need a build and the hidden
// suite are in `verify.ts`.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readPatch, type PatchSummary } from './patch.ts';
import { isRealRoute, mockModes, productIds, routePatterns } from './routes.ts';
import { EVERY_PAGE, metadataSchema, PLAN, STRATA, type Metadata, type Stratum } from './schema.ts';

/** A defect whose folder is well formed: its metadata and what its patch changes. */
export interface Defect {
  readonly metadata: Metadata;
  /** The folder, from the root of the repository, with `/`. */
  readonly folder: string;
  readonly patch: PatchSummary;
}

/** The defects that are well formed, and every problem found. */
export interface Catalog {
  readonly defects: readonly Defect[];
  readonly problems: readonly string[];
}

/** The files of a defect's folder. */
export const DEFECT_FILES = {
  patch: 'defect.patch',
  metadata: 'metadata.json',
  ownTest: 'defect.test.ts',
} as const;

/** The folder of the defects, and the app's files that the checks read. */
export const PATHS = {
  defects: 'fixtures/defects',
  routes: 'fixtures/shop/src/app/app.routes.ts',
  products: 'fixtures/shop/src/app/data/products.ts',
  mockApi: 'fixtures/shop/src/app/data/mock-api.ts',
} as const;

const ALLOWED = new Set<string>([...Object.values(DEFECT_FILES)]);

/** Reads one defect's folder; `problems` gets what is wrong with it. */
function readDefect(root: string, id: string, problems: string[]): Defect | undefined {
  const folder = `${PATHS.defects}/${id}`;
  const at = (file: string): string => join(root, folder, file);
  const extra = readdirSync(join(root, folder)).filter((file) => !ALLOWED.has(file));
  if (extra.length > 0)
    problems.push(`${folder}: files that a defect does not have: ${extra.join(', ')}`);
  if (!existsSync(at(DEFECT_FILES.metadata)) || !existsSync(at(DEFECT_FILES.patch))) {
    problems.push(`${folder}: a defect needs ${DEFECT_FILES.metadata} and ${DEFECT_FILES.patch}`);
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(at(DEFECT_FILES.metadata), 'utf8'));
  } catch (error) {
    problems.push(`${folder}/${DEFECT_FILES.metadata}: not JSON: ${String(error)}`);
    return undefined;
  }
  const parsed = metadataSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(
        `${folder}/${DEFECT_FILES.metadata}: ${issue.path.join('.') || 'root'}: ${issue.message}`,
      );
    }
    return undefined;
  }
  const metadata = parsed.data;
  if (metadata.id !== id) problems.push(`${folder}: its metadata names it ${metadata.id}`);
  if (metadata.ownTest !== existsSync(at(DEFECT_FILES.ownTest))) {
    problems.push(
      `${folder}: \`ownTest\` is ${String(metadata.ownTest)}, but ${DEFECT_FILES.ownTest} ${metadata.ownTest ? 'is missing' : 'exists'}`,
    );
  }
  const reading = readPatch(readFileSync(at(DEFECT_FILES.patch), 'utf8'));
  if (!reading.ok) {
    for (const problem of reading.problems)
      problems.push(`${folder}/${DEFECT_FILES.patch}: ${problem}`);
    return undefined;
  }
  for (const file of reading.summary.files) {
    if (!existsSync(join(root, file)))
      problems.push(`${folder}: the patch changes ${file}, which the app does not have`);
  }
  if (!reading.summary.files.includes(metadata.cause.file)) {
    problems.push(
      `${folder}: the cause, ${metadata.cause.file}, is not a file that the patch changes`,
    );
  }
  return { metadata, folder, patch: reading.summary };
}

/** The selectors of a site's element, which may list several joined by a comma. */
function elementsOf(element: string): string[] {
  return element
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** How many of `items` share each key. */
function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

/**
 * The most study defects of one criterion in a stratum that holds `size` of them: a third of the
 * stratum, counted on no fewer than its target, and never under 2. Undefined for the strata with
 * no cap per criterion (ADR 0011, decision 5).
 */
export function criterionCap(stratum: Stratum, size: number): number | undefined {
  if (!(PLAN.criterionStrata as readonly Stratum[]).includes(stratum)) return undefined;
  const counted = Math.max(PLAN.target[stratum], size);
  return Math.max(PLAN.criterionMinimum, Math.floor(counted / PLAN.criterionDivisor));
}

/**
 * The most study defects that one component's template may hold, in a catalog of `size` study
 * defects: 20% of the catalog, counted on no fewer than the target of 48.
 */
export function componentCap(size: number): number {
  const target = STRATA.reduce((sum, stratum) => sum + PLAN.target[stratum], 0);
  return Math.floor((Math.max(target, size) * PLAN.componentPercent) / 100);
}

/**
 * The rules of the catalog over well-formed defects (ADR 0011):
 * - study defects: at most the split of 60 tasks per stratum; in the axe-core and the keyboard
 *   and focus strata, at most a third of the stratum per criterion; at most 20% of the catalog
 *   per component's template; each cap counted on the actual size, never less than the target;
 * - pilot defects: at most 2 per stratum, and none on the same element of the same template as a
 *   study defect;
 * - no near-duplicates (the same criterion, mechanism and template) among study and pilot defects;
 * - every defect of the axe-core or the keyboard and focus stratum fixed in the component's
 *   template where it sits, since rule 2 of decision 5 makes any other an Angular context defect;
 * - every route a page of the app, with at most a mode of its mock API (`?mock=cart`), or
 *   `every page`;
 * - every expected failure in another defect's folder a test of a defect of the catalog that keeps
 *   its own test, since a defect may expect a test that another one brings.
 * Examples are checked as defects, and enter none of the rules of the catalog but the last three.
 */
export function checkCatalog(
  defects: readonly Defect[],
  patterns: readonly string[],
  ids: readonly string[],
  modes: readonly string[],
): string[] {
  const problems: string[] = [];
  for (const { folder, metadata } of defects) {
    if (metadata.route !== EVERY_PAGE && !isRealRoute(metadata.route, patterns, ids, modes)) {
      problems.push(`${folder}: ${metadata.route} is not a page of the app`);
    }
    const { stratum, cause, site } = metadata;
    if (
      (stratum === 'axe-core' || stratum === 'keyboard-and-focus') &&
      cause.component !== site.template
    ) {
      problems.push(
        `${folder}: its fix goes in ${cause.component}, not in ${site.template} where it sits, so rule 2 of ADR 0011's decision 5 makes it angular-context, not ${stratum}`,
      );
    }
  }
  // A test in another defect's folder runs only while that defect, with its test, stays.
  const ownTests = new Map(defects.map(({ metadata }) => [metadata.id, metadata.ownTest]));
  for (const { folder, metadata } of defects) {
    const others = new Set(
      metadata.expectedFailures
        .map((test) => /^fixtures\/defects\/([^/]+)\//.exec(test)?.[1])
        .filter((id): id is string => id !== undefined && id !== metadata.id),
    );
    for (const other of others) {
      const has = ownTests.get(other);
      if (has === undefined)
        problems.push(
          `${folder}: it expects a test of ${other}, which is not a defect of the catalog`,
        );
      else if (!has)
        problems.push(`${folder}: it expects a test of ${other}, which has no own test`);
    }
  }
  const study = defects
    .filter(({ metadata }) => metadata.kind === 'study')
    .map(({ metadata }) => metadata);
  const pilot = defects
    .filter(({ metadata }) => metadata.kind === 'pilot')
    .map(({ metadata }) => metadata);
  const sizes = countBy(study, ({ stratum }) => stratum);
  for (const [stratum, count] of sizes) {
    const most = PLAN.ceiling[stratum as Stratum];
    if (count > most)
      problems.push(`${String(count)} study defects of ${stratum}, more than ${String(most)}`);
  }
  for (const [key, count] of countBy(
    study,
    ({ stratum, site }) => `${stratum} ${site.criterion}`,
  )) {
    const [stratum = '', criterion = ''] = key.split(' ');
    const most = criterionCap(stratum as Stratum, sizes.get(stratum) ?? 0);
    if (most !== undefined && count > most) {
      problems.push(
        `${String(count)} study defects of ${criterion} in ${stratum}, more than ${String(most)}`,
      );
    }
  }
  const mostPerTemplate = componentCap(study.length);
  for (const [template, count] of countBy(study, ({ site }) => site.template)) {
    if (count > mostPerTemplate) {
      problems.push(
        `${String(count)} study defects in ${template}, more than ${String(mostPerTemplate)}`,
      );
    }
  }
  for (const [stratum, count] of countBy(pilot, ({ stratum }) => stratum)) {
    if (count > PLAN.pilot)
      problems.push(
        `${String(count)} pilot defects of ${stratum}, more than ${String(PLAN.pilot)}`,
      );
  }
  for (const [site, count] of countBy(
    [...study, ...pilot],
    ({ site }) => `${site.criterion}, ${site.mechanism}, ${site.template}`,
  )) {
    if (count > 1) problems.push(`${String(count)} defects are near-duplicates: ${site}`);
  }
  // A site's element may list several selectors, as `input, select`: two sites of one template
  // clash when they share any of them.
  const studyElements = new Map<string, Set<string>>();
  for (const { site } of study) {
    const known = studyElements.get(site.template) ?? new Set<string>();
    for (const element of elementsOf(site.element)) known.add(element);
    studyElements.set(site.template, known);
  }
  for (const { id, site } of pilot) {
    const shared = elementsOf(site.element).filter((element) =>
      studyElements.get(site.template)?.has(element),
    );
    if (shared.length > 0) {
      problems.push(
        `pilot defect ${id} shares its site with a study defect: ${site.template} ${shared.join(', ')}`,
      );
    }
  }
  return problems;
}

/** Reads every defect of the repository at `root` and checks the catalog. */
export function loadCatalog(root: string): Catalog {
  const problems: string[] = [];
  const base = join(root, PATHS.defects);
  const ids = existsSync(base)
    ? readdirSync(base)
        .filter((name) => statSync(join(base, name)).isDirectory())
        .sort()
    : [];
  const defects = ids.flatMap((id) => readDefect(root, id, problems) ?? []);
  const patterns = routePatterns(readFileSync(join(root, PATHS.routes), 'utf8'));
  const products = productIds(readFileSync(join(root, PATHS.products), 'utf8'));
  const modes = mockModes(readFileSync(join(root, PATHS.mockApi), 'utf8'));
  problems.push(...checkCatalog(defects, patterns, products, modes));
  return { defects, problems };
}
