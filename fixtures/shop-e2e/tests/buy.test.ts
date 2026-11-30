// Buy: a product, its size, "Add to cart", the cart's dialog, the cart, a new quantity and a
// removed line, with axe-core at each state. The sample cart (`?mock=cart`) gives the cart lines
// to change and remove.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  expectAccessible,
  onPage,
  press,
  PROFILES,
  type Shop,
  startShop,
  waitForPath,
  waitForStatus,
} from '../support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

describe.each(PROFILES)('$name', (profile) => {
  it('buy', async () => {
    await onPage(shop, profile, '/product/linen-shirt?mock=cart', async (page) => {
      await page.getByRole('heading', { level: 1, name: 'Linen shirt' }).waitFor();
      await expectAccessible(page, 'a product');

      const size = page.getByRole('option', { name: 'M', exact: true });
      await press(profile, size);
      await expect.poll(() => size.getAttribute('aria-selected')).toBe('true');
      await expectAccessible(page, 'a product with a size chosen');

      await press(profile, page.getByRole('button', { name: 'Add to cart' }));
      await waitForPath(page, '/cart/added');
      const dialog = page.getByRole('dialog', { name: 'Added to the cart' });
      await dialog.getByText('Linen shirt, size M, quantity 2').waitFor();
      await expectAccessible(page, "the cart's dialog");

      await press(profile, dialog.getByRole('button', { name: 'Close' }));
      await waitForPath(page, '/cart');
      await page.getByRole('heading', { level: 1, name: 'Cart' }).waitFor();
      await expectAccessible(page, 'the cart');

      const quantity = page.getByLabel('Quantity of Leather boots, size 42', { exact: true });
      await quantity.fill('2');
      await quantity.blur();
      await waitForStatus(page, 'Quantity of Leather boots, size 42: 2. Subtotal: €386.00');
      await expectAccessible(page, 'the cart with a new quantity');

      await press(profile, page.getByRole('button', { name: 'Remove Wool scarf', exact: true }));
      await waitForStatus(page, 'Removed Wool scarf. Subtotal: €336.00');
      await expect.poll(() => page.getByRole('main').getByRole('listitem').count()).toBe(2);
      await expectAccessible(page, 'the cart with a line removed');
    });
  });
});
