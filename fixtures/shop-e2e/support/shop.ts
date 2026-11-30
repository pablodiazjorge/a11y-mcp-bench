// What every flow needs: the app served from its build, Chromium with a desktop or a phone profile,
// and axe-core run on the page at each state. The suite runs against any copy of the app:
// `SHOP_URL` names an app that is already served, such as an agent's copy that the grading serves,
// and `SHOP_BUILD` a build folder to serve, by its absolute path, since npm runs the suite from
// this folder, where a relative path would be read; with neither, it serves the repository's own
// build, which `npm run build --workspace shop` writes.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type * as Axe from 'axe-core';
import {
  type Browser,
  type BrowserContextOptions,
  chromium,
  devices,
  type Locator,
  type Page,
} from 'playwright-core';
import { expect } from 'vitest';
import { serveStatic, type StaticServer } from '../../../scripts/static-server.ts';

declare global {
  interface Window {
    axe: typeof Axe;
  }
}

/** The build of the repository's app, when no other is named. */
const DEFAULT_BUILD = fileURLToPath(new URL('../../shop/dist/shop/browser/', import.meta.url));

const AXE_SOURCE = readFileSync(
  createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
  'utf8',
);

/**
 * The rules that each state passes: every axe-core rule tagged WCAG 2.x A or AA, a wider set than
 * the server runs for its twelve criteria, so that the reference app is clean beyond them too.
 */
const AXE_OPTIONS: Axe.RunOptions = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  // On by name too, so that a change of its tags in axe-core cannot leave 2.5.8 out.
  rules: { 'target-size': { enabled: true } },
};

/**
 * A way to use the app: a desktop with a mouse, or a phone with a touch screen. Both, because the
 * layout, the targets and the way to activate a control change between them, and a defect can
 * show on one only.
 */
export interface Profile {
  readonly name: 'desktop' | 'mobile';
  readonly context: BrowserContextOptions;
}

/** A phone that Playwright describes, with its viewport, touch screen and user agent. */
const PHONE = devices['Pixel 7'];
if (PHONE === undefined) throw new Error('playwright-core describes no Pixel 7');

/** A desktop screen, with a mouse or a keyboard. */
export const DESKTOP: Profile = {
  name: 'desktop',
  context: { viewport: { width: 1280, height: 800 } },
};

export const PROFILES: readonly Profile[] = [DESKTOP, { name: 'mobile', context: PHONE }];

/** The app, served, and Chromium; `close` stops both. */
export interface Shop {
  readonly origin: string;
  readonly browser: Browser;
  close(): Promise<void>;
}

export async function startShop(): Promise<Shop> {
  const named = process.env.SHOP_URL;
  const server: StaticServer | null =
    named === undefined ? await serveStatic(process.env.SHOP_BUILD ?? DEFAULT_BUILD) : null;
  // In its sandbox, as the server runs it (ADR 0008).
  const browser = await chromium.launch({ chromiumSandbox: true });
  return {
    origin: named?.replace(/\/$/, '') ?? server?.origin ?? '',
    browser,
    close: async () => {
      await browser.close();
      await server?.close();
    },
  };
}

/**
 * Runs `use` on a page in a fresh context of `profile`, at `path` of the app, and closes the
 * context after it, whatever happens.
 */
export async function onPage(
  shop: Shop,
  profile: Profile,
  path: string,
  use: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await shop.browser.newContext(profile.context);
  try {
    // Below the test's own timeout, so that a missing element fails with its locator.
    context.setDefaultTimeout(10_000);
    const page = await context.newPage();
    await page.goto(`${shop.origin}${path}`);
    await use(page);
  } finally {
    await context.close();
  }
}

/** Activates a control as the profile does: a click with the mouse, or a tap on a phone. */
export async function press(profile: Profile, target: Locator): Promise<void> {
  if (profile.context.hasTouch === true) await target.tap();
  else await target.click();
}

/** Waits until the page's path and query string are `expected`. */
export async function waitForPath(page: Page, expected: string): Promise<void> {
  await page.waitForURL((url) => `${url.pathname}${url.search}` === expected);
}

/** Waits until the shell's status region says `text`. */
export async function waitForStatus(page: Page, text: string): Promise<void> {
  await expect
    .poll(async () => (await page.getByRole('status').textContent())?.trim(), { timeout: 10_000 })
    .toBe(text);
}

/** The result of axe-core on a page: its violations, and the rules that applied to something. */
export interface Audit {
  readonly violations: readonly string[];
  readonly applied: readonly string[];
}

/**
 * Runs axe-core on the page as it is now. axe-core runs in the page's own world, where the page
 * could change it, unlike the server's isolated world: these tests run on the repository's own
 * app, which does not.
 */
export async function audit(page: Page): Promise<Audit> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (options) => {
    const result = await window.axe.run(document, options);
    return {
      violations: result.violations.flatMap((rule) =>
        rule.nodes.map((node) => `${rule.id}: ${node.target.join(' ')}`),
      ),
      applied: [...result.passes, ...result.violations].map((rule) => rule.id),
    };
  }, AXE_OPTIONS);
}

/** Expects no violation of axe-core in `state`, which the failure names. */
export async function expectAccessible(page: Page, state: string): Promise<void> {
  const { violations } = await audit(page);
  expect(violations, `axe-core in ${state}`).toEqual([]);
}
