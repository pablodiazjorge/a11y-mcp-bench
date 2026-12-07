// How the keyboard flows compare where focus is with where they expect it. A stop is written as
// its role and accessible name, such as `link "Shop"`, or its role alone when it has no name. The
// role must be the same; the name must contain the expected one as whole words, as 2.5.3 asks of
// a name that holds the visible label, so that a fix which adds words to a name, such as "Shop
// home", passes, while `option "XS"` is still not `option "S"`. An empty name contains no
// expected name, so a control that lost its name still fails.

/** A stop's role and accessible name, which is `undefined` when the stop has none. */
export interface Stop {
  readonly role: string;
  readonly name: string | undefined;
}

/** Reads a stop as `focused()` writes it: `link "Shop"`, `term` or `nothing`. */
export function readStop(stop: string): Stop {
  const space = stop.indexOf(' "');
  if (space === -1 || !stop.endsWith('"')) return { role: stop, name: undefined };
  return { role: stop.slice(0, space), name: stop.slice(space + 2, -1) };
}

/**
 * A name as the comparison reads it. As the mouse flows find elements with Playwright's
 * `getByRole`, case and runs of white space do not count.
 */
function normalize(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Whether `name` holds `words` with no letter or digit, of any script, right before or after. */
function containsWords(name: string, words: string): boolean {
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(name);
}

/**
 * Whether focus on `found` is focus on `expected`: the same role, and a name that contains the
 * expected one as whole words. An expected stop with no name, such as `main`, takes any name, since
 * a fix may add one; `nothing`, where no element has focus, is a role of its own that no element
 * has.
 */
export function matchesStop(found: string, expected: string): boolean {
  const here = readStop(found);
  const there = readStop(expected);
  if (here.role !== there.role) return false;
  if (there.name === undefined) return true;
  return here.name !== undefined && containsWords(normalize(here.name), normalize(there.name));
}

/**
 * Stops that a list of expected stops takes in any order, each exactly once. 2.4.3 asks that focus
 * follow the order that the page shows, not that of the markup, so where a fix may reorder the
 * markup of a few controls to match what shows, the flows list those controls as a group.
 */
export interface AnyOrder {
  readonly anyOrder: readonly string[];
}

/** An expected stop, or a group of stops in any order. */
export type Expected = string | AnyOrder;

/** A group of stops that a list of expected stops takes in any order, each exactly once. */
export function anyOrder(...stops: readonly string[]): AnyOrder {
  return { anyOrder: stops };
}

/** The number of stops that a list of expected stops stands for. */
export function stopCount(expected: readonly Expected[]): number {
  return expected.reduce(
    (sum, item) => sum + (typeof item === 'string' ? 1 : item.anyOrder.length),
    0,
  );
}

/**
 * Checks stops one by one against a list of expected stops: each call takes the next stop found,
 * and returns `null` when it is where the list expects it, or what went wrong. A group takes its
 * stops in any order, each once, before the list goes on.
 */
export function stopChecker(expected: readonly Expected[]): (found: string) => string | null {
  let index = 0;
  let left: string[] = [];
  return (found) => {
    if (left.length === 0) {
      const item = expected[index];
      if (item === undefined) return `a stop past the ${String(stopCount(expected))} expected ones`;
      index += 1;
      left = typeof item === 'string' ? [item] : [...item.anyOrder];
    }
    const match = left.findIndex((stop) => matchesStop(found, stop));
    if (match === -1) {
      return left.length === 1
        ? `not on ${left[0] ?? ''}`
        : `not on any of ${left.join(', ')}, which come in any order`;
    }
    left.splice(match, 1);
    return null;
  };
}

/** Whether a list of stops matches the expected list, stop by stop and in the same number. */
export function matchesStops(found: readonly string[], expected: readonly Expected[]): boolean {
  const check = stopChecker(expected);
  return found.length === stopCount(expected) && found.every((stop) => check(stop) === null);
}
