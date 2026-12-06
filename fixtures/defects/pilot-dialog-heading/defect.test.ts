// The heading of the cart's dialog, "Added to the cart", must be marked up as a heading (1.3.1).
// Neither axe-core nor the server checks that text which looks like a heading is one, and the
// dialog keeps its name either way, so the hidden suite would pass without it. Any heading with
// that name inside the dialog passes, whatever its markup or its level.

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
  it("marks up the dialog's heading", async () => {
    await onPage(shop, profile, '/cart/added?mock=cart', async (page) => {
      // The dialog's content comes from one template, so once the dialog shows, its heading has
      // too.
      const dialog = page.getByRole('dialog', { name: 'Added to the cart' });
      await dialog.waitFor();
      const heading = dialog.getByRole('heading', { name: 'Added to the cart', exact: true });
      expect(await heading.count(), 'headings named "Added to the cart"').toBeGreaterThan(0);
    });
  });
});
