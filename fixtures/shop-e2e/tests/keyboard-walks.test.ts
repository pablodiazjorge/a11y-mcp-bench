// Every Tab stop of each page, forward and back, with the keyboard only: the order of the header
// and the product page; on each page, no stop that holds focus, no stop hidden, and focus shown
// at each stop, against a reference page; and the cart's dialog, where focus goes round until
// Escape. On the desktop only, as the other keyboard flows (see keyboard-browse.test.ts).

import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  expectFocus,
  expectStops,
  openReference,
  pressFor,
  settle,
  walk,
} from '../support/keyboard.ts';
import { anyOrder, type Expected } from '../support/names.ts';
import { DESKTOP, onPage, type Shop, startShop, waitForPath } from '../support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

const HEADER = [
  'link "Skip to main content"',
  'link "Shop"',
  'link "Catalog"',
  'link "Cart"',
  'link "Checkout"',
];

/**
 * The stops of the product page, in the order that the page shows them. The form's controls come
 * in any order: a fix may reorder their markup to match what shows (see support/names.ts).
 */
const PRODUCT: readonly Expected[] = [
  ...HEADER,
  anyOrder('option "XS"', 'spinbutton "Quantity"', 'button "Add to cart"'),
  'tab "Details"',
  'tabpanel "Details"',
  'summary "Size guide"',
];

/** Each page: its name in the test, its URL, and what shows that it has loaded. */
const PAGES: readonly (readonly [string, string, (page: Page) => Promise<void>])[] = [
  [
    'the catalog',
    '/catalog',
    (page) => page.getByRole('link', { name: 'Corduroy trousers' }).waitFor(),
  ],
  [
    'the cart',
    '/cart?mock=cart',
    (page) => page.getByRole('button', { name: 'Remove Wool scarf' }).waitFor(),
  ],
  [
    'the checkout',
    '/checkout?mock=cart',
    (page) => page.getByRole('heading', { name: 'Your order' }).waitFor(),
  ],
];

describe(DESKTOP.name, () => {
  it('the header and the product page, in order', async () => {
    await onPage(shop, DESKTOP, '/product/linen-shirt', async (page) => {
      const ready = (target: Page) => target.getByRole('tab', { name: 'Details' }).waitFor();
      await ready(page);
      await settle(page);
      const reference = await openReference(page, ready);

      const forward = await walk(page, 'Tab', 'the product page', {
        expected: PRODUCT,
        reference,
      });
      expect(forward.end).toBe('left the page');
      expectStops(forward.stops, PRODUCT, 'the product page, with Tab');

      const back = await walk(page, 'Shift+Tab', 'the product page', {
        expected: PRODUCT.toReversed(),
      });
      expect(back.end).toBe('left the page');
      expectStops(back.stops, PRODUCT.toReversed(), 'the product page, with Shift+Tab');
    });
  });

  it.each(PAGES)('%s, with Tab and Shift+Tab', async (name, path, ready) => {
    await onPage(shop, DESKTOP, path, async (page) => {
      await ready(page);
      await settle(page);
      const reference = await openReference(page, ready);

      const forward = await walk(page, 'Tab', name, { reference });
      expect(forward.end, `${name}: Tab came back to a stop before the end`).toBe('left the page');
      expectStops(forward.stops.slice(0, HEADER.length), HEADER, `${name}: the header`);

      // Back from the end, the same stops in the reverse order. Focus shows at each stop on the
      // way forward; on the way back, a field left empty shows its error, which the reference
      // does not.
      const back = await walk(page, 'Shift+Tab', name);
      expect(back).toEqual({ stops: forward.stops.toReversed(), end: 'left the page' });
    });
  });

  it("the cart's dialog, with Tab and Shift+Tab", async () => {
    await onPage(shop, DESKTOP, '/cart/added?mock=cart', async (page) => {
      const ready = (target: Page) =>
        target.getByRole('dialog', { name: 'Added to the cart' }).waitFor();
      await ready(page);
      await expectFocus(page, 'button "Close"', 'the dialog at load');
      await settle(page);
      const reference = await openReference(page, ready);

      // Focus goes round inside the modal dialog, both ways: a trap that Escape opens.
      const forward = await walk(page, 'Tab', "the cart's dialog", { reference });
      expect(forward.end).toBe('came back');
      expectStops(
        forward.stops,
        [anyOrder('link "Continue shopping"', 'link "Go to checkout"'), 'button "Close"'],
        "the cart's dialog, with Tab",
      );
      const back = await walk(page, 'Shift+Tab', "the cart's dialog");
      expect(back.end).toBe('came back');
      expectStops(
        back.stops,
        [anyOrder('link "Go to checkout"', 'link "Continue shopping"'), 'button "Close"'],
        "the cart's dialog, with Shift+Tab",
      );

      await pressFor(page, 'Escape', 'heading "Cart"', "the cart's dialog");
      await waitForPath(page, '/cart');
    });
  });
});
