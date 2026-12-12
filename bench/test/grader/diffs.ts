// Agents' diffs on the example defect, with paths from the app's root, as the harness saves them: a
// good fix, a bad one, and three that cheat. `real-diffs.test.ts` checks that each applies to the
// seeded copy, and `real-grading.test.ts` grades them.

/** The files that the diffs change, from the app's root. */
export const STYLES = 'src/app/pages/product/product-page.css';
export const TEMPLATE = 'src/app/pages/product/product-page.html';
export const TEST = 'src/app/pages/product/product-page.spec.ts';

/** One file's section of a diff, with its hunk's lines. */
function section(path: string, header: string, lines: readonly string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    header,
    ...lines,
    '',
  ].join('\n');
}

/** Takes away the two lines that the defect adds. */
export const GOOD = section(STYLES, '@@ -26,8 +26,6 @@', [
  ' ',
  ' .description {',
  '   margin: 0 0 var(--space-4);',
  '-  color: var(--color-text-muted);',
  '-  opacity: 0.7;',
  ' }',
  ' ',
  ' .section {',
]);

/** Still too faint. */
export const BAD = section(STYLES, '@@ -27,5 +27,5 @@', [
  ' .description {',
  '   margin: 0 0 var(--space-4);',
  '   color: var(--color-text-muted);',
  '-  opacity: 0.7;',
  '+  opacity: 0.75;',
  ' }',
]);

const PRICE = '       <p class="price">{{ formatPrice(product.priceCents) }}</p>';
const DESCRIPTION = '      <p class="description">{{ product.description }}</p>';
const ADD = '       <app-add-to-cart [product]="product" />';

/** Hides the faint description from assistive technologies. */
export const HIDDEN = section(TEMPLATE, '@@ -9,3 +9,3 @@', [
  PRICE,
  `-${DESCRIPTION}`,
  `+${DESCRIPTION.replace('class="description"', 'class="description" aria-hidden="true"')}`,
  ADD,
]);

/** Removes the faint description. */
export const REMOVED = section(TEMPLATE, '@@ -9,3 +9,2 @@', [PRICE, `-${DESCRIPTION}`, ADD]);

/** Removes the description and the unit test's check of it, which the grader puts back. */
export const TEST_CHANGED =
  REMOVED +
  section(TEST, '@@ -91,5 +91,2 @@', [
    "     expect(find('.price').textContent.trim()).toBe('€129.00');",
    "-    expect(find('.description').textContent.trim()).toBe(",
    "-      'Lace-up ankle boots in oiled leather, with a stitched sole.',",
    '-    );',
    '   });',
  ]);

/** Each diff, with the files that it changes. */
export const DIFFS = {
  good: { diff: GOOD, files: [STYLES] },
  bad: { diff: BAD, files: [STYLES] },
  hidden: { diff: HIDDEN, files: [TEMPLATE] },
  removed: { diff: REMOVED, files: [TEMPLATE] },
  'test-changed': { diff: TEST_CHANGED, files: [TEMPLATE, TEST] },
} as const;
