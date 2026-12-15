// The browser port (ADR 0004): what the core needs from a browser to look at one local page. The
// adapter behind it applies the URL policy of ADR 0005 to the page and to every request it makes.

import type { ElementKey } from './element-key.ts';
import type { RequestRejection, UrlRejection } from './url-policy.ts';

/** A request of the page that the URL policy refused, with the port rule of ADR 0009. */
export interface RefusedRequest {
  /** The URL as the browser wrote it. */
  readonly url: string;
  readonly reason: RequestRejection;
  /**
   * `request` and `websocket` were stopped before they left the browser. A `redirect` hop cannot be
   * stopped, only seen: Chromium's resolver stops it when its host is not local, and a local hop
   * that fails `checkUrl`, or that carries a write to another port, reaches its destination.
   */
  readonly kind: 'request' | 'redirect' | 'websocket';
}

/** A key that the keyboard walk presses (ADR 0007). No other key is pressed, and nothing is typed. */
export type WalkKey = 'Tab' | 'Shift+Tab' | 'Escape';

/** A capture of the viewport: four bytes per pixel (red, green, blue, alpha), row after row. */
export interface Frame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** A rectangle in CSS pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where an element is drawn at one moment. */
export interface Placement {
  /** Its rectangle in the viewport. */
  readonly box: Box;
  /** How far the page is scrolled: the rectangle in the page is `box` moved by these. */
  readonly scrollX: number;
  readonly scrollY: number;
}

/** Where the keyboard focus is. */
export interface FocusStop {
  /**
   * The key of the focused element, or null when the focus is on the body or has left the page, as
   * after the last element. Inside an open shadow root or a same-origin frame, the innermost one.
   */
  readonly key: ElementKey | null;
  /** The element's rectangle in the viewport; null exactly when `key` is. */
  readonly box: Box | null;
  /** How far the page is scrolled: a rectangle in the page is one in the viewport moved by these. */
  readonly scrollX: number;
  readonly scrollY: number;
  /** Whether the element matches `:focus-visible`. */
  readonly focusVisible: boolean;
  /** Whether the element is inside a frame, whose elements give no finding. */
  readonly inFrame: boolean;
}

/** The events that count as a click for 2.1.1: a click, or a press of a mouse, pointer or touch. */
export const CLICK_EVENTS = [
  'click',
  'dblclick',
  'auxclick',
  'mousedown',
  'mouseup',
  'pointerdown',
  'pointerup',
  'touchstart',
  'touchend',
] as const;
export type ClickEvent = (typeof CLICK_EVENTS)[number];

/** An element that a click acts on, for 2.1.1 (ADRs 0007 and 0012). */
export interface ClickTarget {
  readonly key: ElementKey;
  /** The click events that the page listens to on the element; none for a native target alone. */
  readonly events: readonly ClickEvent[];
  /**
   * Whether the browser activates the element by itself: `a` with `href`, `button`, `input` other
   * than `type="hidden"`, `select`, `textarea`, the `summary` of its `details` or an editable
   * element, when it does not match `:disabled`, is not inert, is not a read-only text field, has
   * no `pointer-events: none` and is not inside `aria-hidden="true"`.
   */
  readonly native: boolean;
  /**
   * Whether a click can reach the element: it is drawn, not in a closed `details` or a block hidden
   * until found, and not outside a modal dialog that the page shows; and an element of a native
   * kind, with a listener or not, is not left out for the reasons that `native` gives.
   */
  readonly rendered: boolean;
  readonly inFrame: boolean;
}

/** What the walk reached around a click target, read once the walk has ended. */
export interface TargetRelations {
  readonly key: ElementKey;
  /** Whether the page still holds the element, which it may have removed, as Escape a dialog. */
  readonly connected: boolean;
  readonly reached: boolean;
  readonly ancestorReached: boolean;
  readonly descendantReached: boolean;
  /**
   * Whether the element belongs to a group whose members move focus among themselves, and the walk
   * reached a member: a composite widget such as a tab list, a `toolbar`, a `radiogroup`, or radio
   * buttons that share a `name` and a form owner.
   */
  readonly groupReached: boolean;
  /** A `<label>` of a control that was reached. */
  readonly labelOfReached: boolean;
}

/**
 * The style properties that can explain a verdict of 2.4.7 (ADR 0007), by the server's own names:
 * each stands for the longhands that the browser computes, such as `border` for the width, style
 * and color of each side.
 */
export const STYLE_PROPERTIES = [
  'outline',
  'box-shadow',
  'border',
  'background',
  'color',
  'text-decoration',
  'opacity',
  'transform',
  'filter',
  'visibility',
] as const;
export type StyleProperty = (typeof STYLE_PROPERTIES)[number];

/**
 * The computed values of `STYLE_PROPERTIES` on a set of elements, by a key that the driver makes
 * of the element, the pseudo-element and the property name, which it ends with.
 */
export type StyleSnapshot = Readonly<Record<string, string>>;

/** A layer of the page that can hide the focused element, and its rectangle in the viewport. */
export interface Layer {
  readonly key: ElementKey;
  readonly box: Box;
  /**
   * Whether the layer is inside the element's parent, as the parts that draw a control of Angular
   * Material beside its native input are.
   */
  readonly inParent: boolean;
}

/** What lies over the focused element, read for 2.4.11 (ADR 0007). */
export interface Coverage {
  /** The element's rectangle in the viewport. */
  readonly box: Box;
  /** The size of the viewport, without its scrollbars, in CSS pixels. */
  readonly viewport: { readonly width: number; readonly height: number };
  /**
   * At each point of the grid over the element's part in the viewport, 7 by 7 (5 by 5 between the
   * edges and a line of points near each edge, ADR 0013), row after row, the key of the first
   * element from the top that paints there, or null when the element or an element inside it comes
   * first, or one of its ancestors when the element has pointer-events: none. Layers that paint
   * nothing are skipped. Empty when no part of the element is in the viewport.
   */
  readonly points: readonly (ElementKey | null)[];
  /**
   * Whether the element, or an element inside it, paints. A native input of Angular Material, with
   * an opacity of 0, does not: the elements beside it draw the control, and its focus indicator is
   * a layer over it.
   */
  readonly draws: boolean;
  /**
   * The positioned layers (`fixed`, `sticky` or `absolute`) that paint and reach the element's part
   * in the viewport, other than its ancestors and descendants and than the layers that a point of
   * the grid shows beneath it. Read only when a point shows the element: otherwise the points
   * decide alone.
   */
  readonly layers: readonly Layer[];
}

/** What the keyboard walk needs from the browser (ADR 0007). Every read is in the isolated world. */
export interface KeyboardDriver {
  /**
   * The elements that Tab can reach, found in the DOM, with their rectangles in the viewport now:
   * their number sets the cap of the walk, and their places at load the area that 2.4.7 compares.
   */
  tabbables(): Promise<readonly { readonly key: ElementKey; readonly box: Box }[]>;
  /**
   * Presses `key`, then waits at least 30 ms and for the page's running animations to end, at most
   * 1 s. Animations that never end are not waited for.
   */
  press(key: WalkKey): Promise<void>;
  focused(): Promise<FocusStop>;
  /** Where the element is now, or null when it is no longer in the page or not drawn. */
  where(key: ElementKey): Promise<Placement | null>;
  /** The viewport, with the text cursor hidden. */
  capture(): Promise<Frame>;
  /**
   * The rectangles in the viewport now of the elements drawn in it, open shadow roots included and
   * frames left out, but for the root and the body: read with a capture, they tell 2.4.7 what
   * appeared or moved between two captures (ADR 0012).
   */
  boxes(): Promise<readonly { readonly key: ElementKey; readonly box: Box }[]>;
  /**
   * Of `others`, the element `key` itself and its ancestors and descendants, through open shadow
   * roots, in the page or in the part of it that was removed with them.
   */
  related(key: ElementKey, others: readonly ElementKey[]): Promise<readonly ElementKey[]>;
  /**
   * The style properties on the element, its ancestors, its `::before` and `::after`, and the
   * elements whose rectangle comes within 24 px of its own. The elements are chosen on the first
   * call for a key, and the same ones are read on each later call.
   */
  styles(key: ElementKey): Promise<StyleSnapshot>;
  /** The click targets of the page now, at load and once the walk ends (ADR 0012). */
  clickTargets(): Promise<readonly ClickTarget[]>;
  /** What the walk reached, given as `reached`, around each of the elements `keys`. */
  relations(
    keys: readonly ElementKey[],
    reached: readonly ElementKey[],
  ): Promise<readonly TargetRelations[]>;
  /**
   * What lies over the element now, deep into open shadow roots; null when it is no longer in the
   * page or not drawn.
   */
  coverage(key: ElementKey): Promise<Coverage | null>;
}

/** A page that loaded from an allowed URL, served from a local address. */
export interface LoadedPage {
  /** The URL of the page's document after any redirect, as the browser writes it. */
  readonly url: string;
  /** The HTTP status of the page's document. */
  readonly status: number;
  /**
   * Whether, after `load`, the page went a short while with no change to its DOM and no request in
   * flight before the browser's wait ran out. Content that arrives later, such as on a timer, can
   * still be missing.
   */
  readonly settled: boolean;
  /** Runs `script` in the page and returns its result, which must be serializable as JSON. */
  evaluate(script: string): Promise<unknown>;
  /**
   * Runs `script` in a world of its own: it shares the page's DOM, but none of the page's
   * JavaScript, so a script of the page cannot replace or change what this one uses. The result
   * must be serializable as JSON.
   */
  evaluateIsolated(script: string): Promise<unknown>;
  /** The requests that the URL policy refused so far, in the order the page made them. */
  refusedRequests(): readonly RefusedRequest[];
  /** The keyboard, for the walk of ADR 0007. */
  readonly keyboard: KeyboardDriver;
}

/** Why a page was not opened. Each `reason` is stable, so a message or a test can rely on it. */
export type VisitFailure =
  /** The URL asked for, or a redirect hop of the page's document, fails `checkUrl`. */
  | { readonly reason: 'url-policy'; readonly url: string; readonly rejection: UrlRejection }
  /** The document came from an address other than `127.0.0.1` or `::1`, or from none. */
  | { readonly reason: 'not-local'; readonly address: string }
  /**
   * The page went to another document after the one asked for had loaded, as through a redirect
   * in a script. The new document is not audited: it passed neither layer 3 nor the status check.
   */
  | { readonly reason: 'navigated' }
  /** The browser could not load the page, as when nothing listens on the port. */
  | { readonly reason: 'load-failed'; readonly message: string }
  /** The page did not load in time, or the whole visit took too long. */
  | { readonly reason: 'timeout' }
  /**
   * The browser could not be started, was closed, or closed or crashed during the visit, or the
   * page's renderer crashed. `sandbox` is there when the browser could not start in its sandbox,
   * which the system does not allow (ADR 0008). `crashed` is there when the page's renderer
   * crashed: the browser was running, so nothing is missing from the machine.
   */
  | {
      readonly reason: 'browser-unavailable';
      readonly message: string;
      readonly sandbox?: true;
      readonly crashed?: true;
    };

/** The failure of a visit whose page crashed, marked so that no one is told to install a browser. */
export const PAGE_CRASHED = {
  reason: 'browser-unavailable',
  message: 'the page crashed during the visit',
  crashed: true,
} as const satisfies VisitFailure;

export type Visit<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: VisitFailure };

/** One browser, shared by every call of the server. */
export interface BrowserPort {
  /**
   * Opens `url` in a context of its own (no cookies or storage shared with another visit), passes
   * the loaded page to `use`, and closes the context when `use` settles. The time limit of a visit
   * counts from `since`, a time in milliseconds such as `Date.now()`, when given: a second visit of
   * the same call gets what the first left.
   */
  visit<T>(url: string, use: (page: LoadedPage) => Promise<T>, since?: number): Promise<Visit<T>>;
  /** Closes the browser. A visit after this fails with `browser-unavailable`. */
  close(): Promise<void>;
}
