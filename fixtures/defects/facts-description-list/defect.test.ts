// The product's facts must be marked up as pairs of a term and its value (1.3.1). axe-core only
// reports terms and definitions without their list, so turning them into plain elements would
// silence it and leave the same defect. Any of three markups passes, as a fix may write it: a `dt`
// and a `dd` in one `dl`; elements with the roles `term` and `definition`; or a row header and a
// cell of one table row. The test reads the markup itself, since Playwright gives a `dt` the role
// `term` even outside a `dl`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onPage, PROFILES, type Shop, startShop } from '../../shop-e2e/support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

describe.each(PROFILES)('$name', (profile) => {
  it("marks up the product's facts as terms and their values", async () => {
    await onPage(shop, profile, '/product/linen-shirt', async (page) => {
      // The facts come with the shown tab's panel in one template, so once it shows, they have too.
      const details = page.getByRole('tabpanel', { name: 'Details' });
      await details.waitFor();
      const terms = await details.evaluate((root) => {
        const text = (element: Element | null | undefined) => element?.textContent.trim() ?? '';
        const valueOf = (term: Element): string => {
          if (term.matches('dt') && term.closest('dl') !== null) {
            return term.nextElementSibling?.matches('dd') === true
              ? text(term.nextElementSibling)
              : '';
          }
          if (term.matches('[role="term"]')) {
            const next = term.nextElementSibling;
            return next?.matches('[role="definition"]') === true ? text(next) : '';
          }
          // A header of a table row, and the row's cell.
          return text(term.closest('tr, [role="row"]')?.querySelector('td, [role="cell"]'));
        };
        const terms = root.querySelectorAll('dt, [role="term"], th, [role="rowheader"]');
        return [...terms].filter((term) => valueOf(term) !== '').map((term) => text(term));
      });
      expect(terms, 'terms with a value').toEqual(['Category', 'Sizes', 'Product code']);
    });
  });
});
