// Buy with the keyboard only: a size chosen in the listbox with the arrows, "Add to cart", the
// cart's dialog, where focus stays until Escape, a quantity stepped with an arrow and a line
// removed, with where focus lands after each key. On the desktop only (see
// keyboard-browse.test.ts).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

describe(DESKTOP.name, () => {
  it('buy', async () => {
    await onPage(shop, DESKTOP, '/product/linen-shirt?mock=cart', async (page) => {
      const step = (key: string, expected: string) => pressFor(page, key, expected, 'buy');
      await page.getByRole('heading', { level: 1, name: 'Linen shirt' }).waitFor();

      await step('Tab', 'link "Skip to main content"');
      await step('Enter', 'main');

      // The form's controls come in any order, and so do the dialog's links and each line of the
      // cart: a fix may reorder their markup to match what shows (see support/names.ts).
      const form = await tabThroughGroup(
        page,
        ['option "XS"', 'spinbutton "Quantity"', 'button "Add to cart"'],
        'buy',
      );
      // The listbox is one stop. The arrows move between sizes, and Space chooses one.
      await moveWithin(page, form, form.at(-1) ?? '', 'option "XS"', 'buy');
      await step('ArrowRight', 'option "S"');
      await step('ArrowRight', 'option "M"');
      await step('Space', 'option "M"');
      const size = page.getByRole('option', { name: 'M', exact: true });
      await expect.poll(() => size.getAttribute('aria-selected')).toBe('true');

      // The listbox now stops on the chosen size.
      const chosen = form.map((stop) => (stop === 'option "XS"' ? 'option "M"' : stop));
      await moveWithin(page, chosen, 'option "M"', 'button "Add to cart"', 'buy');
      // The dialog opens on its own route, with focus on its first button.
      await step('Enter', 'button "Close"');
      await waitForPath(page, '/cart/added');
      await page.getByRole('dialog', { name: 'Added to the cart' }).waitFor();

      // Focus goes round inside the dialog, both ways, and Escape leaves it for the cart.
      const links = await tabThroughGroup(
        page,
        ['link "Continue shopping"', 'link "Go to checkout"'],
        'buy',
      );
      await step('Tab', 'button "Close"');
      await step('Shift+Tab', links.at(-1) ?? '');
      await step('Escape', 'heading "Cart"');
      await waitForPath(page, '/cart');

      await tabThroughGroup(
        page,
        [
          'link "Linen shirt"',
          'spinbutton "Quantity of Linen shirt, size M"',
          'button "Remove Linen shirt, size M"',
        ],
        'buy',
      );
      const BOOTS = 'spinbutton "Quantity of Leather boots, size 42"';
      const REMOVE = 'button "Remove Leather boots, size 42"';
      const line = await tabThroughGroup(page, ['link "Leather boots"', BOOTS, REMOVE], 'buy');
      await moveWithin(page, line, line.at(-1) ?? '', BOOTS, 'buy');
      // An arrow steps the quantity, which applies at once; focus stays on the field.
      await step('ArrowUp', BOOTS);
      await waitForStatus(page, 'Quantity of Leather boots, size 42: 2. Subtotal: €386.00');

      // After a removal, focus moves to the quantity of the line that takes its place.
      await moveWithin(page, line, BOOTS, REMOVE, 'buy');
      await step('Enter', 'spinbutton "Quantity of Wool scarf"');
      await waitForStatus(page, 'Removed Leather boots, size 42. Subtotal: €128.00');
    });
  });
});
