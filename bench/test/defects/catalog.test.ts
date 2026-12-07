// Tests of the catalog: the repository's own defects, each folder's checks on a small repository
// in a temporary folder, and the rules of ADR 0011 over sets of defects.

import { describe, expect, it } from 'vitest';
import {
  checkCatalog,
  componentCap,
  criterionCap,
  loadCatalog,
} from '../../src/defects/catalog.ts';
import type { Metadata } from '../../src/defects/schema.ts';
import { APP_FILES, defect, EXAMPLE_PATCH, metadata, ROOT, tree } from './fixtures.ts';

const PATTERNS = ['/catalog', '/product/:id', '/cart', '/cart/added', '/checkout'];
const IDS = ['linen-shirt'];
const MODES = ['cart', 'order-error', 'loading', 'error'];

/**
 * `count` study defects of one stratum and criterion, each with its own id, mechanism and
 * template, and fixed in that template.
 */
function many(
  count: number,
  changes: Partial<Metadata>,
  criterion: Metadata['site']['criterion'] = '1.4.3',
) {
  const name = criterion.replaceAll('.', '-');
  return Array.from({ length: count }, (_, index) => {
    const template = `app-t${String(index)}-${name}`;
    return defect({
      id: `d${String(index)}-${changes.stratum ?? 'x'}-${name}`,
      criteria: [criterion],
      cause: { component: template, file: metadata().cause.file },
      site: { criterion, mechanism: `m${String(index)}`, template, element: '.e' },
      ...changes,
    });
  });
}

describe("the repository's catalog", () => {
  it('passes its checks', () => {
    const catalog = loadCatalog(ROOT);
    expect(catalog.problems).toEqual([]);
    expect(catalog.defects.map(({ metadata: { id } }) => id)).toContain(
      'example-description-contrast',
    );
  });
});

describe('the rules of the catalog', () => {
  const check = (defects: ReturnType<typeof defect>[]) =>
    checkCatalog(defects, PATTERNS, IDS, MODES);

  it('caps a criterion at a third of the axe-core and the keyboard strata, counted on no fewer than their targets, and never under 2', () => {
    expect([
      criterionCap('axe-core', 0),
      criterionCap('axe-core', 24),
      criterionCap('keyboard-and-focus', 17),
      criterionCap('keyboard-and-focus', 21),
      criterionCap('angular-context', 9),
      criterionCap('control', 6),
    ]).toEqual([6, 8, 5, 7, undefined, undefined]);
    expect(check(many(6, { stratum: 'axe-core' }))).toEqual([]);
    expect(check(many(7, { stratum: 'axe-core' }))).toEqual([
      '7 study defects of 1.4.3 in axe-core, more than 6',
    ]);
    // Seven of one criterion fit once the stratum holds 21.
    const seven = (criterion: Metadata['site']['criterion']) =>
      many(7, { stratum: 'axe-core' }, criterion);
    expect(check([...seven('1.4.3'), ...seven('2.5.8'), ...seven('4.1.2')])).toEqual([]);
    expect(check([...seven('1.4.3'), ...seven('2.5.8')])).toEqual([
      '7 study defects of 1.4.3 in axe-core, more than 6',
      '7 study defects of 2.5.8 in axe-core, more than 6',
    ]);
  });

  it('caps each stratum at the split of 60 tasks, with no cap per criterion in the small strata', () => {
    const defects = [
      ...many(6, { stratum: 'control', ownTest: true }, '1.3.1'),
      ...many(1, { stratum: 'control', ownTest: true }, '4.1.2'),
    ];
    expect(check(defects)).toEqual(['7 study defects of control, more than 6']);
    expect(check(defects.slice(0, 6))).toEqual([]);
    expect(check(many(3, { stratum: 'angular-context' }))).toEqual([]);
  });

  it("caps a component's template at 20% of the catalog, counted on no fewer than 48", () => {
    expect([componentCap(0), componentCap(48), componentCap(50), componentCap(60)]).toEqual([
      9, 9, 10, 12,
    ]);
    const one = Array.from({ length: 10 }, (_, index) => {
      const criterion = index < 5 ? ('1.4.3' as const) : ('2.5.8' as const);
      return defect({
        id: `one-${String(index)}`,
        criteria: [criterion],
        cause: { component: 'app-one', file: metadata().cause.file },
        site: { criterion, mechanism: `m${String(index)}`, template: 'app-one', element: '.e' },
      });
    });
    expect(check(one)).toEqual(['10 study defects in app-one, more than 9']);
    // Ten fit in one template once the catalog holds 50: 24 of axe-core, 21 of keyboard and
    // focus and 5 of Angular context, each criterion within its cap.
    const fifty = [
      ...one,
      ...many(7, { stratum: 'axe-core' }, '1.1.1'),
      ...many(7, { stratum: 'axe-core' }, '1.3.5'),
      ...many(7, { stratum: 'keyboard-and-focus' }, '2.1.1'),
      ...many(7, { stratum: 'keyboard-and-focus' }, '2.4.7'),
      ...many(7, { stratum: 'keyboard-and-focus' }, '2.4.11'),
      ...many(5, { stratum: 'angular-context' }, '4.1.2'),
    ];
    expect(fifty).toHaveLength(50);
    expect(check(fifty)).toEqual([]);
    expect(check(fifty.slice(0, 49))).toEqual(['10 study defects in app-one, more than 9']);
  });

  it('refuses an axe-core or a keyboard defect fixed outside the template where it sits', () => {
    const elsewhere = { component: 'app-field', file: metadata().cause.file };
    expect(check([defect({ cause: elsewhere })])).toEqual([
      "fixtures/defects/example-description-contrast: its fix goes in app-field, not in app-product-page where it sits, so rule 2 of ADR 0011's decision 5 makes it angular-context, not axe-core",
    ]);
    expect(check([defect({ cause: elsewhere, stratum: 'angular-context' })])).toEqual([]);
  });

  it("accepts an expected failure in another defect's folder only when that defect has its own test", () => {
    const test = 'fixtures/defects/d-other/defect.test.ts > desktop > reads the markup';
    const other = defect({ id: 'd-other', ownTest: true, expectedFailures: [test] });
    const control = defect({
      id: 'd-control',
      stratum: 'control',
      ownTest: false,
      expectedFailures: [test],
      site: { ...metadata().site, mechanism: 'another mechanism' },
    });
    expect(check([other, control])).toEqual([]);
    expect(check([control])).toEqual([
      'fixtures/defects/d-control: it expects a test of d-other, which is not a defect of the catalog',
    ]);
    const flow = 'fixtures/shop-e2e/tests/browse.test.ts > desktop > browse';
    const untested = defect({ id: 'd-other', ownTest: false, expectedFailures: [flow] });
    expect(check([untested, control])).toEqual([
      'fixtures/defects/d-control: it expects a test of d-other, which has no own test',
    ]);
  });

  it('allows two pilot defects per stratum, and none on the site of a study defect', () => {
    const study = defect({ id: 'study-one' });
    const pilots = [1, 2, 3].map((index) =>
      defect({
        id: `pilot-${String(index)}`,
        kind: 'pilot',
        site: {
          criterion: '1.4.3',
          mechanism: `p${String(index)}`,
          template: 'app-product-page',
          element: index === 1 ? study.metadata.site.element : `.p${String(index)}`,
        },
      }),
    );
    expect(check([study, ...pilots])).toEqual([
      '3 pilot defects of axe-core, more than 2',
      `pilot defect pilot-1 shares its site with a study defect: app-product-page ${study.metadata.site.element}`,
    ]);
  });

  it('compares the elements of two sites as lists, not as text', () => {
    const site = (element: string, mechanism: string) => ({
      criterion: '2.4.7' as const,
      mechanism,
      template: 'app-checkout-page',
      element,
    });
    const study = (element: string) =>
      defect({
        id: 'study-field',
        stratum: 'keyboard-and-focus',
        criteria: ['2.4.7'],
        cause: { component: 'app-checkout-page', file: metadata().cause.file },
        site: site(element, 'study'),
      });
    const pilot = defect({
      id: 'pilot-fields',
      kind: 'pilot',
      stratum: 'angular-context',
      criteria: ['2.4.7'],
      site: site('input, select', 'pilot'),
    });
    expect(check([study('input'), pilot])).toEqual([
      'pilot defect pilot-fields shares its site with a study defect: app-checkout-page input',
    ]);
    expect(check([study('textarea,  .notes'), pilot])).toEqual([]);
  });

  it('finds near-duplicates among study and pilot defects, not among examples', () => {
    const one = defect({ id: 'one' });
    expect(
      check([
        one,
        defect({ id: 'two', kind: 'pilot', site: { ...one.metadata.site, element: '.other' } }),
      ]),
    ).toEqual([
      `2 defects are near-duplicates: ${one.metadata.site.criterion}, ${one.metadata.site.mechanism}, ${one.metadata.site.template}`,
    ]);
    expect(check([one, defect({ id: 'two', kind: 'example' })])).toEqual([]);
  });

  it('accepts a page of the app, with a mode of its mock API, or every page, and nothing else', () => {
    expect(
      check([
        defect({ route: '/catalog' }),
        defect({ id: 'b', route: 'every page', site: { ...metadata().site, mechanism: 'other' } }),
        defect({ id: 'c', route: '/cart?mock=cart', site: { ...metadata().site, mechanism: 'c' } }),
      ]),
    ).toEqual([]);
    expect(
      check([
        defect({ route: '/basket' }),
        defect({ route: '/cart?mock=nothing' }),
        defect({ route: '/basket?mock=cart' }),
      ]).filter((problem) => problem.includes('not a page')),
    ).toEqual([
      'fixtures/defects/example-description-contrast: /basket is not a page of the app',
      'fixtures/defects/example-description-contrast: /cart?mock=nothing is not a page of the app',
      'fixtures/defects/example-description-contrast: /basket?mock=cart is not a page of the app',
    ]);
  });
});

describe('a defect folder', () => {
  const id = 'example-description-contrast';
  const folder = `fixtures/defects/${id}`;
  const load = (files: Readonly<Record<string, string>>) => {
    const repository = tree({ ...APP_FILES, ...files });
    try {
      return loadCatalog(repository.root);
    } finally {
      repository.remove();
    }
  };
  const good = {
    [`${folder}/metadata.json`]: JSON.stringify(metadata()),
    [`${folder}/defect.patch`]: EXAMPLE_PATCH,
  };

  it('is well formed when it has its patch and its metadata', () => {
    expect(load(good)).toMatchObject({ problems: [], defects: [{ folder }] });
  });

  it.each([
    [
      'a missing patch',
      { [`${folder}/metadata.json`]: '{}' },
      'needs metadata.json and defect.patch',
    ],
    ['metadata that is not JSON', { ...good, [`${folder}/metadata.json`]: '{' }, 'not JSON'],
    [
      'metadata that the schema refuses',
      { ...good, [`${folder}/metadata.json`]: '{}' },
      'metadata.json: id:',
    ],
    [
      'another id',
      { ...good, [`${folder}/metadata.json`]: JSON.stringify(metadata({ id: 'other' })) },
      'names it other',
    ],
    [
      'an own test that the metadata does not declare',
      { ...good, [`${folder}/defect.test.ts`]: '' },
      '`ownTest` is false',
    ],
    ['a file a defect does not have', { ...good, [`${folder}/notes.txt`]: '' }, 'notes.txt'],
    [
      'a patch that the format refuses',
      { ...good, [`${folder}/defect.patch`]: '' },
      'changes no file',
    ],
    [
      'a cause that the patch does not change',
      {
        ...good,
        [`${folder}/metadata.json`]: JSON.stringify(
          metadata({
            cause: { component: 'app-product-page', file: 'fixtures/shop/src/app/app.ts' },
          }),
        ),
      },
      'is not a file that the patch changes',
    ],
  ])('is refused with %s', (_, files, problem) => {
    expect(load(files).problems.join('\n')).toContain(problem);
  });

  it('is refused when the patch changes a file that the app does not have', () => {
    const app = Object.fromEntries(
      Object.entries(APP_FILES).filter(([path]) => !path.endsWith('product-page.css')),
    );
    const repository = tree({ ...app, ...good });
    try {
      expect(loadCatalog(repository.root).problems.join('\n')).toContain(
        'which the app does not have',
      );
    } finally {
      repository.remove();
    }
  });

  it('gives an empty catalog when there is no folder of defects', () => {
    expect(load({})).toEqual({ defects: [], problems: [] });
  });
});
