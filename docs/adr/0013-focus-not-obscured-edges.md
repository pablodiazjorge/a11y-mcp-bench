# 0013. Focus Not Obscured: a line of points at each edge of the grids

- **Status:** Accepted
- **Decided:** 2026-12-09

## Context

[ADR 0007](0007-keyboard-checks.md) defines when a focused element is entirely hidden, for 2.4.11 Focus Not Obscured (Minimum): no point of a grid of 5 by 5 over its visible part falls on it, skipping layers that paint nothing, or the rectangles of the positioned layers that paint cover it. The server checks the rectangles at the centers of a grid of 10 by 10 cells over the same part, as the trial of ADR 0007 measured them. Both grids put their points at the centers of equal steps, so the outermost points lie a tenth of the side in from each edge for the points, and a twentieth for the cells. 2.4.11 fails only when the element is hidden entirely ([Understanding 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)), so an element that shows a strip along an edge passes.

The facts below were observed in Chrome Headless Shell 159.0.8154.6, driven by `playwright-core` 1.65.1 with the server's browser settings, on Windows 11, at a window of 1280 by 800 CSS pixels.

- **A thin strip counts as hidden.** On 2026-12-08, a button 40 px tall that showed 1 px below a fixed header gave a finding of 2.4.11, and one that showed 5 px did not: the rows of points sit 4 px in from its edges. On the server's test page of 2.4.11, a checkbox of Angular Material that showed 1 px below a header, and a link 24 px tall that showed 2 px above a notice, gave findings too. Until this record, that page was sized so that no element showed such a strip, and the scope page named the limit.
- **The hidden suite shares the blind spot.** Its check of 2.4.11, in `fixtures/shop-e2e/support/keyboard.ts`, uses the same two grids, and the seeded defects `order-sticky` and `header-sticky` rest on it: a page with a strip that shows would fail its flows.
- **How Chromium tests a point** (2026-12-09). `elementsFromPoint`, which the server and the hidden suite call, tests the one-pixel square whose top-left corner is the point: on a button from y = 719 to 759 under a fixed footer from y = 720, it gave the button on top at y = 719 and the footer at y = 719.1. A point on a whole coordinate tests one line of pixels; a point half a pixel in already reaches the next. On a button from y = 41.5 to 81.5 above another, it gave the first at y = 80 and the second at y = 81.

## Options considered

- **Keep the grids and name the limit,** as now: a strip narrower than a tenth of the side counts as hidden, on the server and in the hidden suite.
- **Finer grids,** such as 10 by 10 points: a strip narrower than a twentieth still falls between them, at four times the reads per stop.
- **A line of points at each edge of both grids:** a strip that holds a whole line of pixels along any edge holds a point, at 24 more reads per stop for the points.
  - Half a pixel in from each edge: reaches the next line of pixels too, which a layer can own, so a strip of one pixel at the top or on the left still counts as hidden (observed).
  - On the outermost whole line of pixels inside the element's visible part: tests that line alone.

## Decision

- **A line of points at each edge.** Both grids of the definition of ADR 0007 gain a row of points at the top and at the bottom of the element's part in the viewport, and a column at the left and at the right, on the outermost whole line of pixels inside that part: the line that starts at the first whole coordinate at or after its start, and the line that ends at the last whole coordinate at or before its end; when the part holds no whole line of pixels on that side, the line goes through its middle. The points stay where ADR 0007 puts them between those lines.
- **The sizes.** The grid of points becomes 7 by 7, 49 points, and the rectangles of the layers must cover every point of a grid of 12 by 12. The rest of the definition stays: what a point shows, which layers count and how the rectangles cover the element together.
- **One definition for the server and the hidden suite,** as before: the server's check, in `packages/wcag-evidence-mcp`, and the suite's, in `fixtures/shop-e2e`, change together.

### Why

A strip of one pixel is the narrowest part of an element that shows, and 2.4.11 passes an element that shows any part. The limit gave findings on correct pages, which an agent would try to fix, and would have failed the hidden suite where nothing was wrong. Only the edges change, so the points inside keep the verdicts of the trial of ADR 0007.

## Consequences

- The tool contract changes: `points` and `pointsOnElement` count up to 49, and `docs/tools.md` with them.
- An element that shows a strip along an edge gives no finding of 2.4.11, and passes the hidden suite, when the strip holds a whole line of pixels (any strip of 2 px or more does). A strip that holds no whole line of pixels still counts as hidden, and so does a strip in the middle of the element, between two layers, narrower than a step of the grids, as with ADR 0007.
- Each stop reads 24 more points, in the same call to the page; the added time was not measured.
- The seeded defects of 2.4.11, `order-sticky` and `header-sticky`, are verified again with the amended suite.
- Once this record is accepted, the `Status` of [ADR 0007](0007-keyboard-checks.md) names and links it, as it does [ADR 0012](0012-keyboard-checks-amended.md).
