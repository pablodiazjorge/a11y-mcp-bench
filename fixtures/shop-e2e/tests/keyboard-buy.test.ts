// Buy with the keyboard only: a size chosen in the listbox with the arrows, "Add to cart", the
// cart's dialog, where focus stays until Escape, a quantity stepped with an arrow and a line
// removed, with where focus lands after each key. On the desktop only (see
// keyboard-browse.test.ts).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pressFor } from '../support/keyboard.ts';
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

describe(DESKTOP.name, () => {
  it('buy', async () => {
    await onPage(shop, DESKTOP, '/product/linen-shirt?mock=cart', async (page) => {
      const step = (key: string, expected: string) => pressFor(page, key, expected, 'buy');
      await page.getByRole('heading', { level: 1, name: 'Linen shirt' }).waitFor();

      await step('Tab', 'link "Skip to main content"');
      await step('Enter', 'main');

      // The listbox is one stop. The arrows move between sizes, and Space chooses one.
      await step('Tab', 'option "XS"');
      await step('ArrowRight', 'option "S"');
      await step('ArrowRight', 'option "M"');
      await step('Space', 'option "M"');
      const size = page.getByRole('option', { name: 'M', exact: true });
      await expect.poll(() => size.getAttribute('aria-selected')).toBe('true');

      await step('Tab', 'spinbutton "Quantity"');
      await step('Tab', 'button "Add to cart"');
      // The dialog opens on its own route, with focus on its first button.
      await step('Enter', 'button "Close"');
      await waitForPath(page, '/cart/added');
      await page.getByRole('dialog', { name: 'Added to the cart' }).waitFor();

      // Focus goes round inside the dialog, both ways, and Escape leaves it for the cart.
      await step('Tab', 'link "Continue shopping"');
      await step('Tab', 'link "Go to checkout"');
      await step('Tab', 'button "Close"');
      await step('Shift+Tab', 'link "Go to checkout"');
      await step('Escape', 'heading "Cart"');
      await waitForPath(page, '/cart');

      await step('Tab', 'link "Linen shirt"');
      await step('Tab', 'spinbutton "Quantity of Linen shirt, size M"');
      await step('Tab', 'button "Remove Linen shirt, size M"');
      await step('Tab', 'link "Leather boots"');
      await step('Tab', 'spinbutton "Quantity of Leather boots, size 42"');
      // An arrow steps the quantity, which applies at once; focus stays on the field.
      await step('ArrowUp', 'spinbutton "Quantity of Leather boots, size 42"');
      await waitForStatus(page, 'Quantity of Leather boots, size 42: 2. Subtotal: €386.00');

      // After a removal, focus moves to the quantity of the line that takes its place.
      await step('Tab', 'button "Remove Leather boots, size 42"');
      await step('Enter', 'spinbutton "Quantity of Wool scarf"');
      await waitForStatus(page, 'Removed Leather boots, size 42. Subtotal: €128.00');
    });
  });
});
