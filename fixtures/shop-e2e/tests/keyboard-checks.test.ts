// The keyboard checks themselves, on small pages of their own rather than the app: what each one
// must see, and what it must let through, so that a check that sees nothing cannot pass the app.

import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectNotHidden, expectVisible, openReference } from '../support/keyboard.ts';
import { DESKTOP, type Shop, startShop } from '../support/shop.ts';

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

/** Opens `html` as a page of its own on the desktop, gives its first control focus with Tab. */
async function onProbe(html: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await shop.browser.newContext(DESKTOP.context);
  try {
    const page = await context.newPage();
    await page.goto(`data:text/html,${encodeURIComponent(html)}`);
    await page.keyboard.press('Tab');
    await use(page);
  } finally {
    await context.close();
  }
}

const BUTTON =
  '<button style="margin: 40px; padding: 8px 16px; font: 16px sans-serif">Pay</button>';
/** Waits for the probe's one button. */
const loaded = (page: Page) => page.getByRole('button', { name: 'Pay' }).waitFor();

const BAR = 'position: fixed; left: 0; right: 0; background: #fff;';

describe(DESKTOP.name, () => {
  it('sees a bar over the focused element that clicks pass through', async () => {
    const html = `${BUTTON}<div style="${BAR} top: 0; height: 120px; pointer-events: none"></div>`;
    await onProbe(html, async (page) => {
      await expect(expectNotHidden(page, 'a bar over Pay')).rejects.toThrow(
        'a bar over Pay: focus is hidden',
      );
    });
  });

  it('sees a bar over the focused element that clicks hit too', async () => {
    await onProbe(`${BUTTON}<div style="${BAR} top: 0; height: 120px"></div>`, async (page) => {
      await expect(expectNotHidden(page, 'a bar over Pay')).rejects.toThrow('focus is hidden');
    });
  });

  it('lets through a bar over half the element, and a layer beneath it', async () => {
    const html = [
      '<div style="position: absolute; inset: 0; background: #eee"></div>',
      `<div style="position: relative">${BUTTON}</div>`,
      `<div style="${BAR} top: 0; height: 60px; pointer-events: none"></div>`,
    ].join('');
    await onProbe(html, async (page) => {
      await expect(expectNotHidden(page, 'half a bar')).resolves.toBeUndefined();
    });
  });

  it('sees no focus on a button without an indicator, and any indicator as focus', async () => {
    const none = `<style>button:focus-visible { outline: none }</style>${BUTTON}`;
    await onProbe(none, async (page) => {
      const reference = await openReference(page, loaded);
      await expect(expectVisible(page, reference, 'no indicator')).rejects.toThrow(
        'no indicator: focus does not show on button "Pay"',
      );
    });
    const background = `<style>button:focus-visible { outline: none; background: #ffd }</style>${BUTTON}`;
    await onProbe(background, async (page) => {
      const reference = await openReference(page, loaded);
      await expect(expectVisible(page, reference, 'a background')).resolves.toBeUndefined();
    });
  });
});
