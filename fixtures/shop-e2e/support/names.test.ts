// How the keyboard flows compare a stop with the one they expect (names.ts), with no browser: the
// role must be the same, and the name must contain the expected one as whole words. The root's
// Vitest runs these tests, apart from the flows of the app.

import { describe, expect, it } from 'vitest';
import { anyOrder, matchesStop, matchesStops, readStop, stopChecker } from './names.ts';

describe('readStop', () => {
  it('reads a role and a name, a role alone, and a name with quotes in it', () => {
    expect(readStop('link "Shop"')).toEqual({ role: 'link', name: 'Shop' });
    expect(readStop('term')).toEqual({ role: 'term', name: undefined });
    expect(readStop('button "Say "hi""')).toEqual({ role: 'button', name: 'Say "hi"' });
  });
});

describe('matchesStop', () => {
  it('accepts the same role and name, and a name that contains the expected words', () => {
    expect(matchesStop('link "Shop"', 'link "Shop"')).toBe(true);
    expect(matchesStop('link "Shop home"', 'link "Shop"')).toBe(true);
    expect(matchesStop('button "Add to cart, Linen shirt"', 'button "Add to cart"')).toBe(true);
    expect(matchesStop('link "Go to checkout now"', 'link "Go to checkout"')).toBe(true);
  });

  it('ignores case and runs of white space', () => {
    expect(matchesStop('button "ADD  TO\ncart"', 'button "Add to cart"')).toBe(true);
  });

  it('refuses a name that holds the expected one only inside a word', () => {
    expect(matchesStop('option "XS"', 'option "S"')).toBe(false);
    expect(matchesStop('option "XL"', 'option "L"')).toBe(false);
    expect(matchesStop('link "Cartography"', 'link "Cart"')).toBe(false);
    expect(matchesStop('link "Size (S)"', 'link "S"')).toBe(true);
  });

  it('refuses another role, another name, and no name', () => {
    expect(matchesStop('button "Shop"', 'link "Shop"')).toBe(false);
    expect(matchesStop('link "Store"', 'link "Shop"')).toBe(false);
    expect(matchesStop('link', 'link "Shop"')).toBe(false);
    expect(matchesStop('link ""', 'link "Shop"')).toBe(false);
  });

  it('takes any name where none is expected, and keeps `nothing` to itself', () => {
    expect(matchesStop('main', 'main')).toBe(true);
    expect(matchesStop('main "Content"', 'main')).toBe(true);
    expect(matchesStop('nothing', 'nothing')).toBe(true);
    expect(matchesStop('link "Shop"', 'nothing')).toBe(false);
  });
});

describe('matchesStops', () => {
  it('compares stop by stop, and refuses a list of another length', () => {
    const expected = ['link "Shop"', 'link "Cart"'];
    expect(matchesStops(['link "Shop home"', 'link "Cart"'], expected)).toBe(true);
    expect(matchesStops(['link "Cart"', 'link "Shop"'], expected)).toBe(false);
    expect(matchesStops(['link "Shop"'], expected)).toBe(false);
    expect(matchesStops([...expected, 'link "Checkout"'], expected)).toBe(false);
  });
});

describe('a group of stops in any order', () => {
  const expected = ['link "Shop"', anyOrder('button "Apply"', 'button "Clear"'), 'link "Next"'];

  it("takes the group's stops in either order, each once", () => {
    expect(
      matchesStops(['link "Shop"', 'button "Apply"', 'button "Clear"', 'link "Next"'], expected),
    ).toBe(true);
    expect(
      matchesStops(['link "Shop"', 'button "Clear"', 'button "Apply"', 'link "Next"'], expected),
    ).toBe(true);
  });

  it('refuses a stop missing, one too many, one twice, and the group out of its place', () => {
    expect(matchesStops(['link "Shop"', 'button "Apply"', 'link "Next"'], expected)).toBe(false);
    expect(
      matchesStops(
        ['link "Shop"', 'button "Apply"', 'button "Reset"', 'button "Clear"', 'link "Next"'],
        expected,
      ),
    ).toBe(false);
    expect(
      matchesStops(['link "Shop"', 'button "Apply"', 'button "Apply"', 'link "Next"'], expected),
    ).toBe(false);
    expect(
      matchesStops(['button "Apply"', 'button "Clear"', 'link "Shop"', 'link "Next"'], expected),
    ).toBe(false);
  });

  it('says, stop by stop, what it expected', () => {
    const check = stopChecker(expected);
    expect(check('link "Shop"')).toBeNull();
    expect(check('button "Clear"')).toBeNull();
    // A trap inside the group: focus stays on the same control.
    expect(check('button "Clear"')).toBe('not on button "Apply"');
    const again = stopChecker(expected);
    expect(again('link "Shop"')).toBeNull();
    expect(again('link "Next"')).toBe(
      'not on any of button "Apply", button "Clear", which come in any order',
    );
    const past = stopChecker(['link "Shop"']);
    expect(past('link "Shop"')).toBeNull();
    expect(past('link "Cart"')).toBe('a stop past the 1 expected ones');
  });
});
