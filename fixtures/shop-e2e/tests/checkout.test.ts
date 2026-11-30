// Checkout: a submission with every field empty and its summary, the fields fixed, the billing
// address apart, the order placed and its confirmation, and an order that the API refuses
// (`?mock=order-error`), with axe-core at each state. The values are placeholders.

import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  expectAccessible,
  onPage,
  press,
  type Profile,
  PROFILES,
  type Shop,
  startShop,
} from '../support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

/** Fills the email and the shipping address with good values. */
async function fillShipping(page: Page): Promise<void> {
  await page.getByLabel('Email', { exact: true }).fill('someone@example.com');
  const shipping = page.getByRole('group', { name: 'Shipping address' });
  await shipping.getByLabel('Full name', { exact: true }).fill('Ana Test');
  await shipping.getByLabel('Street address', { exact: true }).fill('1 Main Street');
  await shipping.getByLabel('City', { exact: true }).fill('Dublin');
  await shipping.getByLabel('Postal code', { exact: true }).fill('D02 X285');
  await shipping.getByLabel('Country', { exact: true }).selectOption('IE');
}

async function placeOrder(profile: Profile, page: Page): Promise<void> {
  await press(profile, page.getByRole('button', { name: 'Place order' }));
}

describe.each(PROFILES)('$name', (profile) => {
  it('checkout', async () => {
    await onPage(shop, profile, '/checkout?mock=cart', async (page) => {
      await page.getByRole('heading', { name: 'Your order' }).waitFor();
      await expectAccessible(page, 'the checkout form');

      await placeOrder(profile, page);
      await page.getByRole('heading', { name: 'There is a problem with 6 fields' }).waitFor();
      await expectAccessible(page, 'the summary of errors');

      await fillShipping(page);
      await press(profile, page.getByRole('checkbox', { name: 'Same as shipping address' }));
      const billing = page.getByRole('group', { name: 'Billing address' });
      await billing.getByLabel('City', { exact: true }).waitFor();
      await expectAccessible(page, 'the form filled, with a billing address apart');

      await placeOrder(profile, page);
      await page.getByRole('heading', { name: 'Thank you for your order' }).waitFor();
      await page.getByText('Your order number is A-1042.').waitFor();
      await expectAccessible(page, 'the confirmation');
    });
  });

  it('checkout with an order that fails', async () => {
    await onPage(shop, profile, '/checkout?mock=order-error', async (page) => {
      await page.getByRole('heading', { name: 'Your order' }).waitFor();
      await fillShipping(page);

      await placeOrder(profile, page);
      await page.getByRole('alert').getByText('The order could not be sent. Try again.').waitFor();
      await expectAccessible(page, 'an order that could not be sent');
    });
  });
});
