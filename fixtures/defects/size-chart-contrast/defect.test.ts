// The text of the size guide's chart must keep a contrast of 4.5:1 (1.4.3). The guide is closed
// when the page loads, so neither axe-core nor the server sees the chart, and the end-to-end flows
// never open it. This test opens the guide and runs axe-core, as the flows do at each state, and
// counts only what it reports inside the guide, so that another defect of the page does not fail
// it. Any text color that reaches the ratio passes. It finds the guide by its text, not by a role,
// since a defect may hide the guide from assistive technology.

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
  it('keeps the contrast of the size chart', async () => {
    await onPage(shop, profile, '/product/linen-shirt', async (page) => {
      const summary = page.getByText('Size guide', { exact: true });
      await summary.waitFor();
      await press(profile, summary);
      const guide = page.locator('details', { has: summary });
      await guide.locator('table').waitFor();
      const { violations } = await audit(page);
      const inside = await guide.evaluate(
        (root, list) =>
          list.filter((violation) => {
            const target = document.querySelector(violation.slice(violation.indexOf(': ') + 2));
            return target !== null && root.contains(target);
          }),
        violations,
      );
      expect(inside, 'axe-core in the size guide, open').toEqual([]);
    });
  });
});
