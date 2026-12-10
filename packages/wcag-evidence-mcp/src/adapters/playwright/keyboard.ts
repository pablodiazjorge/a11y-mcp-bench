import type { CDPSession, Page } from 'playwright-core';
import * as z from 'zod';
import { STYLE_PROPERTIES, type KeyboardDriver, type WalkKey } from '../../core/browser.ts';
import { ELEMENT_REGISTRY_SCRIPT, type ElementKey } from '../../core/element-key.ts';
import { createClickTargets } from './click-targets.ts';
import { boxSchema, coverageSchema, coverageScript, PARENT_SCRIPT } from './coverage.ts';
import { decodePng } from './png.ts';

/** The isolated world of the page: a script runner, and its id for the DevTools Protocol. */
export interface IsolatedWorld {
  readonly evaluate: (script: string) => Promise<unknown>;
  readonly contextId: number;
}

// The pause after each key and the cap on the wait for animations (ADR 0007).
const PAUSE_MS = 30;
const ANIMATION_CAP_MS = 1_000;

// The longhands that the browser computes for each style property of `STYLE_PROPERTIES`.
const LONGHANDS: Record<(typeof STYLE_PROPERTIES)[number], readonly string[]> = {
  outline: ['outline-style', 'outline-width', 'outline-color', 'outline-offset'],
  'box-shadow': ['box-shadow'],
  border: ['top', 'right', 'bottom', 'left'].flatMap((side) =>
    ['width', 'style', 'color'].map((part) => `border-${side}-${part}`),
  ),
  background: ['background-color', 'background-image'],
  color: ['color'],
  'text-decoration': ['text-decoration-line', 'text-decoration-color', 'text-decoration-style'],
  opacity: ['opacity'],
  transform: ['transform'],
  filter: ['filter'],
  visibility: ['visibility'],
};

const FOCUSED_SCRIPT = String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
let element = document.activeElement;
let inFrame = false;
for (;;) {
  if (element?.shadowRoot?.activeElement) {
    element = element.shadowRoot.activeElement;
    continue;
  }
  if (element?.localName === 'iframe' || element?.localName === 'frame') {
    let inner = null;
    try {
      inner = element.contentDocument;
    } catch {
      inner = null;
    }
    if (inner?.activeElement && inner.activeElement !== inner.body) {
      element = inner.activeElement;
      inFrame = true;
      continue;
    }
  }
  break;
}
// Focus on a frame whose own content has no focus, or whose content cannot be read, is inside it.
if (element?.localName === 'iframe' || element?.localName === 'frame') inFrame = true;
const scroll = { scrollX: window.scrollX, scrollY: window.scrollY };
if (!element || element === document.body || element === document.documentElement) {
  return { key: null, box: null, ...scroll, focusVisible: false, inFrame: false };
}
let focusVisible = false;
try {
  focusVisible = element.matches(':focus-visible');
} catch {
  focusVisible = false;
}
const box = element.getBoundingClientRect();
return {
  key: registry.keyOf(element),
  box: { x: box.x, y: box.y, width: box.width, height: box.height },
  ...scroll,
  focusVisible,
  inFrame,
};
})()`;

const ANIMATIONS_SCRIPT = String.raw`(async () => {
const running = document.getAnimations().filter((animation) => {
  if (animation.playState !== 'running') return false;
  const end = animation.effect?.getComputedTiming().endTime;
  return typeof end === 'number' && Number.isFinite(end);
});
if (running.length === 0) return 0;
await Promise.race([
  Promise.all(running.map((animation) => animation.finished.catch(() => undefined))),
  new Promise((resolve) => setTimeout(resolve, ${String(ANIMATION_CAP_MS)})),
]);
return running.length;
})()`;

const TABBABLE_SCRIPT = String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
const found = [];
const visit = (root) => {
  for (const element of root.querySelectorAll('*')) {
    if (element.shadowRoot) visit(element.shadowRoot);
    if (element.localName === 'iframe') {
      try {
        if (element.contentDocument) visit(element.contentDocument);
      } catch {}
    }
    if (element.tabIndex < 0 || element.disabled || element.closest('[inert]')) continue;
    if (element.getClientRects().length === 0) continue;
    if (getComputedStyle(element).visibility === 'hidden') continue;
    const box = element.getBoundingClientRect();
    found.push({
      key: registry.keyOf(element),
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
  }
};
visit(document);
return found;
})()`;

function whereScript(key: ElementKey): string {
  return String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
const element = registry.get(${String(key)});
if (!element || !element.isConnected || element.getClientRects().length === 0) return null;
const box = element.getBoundingClientRect();
return {
  box: { x: box.x, y: box.y, width: box.width, height: box.height },
  scrollX: window.scrollX,
  scrollY: window.scrollY,
};
})()`;
}

// The elements whose style can show the focus of an element without being it: its ancestors, and
// those whose rectangle comes within 24 px of its own, twice the margin of the pixel comparison, as
// the trial of ADR 0007 read them. At most 200, so that a dense page does not make each stop slow.
function stylesScript(key: ElementKey): string {
  return String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
${PARENT_SCRIPT}
const LONGHANDS = ${JSON.stringify(LONGHANDS)};
const sets = (globalThis.__wcagEvidenceStyleSets ??= new Map());
const element = registry.get(${String(key)});
if (!element) return {};
if (!sets.has(${String(key)})) {
  const chosen = [];
  for (let node = element; node && node.nodeType === 1; node = parentOf(node)) chosen.push(node);
  const box = element.getBoundingClientRect();
  const near = (other) => {
    const around = other.getBoundingClientRect();
    return (
      around.right >= box.left - 24 &&
      around.left <= box.right + 24 &&
      around.bottom >= box.top - 24 &&
      around.top <= box.bottom + 24
    );
  };
  for (const other of element.ownerDocument.querySelectorAll('*')) {
    if (chosen.length >= 200) break;
    if (!chosen.includes(other) && near(other)) chosen.push(other);
  }
  sets.set(${String(key)}, chosen.map((node) => registry.keyOf(node)));
}
const read = {};
for (const nodeKey of sets.get(${String(key)})) {
  const node = registry.get(nodeKey);
  if (!node || !node.isConnected) continue;
  for (const pseudo of [null, '::before', '::after']) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node, pseudo);
    for (const [name, longhands] of Object.entries(LONGHANDS)) {
      read[nodeKey + (pseudo ?? '') + '|' + name] = longhands.map((longhand) => style.getPropertyValue(longhand)).join(' ');
    }
  }
}
return read;
})()`;
}

// The elements drawn in the viewport, open shadow roots included: an element that is not drawn,
// by its size, its visibility or an opacity of 0, is not there for the comparison of 2.4.7.
const BOXES_SCRIPT = String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
const width = window.innerWidth;
const height = window.innerHeight;
const found = [];
const visit = (root) => {
  for (const element of root.querySelectorAll('*')) {
    if (element.shadowRoot) visit(element.shadowRoot);
    if (element === document.documentElement || element === document.body) continue;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    if (box.right <= 0 || box.bottom <= 0 || box.left >= width || box.top >= height) continue;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    found.push({
      key: registry.keyOf(element),
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
  }
};
visit(document);
return found;
})()`;

function relatedScript(key: ElementKey, others: readonly ElementKey[]): string {
  return String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
${PARENT_SCRIPT}
const element = registry.get(${String(key)});
if (!element) return [];
const isAbove = (node, below) => {
  for (let parent = parentOf(below); parent; parent = parentOf(parent)) if (parent === node) return true;
  return false;
};
return ${JSON.stringify(others)}.filter((other) => {
  const node = registry.get(other);
  return node !== null && (node === element || isAbove(node, element) || isAbove(element, node));
});
})()`;
}

const focusStopSchema = z.object({
  key: z.number().int().positive().nullable(),
  box: boxSchema.nullable(),
  scrollX: z.number(),
  scrollY: z.number(),
  focusVisible: z.boolean(),
  inFrame: z.boolean(),
});
const placementSchema = z
  .object({ box: boxSchema, scrollX: z.number(), scrollY: z.number() })
  .nullable();
const keySchema = z.number().int().positive();

// Hides the text cursor of every element of the document, and of shadow roots, which inherit it
// from their host. A frame keeps its cursor, and so does a shadow root that sets its own.
const CARET_RULE = '*, *::before, *::after { caret-color: transparent !important; }';

/**
 * The keyboard of ADR 0007 on a Playwright page. The keys go through Playwright, as a person's
 * would; every read runs in the isolated world, which the page's scripts cannot reach.
 *
 * The text cursor is hidden for the whole walk, from before the first capture, by a style sheet
 * that the DevTools Protocol adds to the page (`CSS.createStyleSheet`): it is in no list of the
 * page's style sheets and changes nothing in its DOM, so no single capture can be told apart. What
 * the page can still see, all along the walk, is the computed `caret-color` of its elements,
 * transparent. The captures go through the DevTools Protocol too, since Playwright's own would set
 * a style attribute on each field for its time.
 */
export function createKeyboardDriver(
  page: Page,
  session: CDPSession,
  world: IsolatedWorld,
): KeyboardDriver {
  let caretHidden: Promise<void> | undefined;
  const hideCaret = (): Promise<void> =>
    (caretHidden ??= (async () => {
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      const { frameTree } = await session.send('Page.getFrameTree');
      const { styleSheetId } = await session.send('CSS.createStyleSheet', {
        frameId: frameTree.frame.id,
      });
      await session.send('CSS.setStyleSheetText', { styleSheetId, text: CARET_RULE });
    })());
  const targets = createClickTargets(session, world);
  return {
    async tabbables() {
      const found = z.array(z.object({ key: z.number().int().positive(), box: boxSchema }));
      return found.parse(await world.evaluate(TABBABLE_SCRIPT));
    },
    async press(key: WalkKey) {
      await page.keyboard.press(key);
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      await world.evaluate(ANIMATIONS_SCRIPT);
    },
    async focused() {
      return focusStopSchema.parse(await world.evaluate(FOCUSED_SCRIPT));
    },
    async where(key) {
      return placementSchema.parse(await world.evaluate(whereScript(key)));
    },
    async capture() {
      // So that a verdict does not depend on the blink of the cursor.
      await hideCaret();
      const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
      return decodePng(Buffer.from(data, 'base64'));
    },
    async boxes() {
      const found = z.array(z.object({ key: keySchema, box: boxSchema }));
      return found.parse(await world.evaluate(BOXES_SCRIPT));
    },
    async related(key, others) {
      return z.array(keySchema).parse(await world.evaluate(relatedScript(key, others)));
    },
    async styles(key) {
      return z.record(z.string(), z.string()).parse(await world.evaluate(stylesScript(key)));
    },
    clickTargets: targets.clickTargets,
    relations: targets.relations,
    async coverage(key) {
      return coverageSchema.parse(await world.evaluate(coverageScript(key)));
    },
  };
}
