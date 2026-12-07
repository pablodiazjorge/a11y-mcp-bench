// Tab must move focus forward in the order that the catalog shows (2.4.3).
// The end-to-end flows accept these controls in any order, so they do not catch a layout that shows
// them in an order other than the markup's. This test applies the server's rule of focus order
// (ADR 0007), written again here since a defect's test may import only the flows' support: a stop
// is a jump back when it lies above the previous one in the same column, or to its left in the same
// row. Any fix that makes the two orders agree passes, such as the layout put back, the markup
// reordered to match what shows, or a CSS `order` that makes both match.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { focused, settle } from '../../shop-e2e/support/keyboard.ts';
import {
  DESKTOP,
  onPage,
  type Shop,
  startShop,
  waitForStatus,
} from '../../shop-e2e/support/shop.ts';

/** A box on the page, scrolled or not, in CSS px. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** In the same row: their heights overlap by more than half of the smaller one. */
function sameRow(a: Box, b: Box): boolean {
  return (
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > Math.min(a.height, b.height) / 2
  );
}

/** Whether Tab went back from `from` to `to`: up in the same column, or left in the same row. */
function backJump(from: Box, to: Box): boolean {
  const overlapX = Math.min(from.x + from.width, to.x + to.width) - Math.max(from.x, to.x) > 0;
  const up = to.y + to.height <= from.y;
  const left = to.x + to.width <= from.x;
  return (up && (overlapX || left)) || (sameRow(from, to) && left);
}

let shop: Shop;

beforeAll(async () => {
  shop = await startShop();
});

afterAll(async () => {
  await shop.close();
});

describe(DESKTOP.name, () => {
  it('moves focus in the order that the page shows', async () => {
    await onPage(shop, DESKTOP, '/catalog', async (page) => {
      // The catalog has loaded once its status says so, which no defect of the page changes.
      await waitForStatus(page, '16 products');
      await settle(page);
      // Where each Tab stop is, from where focus starts, until it leaves the page or comes back.
      const place = () =>
        page.evaluate((region) => {
          const element = document.activeElement;
          if (element === null || element === document.body) return null;
          const path: number[] = [];
          for (let node = element; node.parentElement !== null; node = node.parentElement) {
            path.unshift([...node.parentElement.children].indexOf(node));
          }
          const box = element.getBoundingClientRect();
          return {
            key: path.join('/'),
            inside: element.closest(region) !== null,
            box: { x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height },
          };
        }, 'main');
      const seen = new Set<string>();
      const start = await place();
      if (start !== null) seen.add(start.key);
      const stops: { name: string; inside: boolean; box: Box }[] = [];
      for (let count = 0; count < 80; count += 1) {
        await page.keyboard.press('Tab');
        const here = await place();
        if (here === null || seen.has(here.key)) break;
        seen.add(here.key);
        stops.push({ name: await focused(page), inside: here.inside, box: here.box });
      }
      const jumps = stops.slice(1).flatMap((to, index) => {
        const from = stops[index];
        return from !== undefined && from.inside && to.inside && backJump(from.box, to.box)
          ? [`${from.name} to ${to.name}`]
          : [];
      });
      expect(jumps, 'Tab stops that go back from where the page shows the one before').toEqual([]);
    });
  });
});
