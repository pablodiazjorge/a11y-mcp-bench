// The text of the product's Care and Delivery tabs must keep a contrast of 4.5:1 (1.4.3). Those
// tabs show only once chosen, so neither axe-core nor the server sees their text when the page
// loads, and the end-to-end flows never choose them. This test chooses each tab and runs axe-core,
// as the flows do at each state, and counts only what it reports inside the tab's panel, so that
// another defect of the page does not fail it. Any text color that reaches the ratio passes.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  audit,
  onPage,
  press,
  PROFILES,
  type Shop,
  startShop,
} from '../../shop-e2e/support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

describe.each(PROFILES)('$name', (profile) => {
  it('keeps the contrast of the text of the Care and Delivery tabs', async () => {
    await onPage(shop, profile, '/product/linen-shirt', async (page) => {
      const found: string[] = [];
      for (const name of ['Care', 'Delivery and returns']) {
        await press(profile, page.getByRole('tab', { name }));
        const panel = page.getByRole('tabpanel', { name });
        // The panel's content comes once its tab is chosen: any text in it shows that it has.
        await panel.getByText(/\S/).first().waitFor();
        const { violations } = await audit(page);
        const inside = await panel.evaluate(
          (root, list) =>
            list.filter((violation) => {
              const target = document.querySelector(violation.slice(violation.indexOf(': ') + 2));
              return target !== null && root.contains(target);
            }),
          violations,
        );
        found.push(...inside.map((violation) => `${name}: ${violation}`));
      }
      expect(found, 'axe-core in the Care and Delivery tabs').toEqual([]);
    });
  });
});
