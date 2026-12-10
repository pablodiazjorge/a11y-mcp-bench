// The parts of the keyboard walk of ADR 0007 that decide from what it read: the cycles of 2.1.2,
// the jumps back of 2.4.3, the styles and pixels of 2.4.7, what hides an element for 2.4.11, and the
// selectors without focus classes.

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import type { Box, Coverage, Frame } from '../src/core/browser.ts';
import { GRID_LINE_SCRIPT } from '../src/adapters/playwright/coverage.ts';
import { coverVerdict, GRID_POINTS, gridLine } from '../src/core/focus-cover.ts';
import { changedPixels } from '../src/core/focus-pixels.ts';
import {
  backJump,
  changedProperties,
  confirmedCycle,
  inversions,
  KEYBOARD_RULES,
  withoutFocusClasses,
} from '../src/core/keyboard.ts';
import type { ElementLocation } from '../src/core/rule-engine.ts';

const box = (y: number): Box => ({ x: 20, y, width: 40, height: 20 });

describe('KEYBOARD_RULES', () => {
  it('names no rule of the installed axe-core, since the identifier sums up the rule', () => {
    const ids = new Set(axe.getRules().map(({ ruleId }) => ruleId));

    for (const rule of Object.keys(KEYBOARD_RULES)) expect(ids.has(rule), rule).toBe(false);
  });
});

describe('confirmedCycle', () => {
  it.each<[string, (number | null)[], number[] | null]>([
    ['one stop that Tab does not leave, twice over', [1, 1, 1], [1]],
    ['two stops, twice over', [1, 2, 3, 2, 3, 2], [2, 3]],
    ['a cycle seen once', [1, 2, 3, 2], null],
    ['a repeat with the body between', [1, 2, null, 1, 2, null, 1], null],
    ['a repeat that does not go round the same way', [1, 2, 3, 2, 4, 2], null],
  ])('finds %s', (_case, stops, cycle) => {
    expect(confirmedCycle(stops, 0)).toStrictEqual(cycle);
  });

  it('looks only after `from`', () => {
    expect(confirmedCycle([2, 3, 2, 3, 2], 2)).toBeNull();
  });
});

describe('inversions', () => {
  it('counts the pairs that Tab visits out of the reading order, by rows and then left to right', () => {
    // A column of six, which Tab visits b4, b2, b1, b3, b5, b6.
    const at = (row: number): Box => ({ x: 16, y: 16 + row * 40, width: 140, height: 32 });
    const visited = [at(3), at(1), at(0), at(2), at(4), at(5)];

    expect(inversions(visited)).toStrictEqual({ inversions: 4, pairs: 15 });
    expect(inversions([at(0), at(1)])).toStrictEqual({ inversions: 0, pairs: 1 });
    // In one row, from right to left.
    const row = [100, 50, 0].map((x): Box => ({ x, y: 0, width: 40, height: 20 }));
    expect(inversions(row)).toStrictEqual({ inversions: 3, pairs: 3 });
  });
});

describe('backJump', () => {
  it.each<[string, Box, Box, boolean]>([
    ['down the same column', box(10), box(50), false],
    ['up the same column', box(50), box(10), true],
    ['left in the same row', { x: 100, y: 10, width: 40, height: 20 }, box(10), true],
    ['right in the same row', box(10), { x: 100, y: 10, width: 40, height: 20 }, false],
    [
      'up and to the right, to the top of the next column',
      box(90),
      { x: 100, y: 10, width: 40, height: 20 },
      false,
    ],
  ])('%s', (_case, from, to, back) => {
    expect(backJump(from, to) !== null).toBe(back);
  });
});

describe('changedProperties', () => {
  it('names the properties that changed, apart from the element that has focus at the stop after', () => {
    const before = { '1|outline': 'none', '2|box-shadow': 'none', '3::after|background': 'none' };
    const after = { '1|outline': 'auto', '2|box-shadow': '0 0 3px', '3::after|background': 'blue' };

    expect(changedProperties(before, after, 2)).toStrictEqual(['outline', 'background']);
  });
});

describe('withoutFocusClasses', () => {
  const location = (selector: string): ElementLocation => ({
    selector,
    rect: { x: 0, y: 0, width: 1, height: 1 },
    documentIndex: 1,
    component: null,
    element: { tag: 'button', attributes: [], attributeCount: 0 },
  });

  it.each([
    ['.save.cdk-focused.cdk-keyboard-focused', '.save'],
    ['.cdk-focused', 'button'],
    ['mat-form-field.mat-focused > input', 'mat-form-field > input'],
    ['div > .mdc-text-field--focused', 'div > button'],
    ['.cdk-focused-not', '.cdk-focused-not'],
  ])('turns %s into %s', (selector, expected) => {
    expect(withoutFocusClasses(location(selector)).selector).toBe(expected);
  });
});

describe('changedPixels', () => {
  const blank = (): Frame => ({
    width: 50,
    height: 50,
    data: new Uint8Array(50 * 50 * 4).fill(200),
  });

  it('counts the pixels of the area that differ by more than 10 in a channel, aligned on the element', () => {
    const focused = blank();
    const reference = blank();
    focused.data[(10 * 50 + 10) * 4] = 189;
    focused.data[(11 * 50 + 10) * 4 + 2] = 211;
    focused.data[(12 * 50 + 10) * 4 + 1] = 190;

    expect(
      changedPixels(focused, { x: 10, y: 10, width: 5, height: 5 }, reference, {
        x: 10,
        y: 10,
        width: 5,
        height: 5,
      }),
    ).toBe(2);
    expect(
      changedPixels(focused, { x: 10, y: 10, width: 5, height: 5 }, focused, {
        x: 10,
        y: 10,
        width: 5,
        height: 5,
      }),
    ).toBe(0);
  });

  it('leaves out the area of the element that has focus in the reference, and its margin', () => {
    const focused = blank();
    const reference = blank();
    // The next element, focused in the reference, draws its own ring below the element.
    for (let x = 10; x < 15; x++) reference.data[(17 * 50 + x) * 4] = 0;
    const area = { x: 10, y: 10, width: 5, height: 5 };

    expect(changedPixels(focused, area, reference, area)).toBe(5);
    expect(
      changedPixels(focused, area, reference, area, { x: 10, y: 20, width: 5, height: 5 }),
    ).toBe(0);
  });

  it('gives null when the area falls outside a capture', () => {
    expect(
      changedPixels(blank(), { x: 10, y: 10, width: 5, height: 5 }, blank(), {
        x: 10,
        y: 400,
        width: 5,
        height: 5,
      }),
    ).toBeNull();
  });
});

describe('coverVerdict', () => {
  const element = { x: 100, y: 100, width: 40, height: 20 };
  const coverage = (over: Partial<Coverage> = {}): Coverage => ({
    box: element,
    viewport: { width: 400, height: 300 },
    points: Array<null>(GRID_POINTS).fill(null),
    draws: true,
    layers: [],
    ...over,
  });

  it('sees an element that every point shows, with no layer over it, as not hidden', () => {
    expect(coverVerdict(coverage())).toStrictEqual({
      hidden: false,
      inViewport: 1,
      points: 49,
      pointsOnElement: 49,
      layer: null,
    });
  });

  it('calls an element hidden when no point shows it, naming the layer at most points', () => {
    const points = [...Array<number>(30).fill(7), ...Array<number>(19).fill(8)];

    expect(coverVerdict(coverage({ points }))).toMatchObject({
      hidden: true,
      pointsOnElement: 0,
      layer: 7,
    });
  });

  it('calls an element hidden when the rectangles of the layers cover all of it, together', () => {
    const top = { key: 3, box: { x: 90, y: 90, width: 60, height: 15 }, inParent: false };
    const bottom = { key: 4, box: { x: 90, y: 105, width: 60, height: 30 }, inParent: false };

    expect(coverVerdict(coverage({ layers: [top] }))).toMatchObject({ hidden: false });
    // The bottom layer covers 15 of the 20 pixels of height: most of the cells.
    expect(coverVerdict(coverage({ layers: [top, bottom] }))).toMatchObject({
      hidden: true,
      pointsOnElement: 49,
      layer: 4,
    });
  });

  it('calls an element partly hidden when the layers leave a strip of 1 px along an edge (ADR 0013)', () => {
    // A square of 40 px: the centers of its cells are 2 px or more in from each edge, so each layer
    // below covers all of them and leaves out the outermost pixel of one edge.
    const square = { x: 100, y: 100, width: 40, height: 40 };
    const leaving = [
      { x: 90, y: 90, width: 60, height: 49 },
      { x: 90, y: 101, width: 60, height: 49 },
      { x: 90, y: 90, width: 49, height: 60 },
      { x: 101, y: 90, width: 49, height: 60 },
    ];

    for (const box of leaving) {
      const layers = [{ key: 3, box, inParent: false }];
      expect(coverVerdict(coverage({ box: square, layers })), JSON.stringify(box)).toMatchObject({
        hidden: false,
        layer: null,
      });
    }
    const whole = [{ key: 3, box: { x: 99, y: 99, width: 42, height: 42 }, inParent: false }];
    expect(coverVerdict(coverage({ box: square, layers: whole }))).toMatchObject({ hidden: true });
  });

  it('leaves out the layers inside the parent of an element that draws nothing, as a native input of Material', () => {
    const over = { key: 3, box: { x: 90, y: 90, width: 60, height: 40 }, inParent: true };

    expect(coverVerdict(coverage({ draws: false, layers: [over] }))).toMatchObject({
      hidden: false,
    });
    // A layer of the page, such as a header with pointer-events: none, still covers it.
    expect(
      coverVerdict(coverage({ draws: false, layers: [{ ...over, inParent: false }] })),
    ).toMatchObject({ hidden: true, layer: 3 });
    // The layers inside its parent count for an element that draws.
    expect(coverVerdict(coverage({ layers: [over] }))).toMatchObject({ hidden: true, layer: 3 });
    expect(
      coverVerdict(coverage({ draws: false, points: Array<number>(GRID_POINTS).fill(3) })),
    ).toMatchObject({ hidden: true, layer: 3 });
  });

  it('gives no verdict for an element with no part in the viewport or no area: 2.4.7 sees it', () => {
    expect(coverVerdict(coverage({ box: { ...element, x: -500 }, points: [] }))).toBeNull();
    expect(coverVerdict(coverage({ box: { ...element, height: 0 } }))).toBeNull();
  });

  it('gives the part in the viewport, rounded to hundredths and never to 0', () => {
    expect(coverVerdict(coverage({ box: { ...element, y: 290 } }))?.inViewport).toBe(0.5);
    expect(coverVerdict(coverage({ box: { ...element, y: 299.9 } }))?.inViewport).toBe(0.01);
  });
});

describe('gridLine', () => {
  it('puts the steps of the trial of ADR 0007 between the outermost whole lines of pixels (ADR 0013)', () => {
    expect(gridLine(0, 20, 5)).toStrictEqual([0, 2, 6, 10, 14, 18, 19]);
    expect(gridLine(100, 140, 10)).toStrictEqual([
      100, 102, 106, 110, 114, 118, 122, 126, 130, 134, 138, 139,
    ]);
    // A side that starts or ends inside a pixel: the whole lines of pixels inside it. The line from
    // 340 to 341 would cross the end, and test what lies past it.
    expect(gridLine(300.3, 340.7, 5)).toMatchObject({ 0: 301, 6: 339 });
    expect(gridLine(41.5, 81.5, 5)).toMatchObject({ 0: 42, 6: 80 });
    // A side that holds one whole line of pixels: both edges on it.
    expect(gridLine(80, 81.5, 5)).toMatchObject({ 0: 80, 6: 80 });
    // A side that holds no whole line of pixels: its middle at each edge.
    expect(gridLine(10.2, 10.7, 5)).toMatchObject({ 0: 10.45, 6: 10.45 });
    expect(gridLine(10.5, 11.5, 5)).toMatchObject({ 0: 11, 6: 11 });
  });

  it('puts the points where the script of the page does', () => {
    // The script runs in a context of its own, as in the page, and gives its points back as JSON.
    const inPage = (start: number, end: number, count: number): unknown =>
      JSON.parse(
        String(
          runInNewContext(
            `${GRID_LINE_SCRIPT}\nJSON.stringify(gridLine(${String(start)}, ${String(end)}, ${String(count)}))`,
          ),
        ),
      );

    for (const [start, end, count] of [
      [0, 20, 5],
      [41.3, 81.7, 5],
      [41.5, 81.5, 5],
      [100, 140, 10],
      [10, 10.5, 10],
      [10.5, 11.5, 5],
    ] as const) {
      expect(inPage(start, end, count)).toStrictEqual(gridLine(start, end, count));
    }
  });

  it('has the same body in the hidden suite as in the script of the page', () => {
    // The suite repeats the function inside `page.evaluate`, with types, since the flows import no
    // code of the server. Its body, without spaces and the commas that Prettier adds before a
    // closing bracket, is the script's.
    const body = (source: string): string => {
      const declared = source.indexOf('const gridLine = (');
      expect(declared).toBeGreaterThanOrEqual(0);
      const start = source.indexOf('{', declared);
      let depth = 0;
      for (let at = start; at < source.length; at++) {
        if (source[at] === '{') depth++;
        else if (source[at] === '}' && --depth === 0) {
          return source
            .slice(start, at + 1)
            .replace(/\s+/g, '')
            .replace(/,(?=[)\]}])/g, '');
        }
      }
      throw new Error('gridLine has no end');
    };
    const suite = readFileSync(
      new URL('../../../fixtures/shop-e2e/support/keyboard.ts', import.meta.url),
      'utf8',
    );

    expect(body(suite)).toBe(body(GRID_LINE_SCRIPT));
    expect(body(GRID_LINE_SCRIPT)).toContain('Math.floor(end)-1');
  });
});
