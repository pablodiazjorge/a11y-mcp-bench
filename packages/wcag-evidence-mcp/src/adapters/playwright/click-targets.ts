// The click targets of 2.1.1 on a Playwright page (ADRs 0007 and 0012): the elements with a
// listener of a click, read through the DevTools Protocol, and those that the browser activates by
// itself, and what the walk reached around each of them.

import type { CDPSession } from 'playwright-core';
import * as z from 'zod';
import {
  CLICK_EVENTS,
  type ClickEvent,
  type ClickTarget,
  type KeyboardDriver,
  type TargetRelations,
} from '../../core/browser.ts';
import { ELEMENT_REGISTRY_SCRIPT, type ElementKey } from '../../core/element-key.ts';
import { PARENT_SCRIPT } from './coverage.ts';

// Run on a node with a click listener, in the isolated world (a script context that the page's own
// code cannot reach): its key, or null for the root, the body or a node that is no element.
const KEY_FUNCTION = String.raw`function () {
${ELEMENT_REGISTRY_SCRIPT}
const element = this;
if (element.nodeType !== 1 || element === element.ownerDocument.body) return null;
if (element === element.ownerDocument.documentElement) return null;
return registry.keyOf(element);
}`;

// The elements that the browser activates by itself (ADR 0012): `a` with `href`, `button`, `input`
// other than hidden, `select`, `textarea`, the `summary` of its `details` and an editable element.
// One of these kinds, with a listener of the page or not, is left out when it matches :disabled, is
// inert or is a read-only text field, on which a click does nothing; when no click reaches it, with
// `pointer-events: none`; and inside `aria-hidden="true"`, which the fix of axe-core's
// `aria-hidden-focus` (4.1.2) takes out of the Tab order, as with `routerLink` and `tabindex="-1"`.
const NATIVE_FUNCTION = String.raw`
const READ_ONLY_TYPES = ['text', 'search', 'url', 'tel', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number'];
const nativeKind = (element) => {
  const name = element.localName;
  if (name === 'a') return element.hasAttribute('href');
  if (name === 'button' || name === 'select' || name === 'textarea') return true;
  if (name === 'input') return element.type !== 'hidden';
  if (name === 'summary') {
    const details = element.parentElement;
    return details?.localName === 'details' && details.querySelector(':scope > summary') === element;
  }
  return element.isContentEditable === true && parentOf(element)?.isContentEditable !== true;
};
const nativeLeftOut = (element) => {
  if (element.matches(':disabled')) return true;
  if (element.ownerDocument.defaultView.getComputedStyle(element).pointerEvents === 'none') return true;
  for (let node = element; node; node = parentOf(node)) {
    if (node.inert === true || node.getAttribute?.('aria-hidden') === 'true') return true;
  }
  const name = element.localName;
  const text = name === 'textarea' || (name === 'input' && READ_ONLY_TYPES.includes(element.type));
  return text && element.readOnly;
};
const nativeTarget = (element) => nativeKind(element) && !nativeLeftOut(element);
`;

// Every element of the document and of its open shadow roots; frames are not audited.
const VISIT_FUNCTION = String.raw`
const visit = (root, each) => {
  for (const element of root.querySelectorAll('*')) {
    if (element.shadowRoot) visit(element.shadowRoot, each);
    each(element);
  }
};
`;

// The native targets of the document and of its open shadow roots.
const NATIVE_SCRIPT = String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
${PARENT_SCRIPT}
${NATIVE_FUNCTION}
${VISIT_FUNCTION}
const found = [];
visit(document, (element) => {
  if (nativeTarget(element)) found.push(registry.keyOf(element));
});
return found;
})()`;

// Whether a click can reach each target: it is drawn, not in a closed `details` or a block with
// `hidden="until-found"`, which `checkVisibility` sees and the element's rectangles do not; it is
// not outside a modal dialog that the page shows, in the document or an open shadow root, which
// makes the rest of the page inert while its `inert` property stays false; and, for an element of
// a native kind, with a listener or not, it is not left out as such.
function targetStatesScript(keys: readonly ElementKey[]): string {
  return String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
${PARENT_SCRIPT}
${NATIVE_FUNCTION}
${VISIT_FUNCTION}
let modal = document.querySelector(':modal');
if (modal === null) {
  visit(document, (element) => {
    if (modal === null && element.shadowRoot) modal = element.shadowRoot.querySelector(':modal');
  });
}
const outsideModal = (element) => {
  if (modal === null) return false;
  for (let node = element; node; node = parentOf(node)) if (node === modal) return false;
  return true;
};
return ${JSON.stringify(keys)}.flatMap((key) => {
  const element = registry.get(key);
  if (!element) return [];
  const kind = nativeKind(element);
  return [{
    key,
    native: kind && !nativeLeftOut(element),
    rendered:
      element.checkVisibility({ visibilityProperty: true }) &&
      !outsideModal(element) &&
      !(kind && nativeLeftOut(element)),
    inFrame: element.ownerDocument !== document,
  }];
});
})()`;
}

// What the walk reached around each target. The groups whose members move focus among themselves
// are those of ADR 0007, composite widgets by their explicit roles, and those of ADR 0012: a toolbar
// or a radio group, with any target inside it, and radio buttons with the same name and form owner
// in one document or shadow root, as HTML groups them. The member of a composite widget that holds
// an element is the element itself or its nearest ancestor with a member's role, as the cell of a
// grid that holds a link.
function relationsScript(keys: readonly ElementKey[], reachedKeys: readonly ElementKey[]): string {
  return String.raw`(() => {
${ELEMENT_REGISTRY_SCRIPT}
${PARENT_SCRIPT}
const reached = ${JSON.stringify(reachedKeys)}.map((key) => registry.get(key)).filter(Boolean);
const isAbove = (node, below) => {
  for (let parent = parentOf(below); parent; parent = parentOf(parent)) if (parent === node) return true;
  return false;
};
const roles = (node) => (node.getAttribute?.('role') ?? '').trim().split(/\s+/);
const MEMBERS = ['tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'gridcell', 'row'];
const GROUPS = ['tablist', 'menu', 'menubar', 'listbox', 'tree', 'treegrid', 'grid'];
const ROVING = ['toolbar', 'radiogroup'];
const groupAbove = (element, names) => {
  for (let parent = parentOf(element); parent; parent = parentOf(parent)) {
    if (roles(parent).some((role) => names.includes(role))) return parent;
  }
  return null;
};
const memberOf = (node) => {
  for (let at = node; at; at = parentOf(at)) if (MEMBERS.includes(at.getAttribute?.('role'))) return at;
  return null;
};
const compositeReached = (element) => {
  const member = memberOf(element);
  if (member === null) return false;
  const group = groupAbove(member, GROUPS);
  return group !== null && reached.some((other) => {
    const held = memberOf(other);
    return held !== null && isAbove(group, held);
  });
};
const rovingReached = (element) => {
  const group = groupAbove(element, ROVING);
  return group !== null && reached.some((other) => isAbove(group, other));
};
const radioReached = (element) => {
  if (element.localName !== 'input' || element.type !== 'radio' || element.name === '') return false;
  const root = element.getRootNode();
  return reached.some((other) =>
    other.localName === 'input' && other.type === 'radio' && other.name === element.name &&
    other.form === element.form && other.getRootNode() === root);
};
return ${JSON.stringify(keys)}.flatMap((key) => {
  const element = registry.get(key);
  if (!element) return [];
  const control = element.localName === 'label' ? element.control : null;
  return [{
    key,
    connected: element.isConnected,
    reached: reached.includes(element),
    ancestorReached: reached.some((other) => isAbove(other, element)),
    descendantReached: reached.some((other) => isAbove(element, other)),
    groupReached: compositeReached(element) || rovingReached(element) || radioReached(element),
    labelOfReached: control !== null && reached.includes(control),
  }];
});
})()`;
}

const keySchema = z.number().int().positive();
const targetStatesSchema = z.array(
  z.object({ key: keySchema, native: z.boolean(), rendered: z.boolean(), inFrame: z.boolean() }),
);
const relationsSchema = z.array(
  z.object({
    key: keySchema,
    connected: z.boolean(),
    reached: z.boolean(),
    ancestorReached: z.boolean(),
    descendantReached: z.boolean(),
    groupReached: z.boolean(),
    labelOfReached: z.boolean(),
  }),
);
const listenersSchema = z.object({
  listeners: z.array(z.object({ type: z.string(), backendNodeId: z.number().optional() })),
});

const isClickEvent = (type: string): type is ClickEvent =>
  (CLICK_EVENTS as readonly string[]).includes(type);

/** Reads the click targets in the page's isolated world, `world`, and through `session`. */
export function createClickTargets(
  session: CDPSession,
  world: { readonly evaluate: (script: string) => Promise<unknown>; readonly contextId: number },
): Pick<KeyboardDriver, 'clickTargets' | 'relations'> {
  // The click events that the page listens to, by element, frames and shadow roots included
  // (`pierce`). They are read from the page's own world, whose scripts add them. Read from the
  // isolated one after the steps of 2.4.7, they crashed the page's renderer: on 2026-12-10, on
  // Windows with Chrome Headless Shell 159.0.8154.6, 8 of 20 cores kept busy and 44 walks of
  // `/clicks.html` at once in 4 browsers, the renderer crashed in 126 of 132 walks with all twelve
  // criteria, and in 27 and 38 of 44 with 2.1.1 and 2.4.7 alone. Read from the page's world, in
  // none of 132 walks of each. Reading `document` there runs none of the page's code, since a
  // script cannot replace it.
  const clickListeners = async (): Promise<Map<ElementKey, Set<ClickEvent>>> => {
    const found = new Map<ElementKey, Set<ClickEvent>>();
    const document = await session.send('Runtime.evaluate', { expression: 'document' });
    const objectId = document.result.objectId;
    if (objectId === undefined) return found;
    const { listeners } = listenersSchema.parse(
      await session.send('DOMDebugger.getEventListeners', { objectId, depth: -1, pierce: true }),
    );
    const byNode = new Map<number, Set<ClickEvent>>();
    for (const { type, backendNodeId } of listeners) {
      if (backendNodeId === undefined || !isClickEvent(type)) continue;
      byNode.set(backendNodeId, (byNode.get(backendNodeId) ?? new Set()).add(type));
    }
    for (const [backendNodeId, types] of byNode) {
      const { object } = await session.send('DOM.resolveNode', {
        backendNodeId,
        executionContextId: world.contextId,
      });
      if (object.objectId === undefined) continue;
      const { result } = await session.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: KEY_FUNCTION,
        returnByValue: true,
      });
      const key = keySchema.nullable().parse(result.value);
      if (key !== null) found.set(key, new Set([...(found.get(key) ?? []), ...types]));
    }
    return found;
  };
  return {
    async clickTargets(): Promise<readonly ClickTarget[]> {
      await world.evaluate(`(() => {${ELEMENT_REGISTRY_SCRIPT}})()`);
      const events = await clickListeners();
      const natives = z.array(keySchema).parse(await world.evaluate(NATIVE_SCRIPT));
      const keys = [...new Set([...events.keys(), ...natives])];
      const states = targetStatesSchema.parse(await world.evaluate(targetStatesScript(keys)));
      return states.map((state): ClickTarget => ({
        ...state,
        events: CLICK_EVENTS.filter((type) => events.get(state.key)?.has(type) === true),
      }));
    },
    async relations(
      keys: readonly ElementKey[],
      reached: readonly ElementKey[],
    ): Promise<readonly TargetRelations[]> {
      return relationsSchema.parse(await world.evaluate(relationsScript(keys, reached)));
    },
  };
}
