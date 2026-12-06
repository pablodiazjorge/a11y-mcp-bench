// The heading of the product's tabs, "Product information", must be marked up as a heading
// (1.3.1). Neither axe-core nor the server checks that text which looks like a heading is one, so
// the hidden suite would pass without it. Any heading with that name passes, whatever its markup
// or its level: an `<h2>` or a `role="heading"`, as a fix may write it.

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
  it('marks up the heading of the product information', async () => {
    await onPage(shop, profile, '/product/linen-shirt', async (page) => {
      // The tabs come with the heading in one template, so once a tab shows, the heading has too.
      await page.getByRole('tab', { name: 'Details' }).waitFor();
      const heading = page.getByRole('heading', { name: 'Product information', exact: true });
      expect(await heading.count(), 'headings named "Product information"').toBeGreaterThan(0);
    });
  });
});
