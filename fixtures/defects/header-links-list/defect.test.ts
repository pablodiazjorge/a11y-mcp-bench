// The header's three links must be marked up as a list (1.3.1). axe-core only reports list items
// without their list, so turning the items into plain elements would silence it and leave the same
// defect. Any list passes, `ul`, `ol` or `role="list"`, as a fix may write it.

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
  it("marks up the header's links as a list", async () => {
    await onPage(shop, profile, '/catalog', async (page) => {
      const navigation = page.getByRole('navigation', { name: 'Main' });
      await navigation.waitFor();
      const list = navigation.getByRole('list');
      expect(await list.count(), "lists in the header's navigation").toBe(1);
      expect(await list.getByRole('listitem').count(), 'items of the list of links').toBe(3);
    });
  });
});
