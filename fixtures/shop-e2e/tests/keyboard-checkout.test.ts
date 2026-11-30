// Check out with the keyboard only: a submission with every field empty, with focus on the
// summary and a link of the summary to its field; the fields typed, the billing address apart
// with Space and the delivery chosen with an arrow; the order placed, with focus on its
// confirmation; and an order that the API refuses, after which focus stays on the button. On the
// desktop only (see keyboard-browse.test.ts). The values are placeholders.

import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectFocus, pressFor } from '../support/keyboard.ts';
import { DESKTOP, onPage, type Shop, startShop } from '../support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

/** Types the email and the shipping address, from the email field to the country. */
async function typeShipping(page: Page, label: string): Promise<void> {
  const step = (key: string, expected: string) => pressFor(page, key, expected, label);
  await page.keyboard.type('someone@example.com');
  await step('Tab', 'textbox "Full name"');
  await page.keyboard.type('Ana Test');
  await step('Tab', 'textbox "Street address"');
  await page.keyboard.type('1 Main Street');
  await step('Tab', 'textbox "City"');
  await page.keyboard.type('Dublin');
  await step('Tab', 'textbox "Postal code"');
  await page.keyboard.type('D02 X285');
  await step('Tab', 'combobox "Country"');
  // A closed list takes the first letters of an option's name.
  await page.keyboard.type('Ire');
  expect(await page.getByRole('combobox', { name: 'Country' }).first().inputValue()).toBe('IE');
}

/** From the page at load, through the skip link, to the email field. */
async function toEmail(page: Page, label: string): Promise<void> {
  const step = (key: string, expected: string) => pressFor(page, key, expected, label);
  await page.getByRole('heading', { name: 'Your order' }).waitFor();
  await step('Tab', 'link "Skip to main content"');
  await step('Enter', 'main');
  await step('Tab', 'textbox "Email"');
}

describe(DESKTOP.name, () => {
  it('checkout', async () => {
    await onPage(shop, DESKTOP, '/checkout?mock=cart', async (page) => {
      const step = (key: string, expected: string) => pressFor(page, key, expected, 'checkout');
      await toEmail(page, 'checkout');
      for (const stop of [
        'textbox "Full name"',
        'textbox "Street address"',
        'textbox "City"',
        'textbox "Postal code"',
        'combobox "Country"',
        'checkbox "Same as shipping address"',
        'radio "Standard, 2 to 4 working days: free"',
        'button "Place order"',
      ]) {
        await step('Tab', stop);
      }
      // With every field empty, focus moves to the summary's heading.
      await step('Enter', 'heading "There is a problem with 6 fields"');
      await step('Tab', 'link "Enter your email address."');
      // A link of the summary moves focus to its field and stays on the page.
      await step('Enter', 'textbox "Email"');
      expect(new URL(page.url()).pathname).toBe('/checkout');

      await typeShipping(page, 'checkout');
      await step('Tab', 'checkbox "Same as shipping address"');
      await step('Space', 'checkbox "Same as shipping address"');
      const billing = page.getByRole('group', { name: 'Billing address' });
      await billing.getByRole('textbox', { name: 'City' }).waitFor();
      await step('Tab', 'textbox "Full name"');
      expect(await billing.locator(':focus').count(), 'the billing address has focus').toBe(1);
      await step('Tab', 'textbox "Street address"');
      await step('Tab', 'textbox "City"');
      await step('Tab', 'textbox "Postal code"');
      await step('Tab', 'combobox "Country"');

      // The delivery options are radio buttons: one stop, and an arrow chooses.
      await step('Tab', 'radio "Standard, 2 to 4 working days: free"');
      await step('ArrowDown', 'radio "Express, the next working day: €9.00"');
      expect(await page.getByRole('radio', { name: /^Express/ }).isChecked()).toBe(true);

      await step('Tab', 'button "Place order"');
      // The order placed, focus moves to the confirmation's heading.
      await step('Enter', 'heading "Thank you for your order"');
      await page.getByText('Your order number is A-1042.').waitFor();
    });
  });

  it('checkout with an order that fails', async () => {
    await onPage(shop, DESKTOP, '/checkout?mock=order-error', async (page) => {
      const label = 'checkout with an order that fails';
      const step = (key: string, expected: string) => pressFor(page, key, expected, label);
      await toEmail(page, label);
      await typeShipping(page, label);
      await step('Tab', 'checkbox "Same as shipping address"');
      await step('Tab', 'radio "Standard, 2 to 4 working days: free"');
      await step('Tab', 'button "Place order"');

      // The alert says that the order did not go, and focus stays on the button to try again.
      await page.keyboard.press('Enter');
      await page.getByRole('alert').getByText('The order could not be sent. Try again.').waitFor();
      await expectFocus(page, 'button "Place order"', `${label}: after the alert`);
    });
  });
});
