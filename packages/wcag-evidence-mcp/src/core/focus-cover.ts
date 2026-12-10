// The verdict of 2.4.11 (ADR 0007, as ADR 0013 amends it): whether the focused element is entirely
// hidden, from what the driver read over it. Either of two methods decides, as the trial of ADR 0007
// inferred: each one missed a case that the other saw.

import type { Box, Coverage } from './browser.ts';
import type { ElementKey } from './element-key.ts';

/** The points of the grid of points between the edges, on each side: 5, as in the trial of ADR 0007. */
export const GRID = 5;

// The cells on each side of the element's part in the viewport that the rectangles of the layers
// must cover: 10 by 10, as the trial of ADR 0007 measured them, finer than the grid of points, so
// that a gap between two layers shows.
const CELLS = 10;

/** How many points the grid of points reads: those of `GRID` and one line at each edge. */
export const GRID_POINTS = (GRID + 2) ** 2;

/**
 * Where a grid puts its points along one side of the element's part in the viewport, from `start`
 * to `end`: `count` at the centers of equal steps, as the trial of ADR 0007 measured them, and one
 * on the outermost whole line of pixels at each edge, so that an element that shows a strip along
 * an edge holds a point (ADR 0013). Chromium tests the square of one pixel whose top left corner
 * is the point: a whole coordinate tests that one line of pixels, and a point half a pixel in
 * already reaches the next one, which can be a layer's (observed on 2026-12-09). The line at the
 * end is the last that ends at or before `end`, since one that crosses it tests what lies beyond.
 * A side that holds no whole line of pixels gets its middle at each edge.
 */
export function gridLine(start: number, end: number, count: number): number[] {
  const size = end - start;
  const steps = Array.from({ length: count }, (_, index) => start + (size * (index + 0.5)) / count);
  const middle = start + size / 2;
  const first = Math.ceil(start);
  const last = Math.floor(end) - 1;
  return first <= last ? [first, ...steps, last] : [middle, ...steps, middle];
}

export interface CoverVerdict {
  /** Whether the element is entirely hidden: no point shows it, or the layers cover every cell. */
  readonly hidden: boolean;
  /** The fraction of the element's rectangle inside the viewport, from 0 to 1. */
  readonly inViewport: number;
  readonly points: number;
  /** The points where the element, or what stands for it, comes before any layer that paints. */
  readonly pointsOnElement: number;
  /**
   * What hides it: the element on top at most points, or, when the points pass through, the
   * positioned layer whose rectangle covers most of it. Null exactly when it is not hidden.
   */
  readonly layer: ElementKey | null;
}

/**
 * The verdict on an element from what lies over it, or null for an element with no area, such as
 * an empty link, or with no part in the viewport, such as a link that stays off screen: it has no
 * grid, and nothing covers it. Whether such an element shows its focus is a question of 2.4.7.
 */
export function coverVerdict(coverage: Coverage): CoverVerdict | null {
  const { box, viewport } = coverage;
  const area = box.width * box.height;
  if (area <= 0) return null;
  const visible = {
    left: Math.max(0, box.x),
    top: Math.max(0, box.y),
    right: Math.min(viewport.width, box.x + box.width),
    bottom: Math.min(viewport.height, box.y + box.height),
  };
  const width = Math.max(0, visible.right - visible.left);
  const height = Math.max(0, visible.bottom - visible.top);
  if (width * height <= 0) return null;
  const points = coverage.points.length;
  const pointsOnElement = coverage.points.filter((key) => key === null).length;
  // Rounded to hundredths, and never to 0: some of it is in the viewport.
  const inViewport = Math.max(0.01, Math.round(((width * height) / area) * 100) / 100);
  const verdict = { inViewport, points, pointsOnElement };
  if (points > 0 && pointsOnElement === 0) {
    const atPoints = new Map<ElementKey, number>();
    for (const key of coverage.points) if (key !== null) add(atPoints, key);
    return { ...verdict, hidden: true, layer: mostOften(atPoints) };
  }
  // An element that draws nothing, as Material's native inputs, is shown by the elements beside it,
  // and the layer that shows its focus lies over it: the layers inside its parent do not count for
  // it, as ADR 0007 decides.
  const layers = coverage.draws
    ? coverage.layers
    : coverage.layers.filter(({ inParent }) => !inParent);
  // The points pass through a layer, as one with pointer-events: none: the rectangles of the layers
  // decide, together, as several can cover the element between them.
  const inCells = new Map<ElementKey, number>();
  const columns = gridLine(visible.left, visible.right, CELLS);
  const rows = gridLine(visible.top, visible.bottom, CELLS);
  let covered = 0;
  for (const y of rows) {
    for (const x of columns) {
      const over = layers.filter(({ box: layer }) => contains(layer, x, y));
      if (over.length > 0) covered += 1;
      for (const { key } of over) add(inCells, key);
    }
  }
  const hidden = covered === rows.length * columns.length;
  return { ...verdict, hidden, layer: hidden ? mostOften(inCells) : null };
}

function contains(box: Box, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
}

function add(counts: Map<ElementKey, number>, key: ElementKey): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** The key counted most often, the first one counted on a tie. */
function mostOften(counts: ReadonlyMap<ElementKey, number>): ElementKey | null {
  let best: ElementKey | null = null;
  let most = 0;
  for (const [key, count] of counts) {
    if (count > most) [best, most] = [key, count];
  }
  return best;
}
