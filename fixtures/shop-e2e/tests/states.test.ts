// The states that a URL reaches without a flow: each page while its data loads and when its data
// cannot be loaded (`?mock=loading` and `?mock=error`), an unknown product and an unknown page,
// with axe-core on each.

import { afterAll, beforeAll, describe, it } from 'vitest';
import { expectAccessible, onPage, PROFILES, type Shop, startShop } from '../support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

/** Each state: its name in the test, its URL, and a text that shows it has come. */
const STATES = [
  ['the catalog loading', '/catalog?mock=loading', 'Loading products…'],
  ['the catalog failing', '/catalog?mock=error', 'The products could not be loaded.'],
  ['a product loading', '/product/linen-shirt?mock=loading', 'Loading product…'],
  ['a product failing', '/product/linen-shirt?mock=error', 'The product could not be loaded.'],
  ['an unknown product', '/product/no-such-product', 'The shop has no product at this address.'],
  ['the cart loading', '/cart?mock=loading', 'Loading cart…'],
  ['the cart failing', '/cart?mock=error', 'The cart could not be loaded.'],
  ['the checkout loading', '/checkout?mock=loading', 'Loading cart…'],
  ['the checkout failing', '/checkout?mock=error', 'The cart could not be loaded.'],
  ['an unknown page', '/no-such-page', 'Page not found'],
] as const;

describe.each(PROFILES)('$name', (profile) => {
  it.each(STATES)('%s', async (_name, path, text) => {
    await onPage(shop, profile, path, async (page) => {
      await page.getByRole('main').getByText(text).first().waitFor();
      await expectAccessible(page, path);
    });
  });
});
