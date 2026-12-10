// What the keyboard flows share: where focus is, by role and accessible name, compared as
// `names.ts` says; whether something hides it; whether it shows; and a walk with Tab or Shift+Tab
// over every stop of a page. Only keys move focus in the page under test. A visibility check
// compares it with a reference page, the same URL opened beside it, which never receives a key. A
// page apart, not a capture taken before the first key: the page under test scrolls and changes
// as the flow goes on, while the reference can scroll each element to the same place, still
// without focus.

import type { Page } from 'playwright-core';
import { assert, expect } from 'vitest';
import { type Expected, matchesStop, matchesStops, stopChecker } from './names.ts';

/** What a failed comparison says it wanted, besides the stop itself. */
const RULE = 'the same role, and a name that contains the expected one';

/**
 * How far around the focused element an indicator may be drawn and still count, in CSS px. The
 * same as the server's check of 2.4.7 (ADR 0007).
 */
const MARGIN = 12;
/**
 * How much a channel of a pixel must change, out of 255, to count as a changed pixel. The same as
 * the server's check of 2.4.7 (ADR 0007).
 */
const CHANGE = 10;
/**
 * How many changed pixels show focus. The same as the server's check of 2.4.7 (ADR 0007): one.
 * How well the indicator contrasts is a question of 1.4.11, not of 2.4.7, and is not checked.
 */
const CHANGED_PIXELS = 1;

/**
 * Reads one line of Playwright's aria snapshot, such as `- link "Shop":`, as `link "Shop"`. YAML
 * quotes the whole line when the name holds ": ", as a delivery option's does.
 */
function described(line: string): string | null {
  let entry = line.replace(/^- /, '');
  const quoted = /^'((?:[^']|'')*)'/.exec(entry);
  if (quoted?.[1] !== undefined) entry = quoted[1].replaceAll("''", "'");
  const match = /^([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/.exec(entry);
  if (match?.[1] === undefined || match[1] === 'text') return null;
  return match[2] === undefined
    ? match[1]
    : `${match[1]} "${JSON.parse(`"${match[2]}"`) as string}"`;
}

/**
 * Where focus is: the focused element's role and accessible name, such as `link "Shop"`, or
 * `nothing` when no element has focus.
 */
export async function focused(page: Page): Promise<string> {
  const target = page.locator(':focus');
  if ((await target.count()) === 0) return 'nothing';
  const line = (await target.ariaSnapshot()).split('\n')[0] ?? '';
  // An element with no role in the snapshot, such as `summary`, goes by its tag and its text.
  return (
    described(line) ??
    target.evaluate(
      (element) =>
        `${element.tagName.toLowerCase()} ${JSON.stringify(element.textContent.trim().replace(/\s+/g, ' '))}`,
    )
  );
}

/**
 * Waits until the focused element's box and the scroll stay the same for three frames in a row,
 * at most 60 frames, about a second. The browser scrolls a newly focused element into view at a later frame, and
 * the page may move it after that, as an error shown under the field just left does. Judging
 * once it stays put makes the verdict depend on the page, not on how fast the machine draws.
 */
async function settleFocus(page: Page): Promise<void> {
  await page.evaluate(async () => {
    let last = '';
    let same = 0;
    for (let frame = 0; frame < 60 && same < 3; frame += 1) {
      await new Promise((done) => requestAnimationFrame(done));
      const box = document.activeElement?.getBoundingClientRect();
      const now = `${String(box?.x)},${String(box?.y)},${String(box?.width)},${String(box?.height)},${String(scrollX)},${String(scrollY)}`;
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });
}

/**
 * Expects the focused element in sight once the page stays put: some part of it in the viewport,
 * since 2.4.11 asks only that it not be entirely hidden, and nothing that hides it entirely: at
 * least one point of a grid of 5 by 5 over its part in the viewport, with a line of points near
 * each edge, hits the element or something inside it, and no painting layer covers that part. The
 * two fail with their own messages, since each points to a different fix: content over the
 * element, or a scroll that left it off screen.
 *
 * The layers are the elements positioned `fixed`, `sticky` or `absolute` that paint, other than
 * the element, what it holds and what holds it, and that no point shows beneath it. Together,
 * their rectangles must cover every point of a grid of 10 by 10 over the element's part in the
 * viewport, with a line of points near each edge. They catch what the points pass through, as a
 * bar with `pointer-events: none`. Both grids are those of the server's check of 2.4.11 (ADRs 0007
 * and 0013): the points on the outermost whole line of pixels at each edge see a strip of the
 * element that shows along an edge.
 */
export async function expectNotHidden(page: Page, step: string): Promise<void> {
  await settleFocus(page);
  const seen = await page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return { inView: true, cover: null };
    const box = element.getBoundingClientRect();
    // The viewport as the server reads it, so that both clip the element at the same place.
    const viewport = window.visualViewport ?? { width: innerWidth, height: innerHeight };
    const left = Math.max(box.left, 0);
    const top = Math.max(box.top, 0);
    const right = Math.min(box.right, viewport.width);
    const bottom = Math.min(box.bottom, viewport.height);
    if (right <= left || bottom <= top) return { inView: false, cover: null };
    const own = (node: Element) =>
      node === element || element.contains(node) || node.contains(element);
    const name = (node: Element) =>
      `${node.tagName.toLowerCase()}.${node.getAttribute('class') ?? ''}`;
    // The points of a grid along one side: `count` at the centers of equal steps, and one on the
    // outermost whole line of pixels at each edge, as the server puts them (`gridLine` in its core,
    // whose tests check that this copy has the same body).
    const gridLine = (start: number, end: number, count: number) => {
      const size = end - start;
      const steps = Array.from(
        { length: count },
        (_, index) => start + (size * (index + 0.5)) / count,
      );
      const middle = start + size / 2;
      const first = Math.ceil(start);
      const last = Math.floor(end) - 1;
      return first <= last ? [first, ...steps, last] : [middle, ...steps, middle];
    };

    // The points: the element on top at one of them is enough. What a point shows beneath the
    // element, such as a positioned background, is no layer over it.
    let shown = false;
    let over = '';
    const beneath = new Set<Element>();
    for (const x of gridLine(left, right, 5)) {
      for (const y of gridLine(top, bottom, 5)) {
        const stack = document.elementsFromPoint(x, y);
        const at = stack.findIndex(own);
        if (at >= 0) for (const node of stack.slice(at + 1)) beneath.add(node);
        const first = stack[0];
        if (first !== undefined && own(first)) shown = true;
        else if (first !== undefined && over === '') over = `under ${name(first)}`;
      }
    }
    if (!shown) return { inView: true, cover: over };

    // The layers, which a point can pass through.
    const transparent = (color: string) =>
      color === 'transparent' || /,\s*0(?:\.0*)?\)$|\/\s*0(?:\.0*)?%?\)$/.test(color);
    const drawsBox = (style: CSSStyleDeclaration) =>
      !transparent(style.backgroundColor) ||
      style.backgroundImage !== 'none' ||
      style.boxShadow !== 'none' ||
      ['top', 'right', 'bottom', 'left'].some(
        (side) =>
          Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
          style.getPropertyValue(`border-${side}-style`) !== 'none',
      );
    const paints = (node: Element, style: CSSStyleDeclaration) => {
      for (let at: Element | null = node; at !== null; at = at.parentElement) {
        if (Number.parseFloat(getComputedStyle(at).opacity) === 0) return false;
      }
      if (style.visibility === 'hidden') return false;
      if (/^(img|video|canvas|svg|input|textarea|select|button|iframe)$/.test(node.localName)) {
        return true;
      }
      if (drawsBox(style)) return true;
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim() !== '')
          return true;
      }
      return ['::before', '::after'].some((pseudo) => {
        const generated = getComputedStyle(node, pseudo);
        if (generated.content === 'none' || generated.content === 'normal') return false;
        return generated.content !== '""' || drawsBox(generated);
      });
    };
    const layers: { box: DOMRect; name: string }[] = [];
    for (const node of document.querySelectorAll('*')) {
      if (own(node) || beneath.has(node)) continue;
      const style = getComputedStyle(node);
      if (!['fixed', 'sticky', 'absolute'].includes(style.position)) continue;
      const layer = node.getBoundingClientRect();
      const reaches =
        layer.right > left && layer.left < right && layer.bottom > top && layer.top < bottom;
      if (reaches && paints(node, style)) layers.push({ box: layer, name: name(node) });
    }
    let covered = 0;
    let first = '';
    const columns = gridLine(left, right, 10);
    const rows = gridLine(top, bottom, 10);
    for (const x of columns) {
      for (const y of rows) {
        const on = layers.find(
          ({ box: layer }) =>
            x >= layer.left && x < layer.right && y >= layer.top && y < layer.bottom,
        );
        if (on !== undefined) {
          covered += 1;
          first ||= on.name;
        }
      }
    }
    return {
      inView: true,
      cover: covered === columns.length * rows.length ? `under ${first}` : null,
    };
  });
  expect(seen.inView, `${step}: the focused element has left the viewport`).toBe(true);
  expect(seen.cover, `${step}: focus is hidden`).toBeNull();
}

/**
 * Expects focus on `expected` after `step` (see `names.ts`), and not hidden. It waits up to 5 s
 * for focus that code moves.
 */
export async function expectFocus(page: Page, expected: string, step: string): Promise<void> {
  let found = await focused(page);
  for (const started = Date.now(); !matchesStop(found, expected) && Date.now() - started < 5_000;) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    found = await focused(page);
  }
  if (!matchesStop(found, expected)) {
    assert.fail(`${step}: focus is on ${found}, not on ${expected} (${RULE})`);
  }
  await expectNotHidden(page, step);
}

/**
 * Expects the stops of a walk to be `expected`, in the same number and order, a group of
 * `anyOrder` in any order (see `names.ts`).
 */
export function expectStops(
  found: readonly string[],
  expected: readonly Expected[],
  label: string,
): void {
  if (!matchesStops(found, expected)) {
    assert.fail(
      `${label}: the stops are ${JSON.stringify(found)}, not ${JSON.stringify(expected)} (${RULE}, stop by stop)`,
    );
  }
}

/** Presses `key` and expects focus on `expected` after it. */
export async function pressFor(
  page: Page,
  key: string,
  expected: string,
  label: string,
): Promise<void> {
  await page.keyboard.press(key);
  await expectFocus(page, expected, `${label}: ${key} to ${expected}`);
}

/**
 * Presses Tab once for each stop of `group` and expects focus on each of them once, in any order:
 * where a fix may reorder the markup of a few controls to match what shows (see `names.ts`).
 * Resolves with the group's stops in the order that focus met them, for `moveWithin`.
 */
export async function tabThroughGroup(
  page: Page,
  group: readonly string[],
  label: string,
): Promise<string[]> {
  const left = [...group];
  const met: string[] = [];
  // Each press meets one stop of the group, or fails.
  while (left.length > 0) {
    await page.keyboard.press('Tab');
    const step = `${label}: Tab to one of ${left.join(', ')}`;
    let found = await focused(page);
    const unmet = () => left.findIndex((stop) => matchesStop(found, stop));
    for (const started = Date.now(); unmet() === -1 && Date.now() - started < 5_000;) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      found = await focused(page);
    }
    const index = unmet();
    if (index === -1) {
      assert.fail(`${step}: focus is on ${found}, not on any of them, which come in any order`);
    }
    met.push(...left.splice(index, 1));
    await expectNotHidden(page, step);
  }
  return met;
}

/**
 * Moves focus from `from` to `to` among `order`, the stops of a group in the order that
 * `tabThroughGroup` met them, with Tab or Shift+Tab, and expects focus on each stop on the way.
 */
export async function moveWithin(
  page: Page,
  order: readonly string[],
  from: string,
  to: string,
  label: string,
): Promise<void> {
  const start = order.indexOf(from);
  const end = order.indexOf(to);
  if (start === -1 || end === -1) throw new Error(`${label}: ${from} or ${to} is not in the group`);
  const key = end > start ? 'Tab' : 'Shift+Tab';
  for (let index = start; index !== end;) {
    index += end > start ? 1 : -1;
    await pressFor(page, key, order[index] ?? '', label);
  }
}

/** Waits until the page's images and fonts are loaded, so that two pages paint the same. */
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      document.fonts.status === 'loaded' && [...document.images].every((image) => image.complete),
  );
}

/** The page under test as it was before any key, and a blank page that compares images. */
export interface Reference {
  readonly page: Page;
  readonly canvas: Page;
}

/**
 * Opens the URL of `page` again beside it, in the same profile, waits with `ready` and leaves
 * nothing focused there, as the dialog's own code focuses its first button. The reference
 * receives no key: it shows each element without focus.
 */
export async function openReference(
  page: Page,
  ready: (page: Page) => Promise<void>,
): Promise<Reference> {
  const reference = await page.context().newPage();
  await reference.goto(page.url());
  await ready(reference);
  await settle(reference);
  await reference.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await expect
    .poll(() => reference.evaluate(() => document.activeElement === document.body))
    .toBe(true);
  return { page: reference, canvas: await page.context().newPage() };
}

/** How many pixels of two PNG images of the same size differ by more than `CHANGE`. */
async function changedPixels(canvas: Page, first: Buffer, second: Buffer): Promise<number> {
  return canvas.evaluate(
    async ({ images, change }) => {
      const pixels = async (base64: string): Promise<Uint8ClampedArray> => {
        const response = await fetch(`data:image/png;base64,${base64}`);
        const bitmap = await createImageBitmap(await response.blob());
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        if (context === null) throw new Error('no 2D context to read the image');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const [one, two] = await Promise.all(images.map(pixels));
      if (one === undefined || one.length !== two?.length) {
        throw new Error('the two images differ in size');
      }
      let count = 0;
      for (let index = 0; index < one.length; index += 4) {
        for (let channel = 0; channel < 3; channel += 1) {
          if (Math.abs((one[index + channel] ?? 0) - (two[index + channel] ?? 0)) > change) {
            count += 1;
            break;
          }
        }
      }
      return count;
    },
    { images: [first.toString('base64'), second.toString('base64')], change: CHANGE },
  );
}

/**
 * Expects the focused element to look different from itself without focus (2.4.7): its box plus
 * `MARGIN`, here and in the reference, where the same element is scrolled to the same place.
 * Both captures come from the same run, so no stored image and no other machine is involved.
 *
 * Changed pixels count whatever caused them, so a page that has changed since load, as when an
 * error shows, would pass whatever its focus; the walks check visibility only where the page is
 * still as it loaded. Selected text counts as a change, as Understanding 2.4.7 allows: Tab selects
 * the value of a field. The text cursor, which it allows too, is hidden in the captures, so an
 * empty field whose only indicator is the cursor fails.
 */
export async function expectVisible(page: Page, reference: Reference, step: string): Promise<void> {
  await settleFocus(page);
  const here = await page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return null;
    // The element's place in the tree, the same in the reference while the page has not changed.
    const path: number[] = [];
    for (let node = element; node.parentElement !== null; node = node.parentElement) {
      path.unshift([...node.parentElement.children].indexOf(node));
    }
    const box = element.getBoundingClientRect();
    return {
      path,
      tag: element.tagName,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      viewWidth: innerWidth,
      viewHeight: innerHeight,
    };
  });
  if (here === null) throw new Error(`${step}: nothing has focus`);
  const there = await reference.page.evaluate((place) => {
    let node: Element | undefined = document.documentElement;
    for (const index of place.path) node = node?.children[index];
    if (node?.tagName !== place.tag) return null;
    const before = node.getBoundingClientRect();
    window.scrollBy({ left: before.x - place.x, top: before.y - place.y, behavior: 'instant' });
    const box = node.getBoundingClientRect();
    return { x: box.x, y: box.y, viewWidth: innerWidth, viewHeight: innerHeight };
  }, here);
  if (there === null) throw new Error(`${step}: the reference page has no ${here.tag} there`);

  // The crop, relative to the element, kept inside both viewports.
  const left = Math.max(-MARGIN, -here.x, -there.x);
  const top = Math.max(-MARGIN, -here.y, -there.y);
  const width = Math.floor(
    Math.min(here.width + MARGIN, here.viewWidth - here.x, there.viewWidth - there.x) - left,
  );
  const height = Math.floor(
    Math.min(here.height + MARGIN, here.viewHeight - here.y, there.viewHeight - there.y) - top,
  );
  if (width < 1 || height < 1) throw new Error(`${step}: the focused element is out of view`);
  const capture = (target: Page, origin: { x: number; y: number }) =>
    target.screenshot({
      clip: { x: Math.floor(origin.x + left), y: Math.floor(origin.y + top), width, height },
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    });
  const [withFocus, without] = await Promise.all([
    capture(page, here),
    capture(reference.page, there),
  ]);
  const changed = await changedPixels(reference.canvas, withFocus, without);
  expect(changed, `${step}: focus does not show on ${await focused(page)}`).toBeGreaterThanOrEqual(
    CHANGED_PIXELS,
  );
}

/** The focused element's place in the tree, which tells two elements apart, or `null`. */
async function placeOf(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return null;
    const path: number[] = [];
    for (let node = element; node.parentElement !== null; node = node.parentElement) {
      path.unshift([...node.parentElement.children].indexOf(node));
    }
    return path.join('/');
  });
}

/** The stops of a walk, and how it ended: focus left the page, or came back to a stop. */
export interface Walk {
  readonly stops: readonly string[];
  readonly end: 'left the page' | 'came back';
}

export interface WalkOptions {
  /**
   * The stops expected, in order, a group of `anyOrder` in any order: a stop out of place fails
   * at once, with its step.
   */
  readonly expected?: readonly Expected[];
  /** Checks that each stop shows its focus, against this reference. */
  readonly reference?: Reference;
}

/**
 * Presses `key` until focus leaves the page or comes back to a stop it has had, from wherever it
 * is. Each press must move focus (no trap), and each stop must not be hidden. A stop that focus
 * comes back to ends the walk and is the last in the list.
 */
export async function walk(
  page: Page,
  key: 'Tab' | 'Shift+Tab',
  label: string,
  options: WalkOptions = {},
): Promise<Walk> {
  let previous = await placeOf(page);
  const seen = new Set(previous === null ? [] : [previous]);
  const stops: string[] = [];
  const check = options.expected === undefined ? undefined : stopChecker(options.expected);
  // 80: more than the stops of any page of the app, so a page that never lets focus go fails here
  // rather than hang.
  for (let count = 1; count <= 80; count += 1) {
    await page.keyboard.press(key);
    const step = `${label}, ${key} ${String(count)}`;
    const place = await placeOf(page);
    if (place === null) return { stops, end: 'left the page' };
    expect(
      place,
      `${step}: ${key} did not move focus from ${stops.at(-1) ?? 'the start'}`,
    ).not.toBe(previous);
    const stop = await focused(page);
    const wrong = check?.(stop) ?? null;
    if (wrong !== null) assert.fail(`${step}: focus is on ${stop}, ${wrong} (${RULE})`);
    await expectNotHidden(page, step);
    if (options.reference !== undefined) await expectVisible(page, options.reference, step);
    stops.push(stop);
    if (seen.has(place)) return { stops, end: 'came back' };
    seen.add(place);
    previous = place;
  }
  throw new Error(`${label}: 80 presses of ${key} never left the page`);
}
