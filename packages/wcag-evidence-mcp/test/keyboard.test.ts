// The keyboard walk of ADR 0007 without a browser: a simulated page whose focus moves as a script
// says, and whose captures change around an element only when it has an indicator.

import { describe, expect, it } from 'vitest';
import type {
  Box,
  ClickTarget,
  Coverage,
  FocusStop,
  Frame,
  KeyboardDriver,
  TargetRelations,
  WalkKey,
} from '../src/core/browser.ts';
import { walkKeyboard } from '../src/core/keyboard.ts';
import type { ElementLocation, RuleEngine } from '../src/core/rule-engine.ts';
import { pageDouble } from './browser-double.ts';

const SIZE = 200;
const ALL = ['2.1.1', '2.1.2', '2.4.3', '2.4.7'];

interface Element {
  readonly box: Box;
  /** Whether focus changes its pixels. */
  readonly indicator: boolean;
  /** How far the page is scrolled while the element has focus. */
  readonly scrollY?: number;
}

interface Script {
  readonly elements: Record<number, Element>;
  /** The element that `key` moves focus to, from the focused one (null for the body). */
  next(from: number | null, key: WalkKey): number | null;
  /** The click targets, at load (before the first key) and once the walk ends. */
  targets?(atLoad: boolean): readonly ClickTarget[];
  /** What the walk reached around a target, when not nothing, read once the walk ends. */
  readonly relations?: Readonly<Record<number, Partial<TargetRelations>>>;
  /**
   * The elements whose error message, an element of key 100 more, shows once focus has left them:
   * in `errorBox` of the element's box in the viewport, by default 6 rows from 2 px below it.
   */
  readonly errors?: readonly number[];
  errorBox?(box: Box): Box;
  /** The elements that are related, as ancestors or descendants, to each element. */
  readonly family?: Readonly<Record<number, readonly number[]>>;
  /** What lies over the focused element, once `key` gave it focus; nothing by default. */
  coverage?(focused: number, key: WalkKey | undefined): Coverage | null;
}

/** A keyboard over the script, and what it was asked to press. */
function simulated(script: Script): KeyboardDriver & { readonly pressed: WalkKey[] } {
  let focused: number | null = null;
  let scrollY = 0;
  const pressed: WalkKey[] = [];
  const left = new Set<number>();
  const inViewport = (key: number): Box => {
    const { box } = script.elements[key] ?? { box: { x: 0, y: 0, width: 0, height: 0 } };
    return { ...box, y: box.y - scrollY };
  };
  // The error messages that show now, in the viewport.
  const errors = (): { key: number; box: Box }[] =>
    (script.errors ?? [])
      .filter((key) => left.has(key))
      .map((key) => {
        const { x, y, width, height } = inViewport(key);
        const below = { x, y: y + height + 2, width, height: 6 };
        return { key: key + 100, box: script.errorBox?.({ x, y, width, height }) ?? below };
      });
  const frame = (): Frame => {
    const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
    const paint = ({ x, y, width, height }: Box): void => {
      for (let row = y; row < y + height; row++) {
        for (let column = x; column < x + width; column++) {
          if (row >= 0 && row < SIZE) data[(row * SIZE + column) * 4] = 0;
        }
      }
    };
    const element = focused === null ? undefined : script.elements[focused];
    if (element?.indicator === true && focused !== null) paint(inViewport(focused));
    for (const error of errors()) paint(error.box);
    return { width: SIZE, height: SIZE, data };
  };
  return {
    pressed,
    tabbables: () =>
      Promise.resolve(
        Object.entries(script.elements).map(([key, element]) => ({
          key: Number(key),
          box: element.box,
        })),
      ),
    press: (key) => {
      pressed.push(key);
      const from = focused;
      focused = script.next(focused, key);
      if (from !== null && from !== focused) left.add(from);
      scrollY = focused === null ? scrollY : (script.elements[focused]?.scrollY ?? 0);
      return Promise.resolve();
    },
    focused: (): Promise<FocusStop> =>
      Promise.resolve({
        key: focused,
        box: focused === null ? null : inViewport(focused),
        scrollX: 0,
        scrollY,
        focusVisible: focused !== null,
        inFrame: false,
      }),
    where: (key) => Promise.resolve({ box: inViewport(key), scrollX: 0, scrollY }),
    capture: () => Promise.resolve(frame()),
    boxes: () =>
      Promise.resolve([
        ...Object.keys(script.elements).map((key) => ({
          key: Number(key),
          box: inViewport(Number(key)),
        })),
        ...errors(),
      ]),
    related: (key, others) =>
      Promise.resolve(
        others.filter((other) => other === key || (script.family?.[key] ?? []).includes(other)),
      ),
    styles: () => Promise.resolve({}),
    clickTargets: () => Promise.resolve(script.targets?.(pressed.length === 0) ?? []),
    relations: (keys) =>
      Promise.resolve(
        keys.map((key) => ({
          key,
          connected: true,
          reached: false,
          ancestorReached: false,
          descendantReached: false,
          groupReached: false,
          labelOfReached: false,
          ...script.relations?.[key],
        })),
      ),
    coverage: (key) =>
      Promise.resolve(
        script.coverage?.(key, pressed.at(-1)) ?? {
          box: inViewport(key),
          viewport: { width: SIZE, height: SIZE },
          points: Array<null>(25).fill(null),
          draws: true,
          layers: [],
        },
      ),
  };
}

const engine: RuleEngine = {
  name: 'double',
  run: () => Promise.resolve([]),
  locate: (_page, keys) =>
    Promise.resolve(
      keys.map((key): ElementLocation => ({
        selector: `#e${String(key)}`,
        rect: { x: 0, y: key * 10, width: 10, height: 10 },
        documentIndex: key,
        component: null,
        element: { tag: 'button', attributes: [], attributeCount: 0 },
      })),
    ),
};

/** Tab goes through `order` and then the body, and Shift+Tab the other way. */
function inOrder(order: readonly number[]): Script['next'] {
  return (from, key) => {
    const cycle = [...order, null];
    const at = cycle.indexOf(from);
    const step = key === 'Shift+Tab' ? cycle.length - 1 : 1;
    return key === 'Escape' ? from : (cycle[(at + step) % cycle.length] ?? null);
  };
}

const box = (y: number): Box => ({ x: 20, y, width: 40, height: 20 });

async function walked(script: Script, criteria = ALL) {
  const keyboard = simulated(script);
  const result = await walkKeyboard(pageDouble(null, undefined, keyboard), engine, criteria);
  return { ...result, pressed: keyboard.pressed };
}

describe('walkKeyboard', () => {
  it('reports an element whose pixels do not change, compared with the page at load', async () => {
    const { findings, notChecked } = await walked({
      elements: {
        1: { box: box(10), indicator: true },
        2: { box: box(50), indicator: false },
        3: { box: box(90), indicator: true },
      },
      next: inOrder([1, 2, 3]),
    });

    expect(notChecked).toStrictEqual([]);
    expect(
      findings.map(({ rule, selector, measurement }) => [rule, selector, measurement]),
    ).toStrictEqual([
      [
        'focus-visible',
        '#e2',
        {
          kind: 'focus-visible',
          key: 'Tab',
          focusVisible: true,
          reference: 'load',
          margin: 12,
          changedPixels: 0,
          leftOutPixels: 0,
          threshold: 10,
          changedProperties: [],
        },
      ],
    ]);
  });

  it('compares an element outside the viewport at load with the page once focus leaves it', async () => {
    const { findings, notChecked } = await walked({
      elements: {
        1: { box: box(10), indicator: true },
        2: { box: box(300), indicator: false, scrollY: 150 },
        3: { box: box(340), indicator: true, scrollY: 150 },
      },
      next: inOrder([1, 2, 3]),
    });

    expect(notChecked).toStrictEqual([]);
    expect(
      findings.map(({ selector, measurement }) => [
        selector,
        measurement.kind === 'focus-visible' && measurement.reference,
      ]),
    ).toStrictEqual([['#e2', 'leave']]);
  });

  it('says the walk did not see the page whole when an element cannot be compared', async () => {
    const { findings, notChecked } = await walked({
      elements: { 1: { box: box(10), indicator: true }, 2: { box: box(400), indicator: false } },
      next: inOrder([1, 2]),
    });

    expect(findings).toStrictEqual([]);
    expect(notChecked).toStrictEqual(['2.4.7']);
  });

  it('reports a trap that Escape does not break, once for both directions', async () => {
    const trapped: Script['next'] = (from, key) => {
      if (key === 'Escape') return from;
      if (from === 2) return 3;
      if (from === 3) return 2;
      return key === 'Tab' ? (from === null ? 1 : 2) : 3;
    };
    const { findings, notChecked, pressed } = await walked(
      {
        elements: {
          1: { box: box(10), indicator: true },
          2: { box: box(50), indicator: true },
          3: { box: box(90), indicator: true },
        },
        next: trapped,
      },
      ['2.1.2'],
    );

    expect(notChecked).toStrictEqual([]);
    expect(pressed.filter((key) => key === 'Escape')).toHaveLength(2);
    expect(
      findings.map(({ rule, selector, measurement }) => [rule, selector, measurement]),
    ).toStrictEqual([
      [
        'keyboard-trap',
        '#e2',
        {
          kind: 'keyboard-trap',
          directions: ['forward', 'backward'],
          stops: 2,
          keys: ['Tab', 'Escape', 'Tab', 'Shift+Tab', 'Escape', 'Shift+Tab'],
        },
      ],
    ]);
  });

  it('tries Escape once in each cycle, so two cycles that it breaks give no trap', async () => {
    const released = new Set<number>();
    const cycles: Script['next'] = (from, key) => {
      if (key === 'Escape') {
        if (from !== null) released.add(from <= 3 ? 2 : 5);
        return from;
      }
      if (key === 'Tab' && from === 3 && !released.has(2)) return 2;
      if (key === 'Tab' && from === 6 && !released.has(5)) return 5;
      if (key === 'Shift+Tab' && from === 2 && !released.has(2)) return 3;
      if (key === 'Shift+Tab' && from === 5 && !released.has(5)) return 6;
      return inOrder([1, 2, 3, 4, 5, 6, 7])(from, key);
    };
    const elements = Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7].map((key) => [key, { box: box(key * 25), indicator: true }]),
    );

    const { findings, notChecked, pressed } = await walked({ elements, next: cycles }, ['2.1.2']);

    expect(findings).toStrictEqual([]);
    expect(notChecked).toStrictEqual([]);
    expect(pressed.filter((key) => key === 'Escape')).toHaveLength(2);
  });

  it('cannot check the other keyboard criteria past a cycle, since the walk never reaches it', async () => {
    const cycle: Script['next'] = (from, key) => (key === 'Escape' ? from : from === 1 ? 2 : 1);
    const elements = { 1: { box: box(10), indicator: true }, 2: { box: box(50), indicator: true } };

    expect((await walked({ elements, next: cycle })).notChecked).toStrictEqual([
      '2.1.1',
      '2.4.3',
      '2.4.7',
    ]);
    expect((await walked({ elements, next: cycle }, ['2.4.7'])).notChecked).toStrictEqual([
      '2.4.7',
    ]);
  });

  it('reports no trap when Escape lets the focus out, and goes on to the end', async () => {
    let released = false;
    const trapped: Script['next'] = (from, key) => {
      if (key === 'Escape') {
        released = true;
        return from;
      }
      if (!released && from === 3) return 2;
      return inOrder([1, 2, 3])(from, key);
    };
    const { findings, notChecked } = await walked(
      {
        elements: {
          1: { box: box(10), indicator: true },
          2: { box: box(50), indicator: true },
          3: { box: box(90), indicator: true },
        },
        next: trapped,
      },
      ['2.1.2'],
    );

    expect(findings).toStrictEqual([]);
    expect(notChecked).toStrictEqual([]);
  });

  it('stops at its cap, twice the elements plus 6, and says the page was not seen whole', async () => {
    let next = 1;
    const { notChecked, pressed } = await walked(
      {
        elements: { 1: { box: box(10), indicator: true }, 2: { box: box(50), indicator: true } },
        next: () => (next += 1),
      },
      ['2.1.2'],
    );

    expect(notChecked).toStrictEqual(['2.1.2']);
    expect(pressed.filter((key) => key === 'Tab')).toHaveLength(2 * 2 + 6);
  });

  it('sees a page that Tab does not enter as whole, after the cap', async () => {
    const { findings, notChecked } = await walked({ elements: {}, next: () => null });

    expect(findings).toStrictEqual([]);
    expect(notChecked).toStrictEqual([]);
  });

  it('reports a jump back, at the element it reaches, with the stop it comes from', async () => {
    const { findings } = await walked(
      {
        elements: {
          1: { box: box(10), indicator: true },
          2: { box: box(90), indicator: true },
          3: { box: box(50), indicator: true },
        },
        next: inOrder([1, 2, 3]),
      },
      ['2.4.3'],
    );

    expect(
      findings.map(({ rule, selector, measurement }) => [rule, selector, measurement]),
    ).toStrictEqual([
      [
        'focus-order',
        '#e3',
        {
          kind: 'focus-order',
          upPx: 40,
          leftPx: 0,
          inversions: 1,
          pairs: 3,
          from: { selector: '#e2' },
        },
      ],
    ]);
  });

  it('reports a jump back inside a cycle, but not the Tab that takes the cycle round', async () => {
    // Tab goes 1, then round 2, 4, 3: from 4 up to 3 is a jump; from 3 up to 2 closes the cycle.
    const after: Record<number, number> = { 1: 2, 2: 4, 4: 3, 3: 2 };
    const { findings, notChecked } = await walked(
      {
        elements: Object.fromEntries(
          [1, 2, 3, 4].map((key) => [key, { box: box(key * 40 - 30), indicator: true }]),
        ),
        next: (from, key) => (key === 'Tab' ? (from === null ? 1 : (after[from] ?? null)) : from),
      },
      ['2.4.3'],
    );

    expect(notChecked).toStrictEqual(['2.4.3']);
    expect(
      findings.map(({ rule, selector, measurement }) => [rule, selector, measurement]),
    ).toStrictEqual([
      [
        'focus-order',
        '#e3',
        {
          kind: 'focus-order',
          upPx: 40,
          leftPx: 0,
          inversions: 1,
          pairs: 6,
          from: { selector: '#e4' },
        },
      ],
    ]);
  });

  const target = (key: number, overrides: Partial<ClickTarget> = {}): ClickTarget => ({
    key,
    events: ['click'],
    native: false,
    rendered: true,
    inFrame: false,
    ...overrides,
  });
  const missed = (events: ClickTarget['events'], native = false) => ({
    kind: 'click-not-reachable',
    events,
    native,
    reached: false,
    ancestorReached: false,
    descendantReached: false,
  });

  it('reports a target that Tab reaches neither on it nor around it, by a listener or natively', async () => {
    const { findings } = await walked(
      {
        elements: { 1: { box: box(10), indicator: true } },
        next: inOrder([1]),
        targets: () => [
          target(5),
          target(6),
          target(7),
          target(8, { rendered: false }),
          target(9, { inFrame: true }),
          target(10),
          target(11, { events: ['mousedown', 'touchend'] }),
          target(12, { events: [], native: true }),
        ],
        relations: {
          6: { groupReached: true },
          7: { labelOfReached: true },
          10: { descendantReached: true },
        },
      },
      ['2.1.1'],
    );

    expect(findings.map(({ selector, measurement }) => [selector, measurement])).toStrictEqual([
      ['#e5', missed(['click'])],
      ['#e11', missed(['mousedown', 'touchend'])],
      ['#e12', missed([], true)],
    ]);
  });

  // At load, a link of a dialog, 20, a button that becomes disabled, 21, and the dialog's backdrop,
  // 22, with a click listener alone. Once the walk ends, 20 and 22 are gone, and 21 is no target.
  const atLoadOnly = {
    targets: (atLoad: boolean) =>
      atLoad
        ? [target(20, { events: [], native: true }), target(21, { native: true }), target(22)]
        : [],
    relations: { 20: { connected: false }, 22: { connected: false } },
  };
  const stops = Object.fromEntries(
    [1, 2, 3].map((key) => [key, { box: box(key * 40 - 30), indicator: true }]),
  );

  it('judges a native target that Escape removed by what it read at load, and one still there as it is now', async () => {
    // Tab goes round 1 and 2 until Escape closes the dialog, and then on to 3. The backdrop is read
    // once the walk ends only, when it is gone.
    let open = true;
    const next: Script['next'] = (from, key) => {
      if (key === 'Escape') {
        open = false;
        return from;
      }
      if (from === 2 && open && key === 'Tab') return 1;
      return inOrder([1, 2, 3])(from, key);
    };
    const { findings, pressed } = await walked({ elements: stops, next, ...atLoadOnly }, ['2.1.1']);

    expect(pressed).toContain('Escape');
    expect(findings.map(({ selector, measurement }) => [selector, measurement])).toStrictEqual([
      ['#e20', missed([], true)],
    ]);
  });

  it('counts no target that the page removed while the walk pressed no Escape, as a node that it replaced', async () => {
    const { findings, pressed } = await walked(
      { elements: stops, next: inOrder([1, 2, 3]), ...atLoadOnly },
      ['2.1.1'],
    );

    expect(pressed).not.toContain('Escape');
    expect(findings).toStrictEqual([]);
  });

  it('gives no finding behind a trap for a target after its first stop in document order', async () => {
    // Tab goes 1, then round 5 and 6, which Escape does not break. 3 comes before the trap in the
    // document and 8 after it.
    const next: Script['next'] = (from, key) => {
      if (key === 'Escape') return from;
      if (key === 'Shift+Tab') return from === 6 ? 5 : 6;
      return from === null ? 1 : from === 1 ? 5 : from === 5 ? 6 : 5;
    };
    const { findings, notChecked } = await walked(
      {
        elements: Object.fromEntries(
          [1, 5, 6].map((key) => [key, { box: box(key * 20), indicator: true }]),
        ),
        next,
        targets: () => [target(3), target(8)],
      },
      ['2.1.1'],
    );

    expect(notChecked).toStrictEqual(['2.1.1']);
    expect(findings.map(({ selector }) => selector)).toStrictEqual(['#e3']);
  });

  it('leaves out of 2.4.7 an error that shows when focus leaves a field, and reports the field', async () => {
    // 2 is below the viewport at load, so it is compared with the page once focus has left it, when
    // its error shows within the margin; 3, focused then, has an indicator of its own.
    const elements = {
      1: { box: box(10), indicator: true },
      2: { box: box(300), indicator: false, scrollY: 150 },
      3: { box: box(340), indicator: true, scrollY: 150 },
    };
    const before = await walked({ elements, next: inOrder([1, 2, 3]), errors: [2], family: {} }, [
      '2.4.7',
    ]);
    const kept = await walked(
      { elements, next: inOrder([1, 2, 3]), errors: [2], family: { 2: [102] } },
      ['2.4.7'],
    );

    expect(
      before.findings.map(({ selector, measurement }) => [
        selector,
        measurement.kind === 'focus-visible' && [
          measurement.reference,
          measurement.changedPixels,
          measurement.leftOutPixels,
        ],
      ]),
    ).toStrictEqual([['#e2', ['leave', 0, 40 * 6]]]);
    // An error that is part of the field, as a descendant, is not left out, and passes it.
    expect(kept.findings).toStrictEqual([]);
  });

  it('cannot check 2.4.7 for an element whose whole area was left out', async () => {
    // The error of 2 covers the whole area that 2.4.7 compares, the element and its margin.
    const elements = {
      1: { box: box(10), indicator: true },
      2: { box: box(300), indicator: false, scrollY: 150 },
      3: { box: box(340), indicator: true, scrollY: 150 },
    };
    const { findings, notChecked } = await walked(
      {
        elements,
        next: inOrder([1, 2, 3]),
        errors: [2],
        errorBox: ({ x, y, width, height }) => ({
          x: x - 12,
          y: y - 12,
          width: width + 24,
          height: height + 24,
        }),
      },
      ['2.4.7'],
    );

    expect(findings).toStrictEqual([]);
    expect(notChecked).toStrictEqual(['2.4.7']);
  });

  it('walks both directions whatever is asked for, but captures nothing without 2.4.7', async () => {
    const script: Script = {
      elements: { 1: { box: box(10), indicator: false } },
      next: inOrder([1]),
    };
    const keyboard = simulated(script);
    let captures = 0;
    const counted: KeyboardDriver = {
      ...keyboard,
      capture: () => {
        captures += 1;
        return keyboard.capture();
      },
    };
    const { findings } = await walkKeyboard(pageDouble(null, undefined, counted), engine, [
      '2.4.3',
    ]);

    expect(findings).toStrictEqual([]);
    expect(captures).toBe(0);
    expect(keyboard.pressed).toContain('Shift+Tab');
  });

  // What lies over the focused element: a layer, key 9, at every point, or nothing in the viewport.
  const underLayer = (focused: number, layer = 9): Coverage => ({
    box: box(focused * 40 - 30),
    viewport: { width: SIZE, height: SIZE },
    points: Array<number>(25).fill(layer),
    draws: true,
    layers: [],
  });
  const three = Object.fromEntries(
    [1, 2, 3].map((key) => [key, { box: box(key * 40 - 30), indicator: true }]),
  );

  it('reports an element hidden while Shift+Tab gives it focus, with the layer located then', async () => {
    const { findings, notChecked, pressed } = await walked(
      {
        elements: three,
        next: inOrder([1, 2, 3]),
        coverage: (focused, key) => (focused === 2 && key === 'Shift+Tab' ? underLayer(2) : null),
      },
      ['2.4.11'],
    );

    expect(notChecked).toStrictEqual([]);
    expect(pressed).not.toContain('Escape');
    expect(
      findings.map(({ rule, selector, measurement }) => [rule, selector, measurement]),
    ).toStrictEqual([
      [
        'focus-not-obscured',
        '#e2',
        {
          kind: 'focus-not-obscured',
          directions: ['backward'],
          points: 25,
          pointsOnElement: 0,
          inViewport: 1,
          layer: { rect: { x: 0, y: 90, width: 10, height: 10 }, selector: '#e9' },
        },
      ],
    ]);
  });

  it('gives one finding for an element hidden in both directions, with the numbers of the first', async () => {
    const { findings } = await walked(
      {
        elements: three,
        next: inOrder([1, 2, 3]),
        coverage: (focused, key) => {
          if (focused !== 2) return null;
          return key === 'Tab' ? underLayer(2) : underLayer(2, 8);
        },
      },
      ['2.4.11'],
    );

    expect(findings.map(({ selector, measurement }) => [selector, measurement])).toStrictEqual([
      [
        '#e2',
        {
          kind: 'focus-not-obscured',
          directions: ['forward', 'backward'],
          points: 25,
          pointsOnElement: 0,
          inViewport: 1,
          layer: { rect: { x: 0, y: 90, width: 10, height: 10 }, selector: '#e9' },
        },
      ],
    ]);
  });

  it('cannot check 2.4.11 whole when Shift+Tab ends in a trap, which it reports only for 2.1.2', async () => {
    // Shift+Tab goes round 3 and 2, and Escape does not get it out.
    const next: Script['next'] = (from, key) =>
      key === 'Shift+Tab' ? (from === 3 ? 2 : 3) : inOrder([1, 2, 3])(from, key);

    const { findings, notChecked, pressed } = await walked({ elements: three, next }, ['2.4.11']);

    expect(notChecked).toStrictEqual(['2.4.11']);
    expect(pressed).toContain('Escape');
    expect(findings).toStrictEqual([]);
  });

  it('presses Escape in a cycle whatever the criteria, and compares what comes after with the page once focus leaves', async () => {
    // Tab goes round 2 and 3 until Escape, as in a dialog open at load, and then on to 4.
    let open = true;
    const next: Script['next'] = (from, key) => {
      if (key === 'Escape') {
        open = false;
        return from;
      }
      if (from === 3) return open ? 2 : 4;
      return inOrder([1, 2, 3, 4])(from, key);
    };
    const elements = {
      ...Object.fromEntries(
        [1, 2, 3].map((key) => [key, { box: box(key * 40 - 30), indicator: true }]),
      ),
      4: { box: box(130), indicator: false },
    };

    const { findings, notChecked } = await walked({ elements, next }, ['2.4.7']);

    expect(notChecked).toStrictEqual([]);
    expect(
      findings.map(({ selector, measurement }) => [
        selector,
        measurement.kind === 'focus-visible' ? measurement.reference : null,
      ]),
    ).toStrictEqual([['#e4', 'leave']]);
  });
});
