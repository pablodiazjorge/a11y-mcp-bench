// Browse: the catalog, a filter, a page of results and a product, with axe-core at each state.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  audit,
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
  it('browse', async () => {
    await onPage(shop, profile, '/catalog', async (page) => {
      await page.getByRole('heading', { level: 1, name: 'Catalog' }).waitFor();
      await waitForStatus(page, '16 products');
      await expectAccessible(page, 'the catalog');

      await press(profile, page.getByRole('radio', { name: 'Shoes', exact: true }));
      await press(profile, page.getByRole('button', { name: 'Apply filters' }));
      await waitForPath(page, '/catalog?category=shoes');
      await waitForStatus(page, '4 products');
      await expectAccessible(page, 'the catalog filtered by shoes');

      await press(profile, page.getByRole('button', { name: 'Clear filters' }));
      await waitForStatus(page, '16 products');
      await press(profile, page.getByRole('link', { name: 'Next', exact: true }));
      await waitForPath(page, '/catalog?page=2');
      await page.getByRole('heading', { name: 'Products, page 2 of 2' }).waitFor();
      await expectAccessible(page, 'the second page of the catalog');

      await press(profile, page.getByRole('link', { name: 'Canvas sneakers' }));
      await waitForPath(page, '/product/canvas-sneakers');
      await page.getByRole('heading', { level: 1, name: 'Canvas sneakers' }).waitFor();
      await expectAccessible(page, 'a product');
    });
  });

  it('checks target size', async () => {
    await onPage(shop, profile, '/catalog', async (page) => {
      await waitForStatus(page, '16 products');

      // The rule of 2.5.8 ran and applied to the page's targets, so its 0 violations count.
      expect((await audit(page)).applied).toContain('target-size');
    });
  });
});
