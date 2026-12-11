// The format of a seeded defect (ADR 0011, decisions 4 and 10): one folder in `fixtures/defects`
// with `defect.patch`, a unified diff on the source of `fixtures/shop`; `metadata.json`, which the
// schema below checks; and `defect.test.ts`, its own hidden test, when the hidden suite does not
// catch it. This file also holds the plan of the catalog that the checks read.

import * as z from 'zod';

/**
 * The twelve WCAG 2.2 criteria that the server covers (`docs/wcag-2.2-scope.md`). A test checks
 * them against the server's tool contract, which `bench` reads as data and does not import.
 */
export const CRITERIA = [
  '1.1.1',
  '1.3.1',
  '1.3.5',
  '1.4.3',
  '2.1.1',
  '2.1.2',
  '2.4.3',
  '2.4.4',
  '2.4.7',
  '2.4.11',
  '2.5.8',
  '4.1.2',
] as const;

/** The kinds of task, in the order of ADR 0011's rule that assigns one (decision 5). */
export const STRATA = ['control', 'angular-context', 'keyboard-and-focus', 'axe-core'] as const;

export type Stratum = (typeof STRATA)[number];

/** A study defect, a pilot defect, or an example of the format that never enters either. */
export const KINDS = ['study', 'pilot', 'example'] as const;

/** The route of a defect in the header, the footer or the skip link, which every page shows. */
export const EVERY_PAGE = 'every page';

/**
 * The plan of the catalog (ADR 0011, decisions 1, 5 and 8). Each cap counts on the stratum's or
 * the catalog's actual size, never less than its target, so that the first defects do not break
 * a share of the whole and the catalog can grow to 60.
 */
export const PLAN = {
  /** The target split of the 48 study tasks. */
  target: { 'axe-core': 19, 'keyboard-and-focus': 17, 'angular-context': 7, control: 5 },
  /** The split of 60 tasks, the most that the study takes. */
  ceiling: { 'axe-core': 24, 'keyboard-and-focus': 21, 'angular-context': 9, control: 6 },
  /** Pilot defects per stratum. */
  pilot: 2,
  /** The percentage of the catalog that one component's template may hold. */
  componentPercent: 20,
  /**
   * The strata with a cap per criterion. The other two are too small for one, and there the
   * near-duplicate rule and the cap per component's template do that work.
   */
  criterionStrata: ['axe-core', 'keyboard-and-focus'],
  /** A criterion holds at most a third of its stratum: the stratum's size divided by this. */
  criterionDivisor: 3,
  /** The fewest defects that a criterion with sites gets; its cap is never lower. */
  criterionMinimum: 2,
} as const satisfies {
  target: Record<Stratum, number>;
  ceiling: Record<Stratum, number>;
  pilot: number;
  componentPercent: number;
  criterionStrata: readonly Stratum[];
  criterionDivisor: number;
  criterionMinimum: number;
};

/** The id of a defect, which names its folder and the task that seeds it. */
export const defectId = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase words joined by hyphens');

const criterion = z.enum(CRITERIA);
const component = z.string().regex(/^app-[a-z0-9-]+$/, 'an element selector of the app, `app-…`');

/**
 * A hidden test, by its file from the root of the repository, with `/`, and its describe blocks
 * and name: `fixtures/shop-e2e/tests/browse.test.ts > desktop > browse`.
 */
export const hiddenTest = z
  .string()
  .regex(
    /^fixtures\/(shop-e2e|defects)\/[^ ]+\.test\.ts( > [^>]+)+$/,
    'a hidden test: `file > … > name`',
  );

/** The metadata of a defect, in `metadata.json`. */
export const metadataSchema = z
  .strictObject({
    /** The name of the defect's folder. */
    id: defectId,
    kind: z.enum(KINDS),
    stratum: z.enum(STRATA),
    /** Every criterion that the defect breaks. */
    criteria: z.array(criterion).min(1),
    /**
     * The route that the task statement names, such as `/checkout`, with the mode of the mock API
     * that shows the defect when it shows only in one state, such as `/cart?mock=cart`; or
     * `every page`.
     */
    route: z
      .string()
      .regex(
        /^(\/[a-z0-9-]+)+(\?mock=[a-z0-9-]+)?$|^every page$/,
        'a route such as `/checkout` or `/cart?mock=cart`, or `every page`',
      ),
    /** Where the fix goes: the component that the cause belongs to, and the file. */
    cause: z.strictObject({
      component,
      file: z.string().regex(/^fixtures\/shop\/src\/[^ ]+$/, 'a file under `fixtures/shop/src/`'),
    }),
    /**
     * Where the defect sits: its criterion, mechanism, template and element. Two defects with the
     * same criterion, mechanism and template are near-duplicates, and a pilot defect may not sit
     * on the same element of the same template as a study defect.
     */
    site: z.strictObject({
      criterion,
      mechanism: z.string().min(1),
      template: component,
      element: z.string().min(1),
    }),
    /** The hidden tests that pass on the clean app and fail with the defect. */
    expectedFailures: z.array(hiddenTest).min(1),
    /** Whether the folder holds `defect.test.ts`, the defect's own hidden test. */
    ownTest: z.boolean(),
    /**
     * Whether a hidden test that catches it shares a definition (such as what counts as visible
     * focus) or the pinned axe-core version with this project's server, so that the report can
     * tell the two groups apart, since such a test may favor B (ADR 0002, Consequences; ADR 0011,
     * decision 10).
     */
    sharedWithServer: z.strictObject({ definition: z.boolean(), axeCore: z.boolean() }),
    /** Anything a reader of the catalog needs, such as what a later defect may reuse. */
    note: z.string().min(1).optional(),
  })
  .superRefine((metadata, context) => {
    if (!metadata.criteria.includes(metadata.site.criterion)) {
      context.addIssue({
        code: 'custom',
        path: ['site', 'criterion'],
        message: 'the site names a criterion that `criteria` does not list',
      });
    }
    // A control, like any defect, may be caught by a hidden flow or by a test of its own: what it
    // needs is a deterministic test (ADR 0011, decision 10), and every hidden test is one.
    const own = `fixtures/defects/${metadata.id}/defect.test.ts >`;
    const fromOwn = metadata.expectedFailures.filter((test) => test.startsWith(own));
    if (metadata.ownTest && fromOwn.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['expectedFailures'],
        message:
          'the defect has its own hidden test, so `expectedFailures` must list at least one of its tests',
      });
    }
    const inOwnFolder = metadata.expectedFailures.some((test) =>
      test.startsWith(`fixtures/defects/${metadata.id}/`),
    );
    if (!metadata.ownTest && inOwnFolder) {
      context.addIssue({
        code: 'custom',
        path: ['ownTest'],
        message:
          "`expectedFailures` lists a test of the defect's own folder, so `ownTest` must be true",
      });
    }
  });

export type Metadata = z.infer<typeof metadataSchema>;
