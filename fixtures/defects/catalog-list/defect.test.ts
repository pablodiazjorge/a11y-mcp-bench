// The catalog's products must be marked up as a list of their eight cards (1.3.1). axe-core only
// reports list items without their list, so turning the items into plain elements would silence
// it and leave the same defect. Any list passes, `ul`, `ol` or `role="list"`, as a fix may write it.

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
  it('marks up the products as a list of their cards', async () => {
    await onPage(shop, profile, '/catalog', async (page) => {
      // The cards' links come with the list in one template, so once a link shows, the list has too.
      const card = page.getByRole('link', { name: 'Linen shirt', exact: true });
      await card.waitFor();
      const list = page.getByRole('main').getByRole('list').filter({ has: card });
      expect(await list.count(), 'lists that hold the products').toBe(1);
      expect(await list.getByRole('listitem').count(), 'items of the list of products').toBe(8);
    });
  });
});
