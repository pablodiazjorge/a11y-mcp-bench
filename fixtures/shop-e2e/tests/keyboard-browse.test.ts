// Browse with the keyboard only: the skip link, the filters and their submit, the pagination and
// a product. Each key that moves focus is followed by where focus is and a check that nothing
// hides it; the walks in keyboard-walks.test.ts check that focus shows.
//
// On the desktop only. The app has no breakpoint that changes its controls or their order (its
// one media query is for reduced motion), and the phone's profile adds touch, which the mouse
// flows cover, not keys.

import { afterAll, beforeAll, describe, it } from 'vitest';
import { moveWithin, pressFor, tabThroughGroup } from '../support/keyboard.ts';
import {
  DESKTOP,
  onPage,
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

/** The products of the catalog's first page, in the order that it shows them. */
const FIRST_PAGE = [
  'Linen shirt',
  'Oxford shirt',
  'Striped T-shirt',
  'Merino sweater',
  'Chino trousers',
  'Wide-leg jeans',
  'Drawstring shorts',
  'Corduroy trousers',
];

describe(DESKTOP.name, () => {
  it('browse', async () => {
    await onPage(shop, DESKTOP, '/catalog', async (page) => {
      const step = (key: string, expected: string) => pressFor(page, key, expected, 'browse');
      await waitForStatus(page, '16 products');

      await step('Tab', 'link "Skip to main content"');
      await step('Enter', 'main');

      // The category is a group of radio buttons: one stop, and the arrows choose.
      await step('Tab', 'radio "All"');
      await step('ArrowDown', 'radio "Tops"');
      await step('ArrowDown', 'radio "Bottoms"');
      await step('ArrowDown', 'radio "Shoes"');
      await step('Tab', 'combobox "Size"');
      await step('Tab', 'spinbutton "Maximum price, in euros"');
      await step('Tab', 'searchbox "Keyword"');
      // The two buttons come in any order: a fix may reorder their markup to match what shows
      // (see support/names.ts).
      const APPLY = 'button "Apply filters"';
      const CLEAR = 'button "Clear filters"';
      const buttons = await tabThroughGroup(page, [APPLY, CLEAR], 'browse');
      await moveWithin(page, buttons, buttons.at(-1) ?? APPLY, APPLY, 'browse');
      // The filters apply in the URL, and focus stays on the button.
      await step('Enter', APPLY);
      await waitForPath(page, '/catalog?category=shoes');
      await waitForStatus(page, '4 products');

      await moveWithin(page, buttons, APPLY, CLEAR, 'browse');
      await step('Enter', CLEAR);
      await waitForPath(page, '/catalog');
      await waitForStatus(page, '16 products');
      // On to the group's last button, so that Tab leaves the group.
      await moveWithin(page, buttons, CLEAR, buttons.at(-1) ?? CLEAR, 'browse');

      for (const name of FIRST_PAGE) await step('Tab', `link "${name}"`);
      await step('Tab', 'link "Page 1"');
      await step('Tab', 'link "Page 2"');
      await step('Tab', 'link "Next"');
      // A link of the pagination moves focus to the heading of the results.
      await step('Enter', 'heading "Products, page 2 of 2"');
      await waitForPath(page, '/catalog?page=2');

      await step('Tab', 'link "Canvas sneakers"');
      await step('Enter', 'heading "Canvas sneakers"');
      await waitForPath(page, '/product/canvas-sneakers');
    });
  });
});
