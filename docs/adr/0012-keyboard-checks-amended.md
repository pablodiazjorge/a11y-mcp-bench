# 0012. Keyboard checks: four amendments to ADR 0007

- **Status:** Accepted
- **Decided:** 2026-12-08

## Context

[ADR 0007](0007-keyboard-checks.md) fixed the keyboard checks of `audit_route`. There, the walk is the server's pass through the page with Tab and then Shift+Tab; a finding of 2.1.1 (rule `click-not-reachable`) is an element with a listener of click or pointer events that the walk does not reach; `notChecked` lists the criteria that a call could not check in full; and each finding carries a measurement, the numbers behind its verdict. Run on the reference app, `fixtures/shop`, with defects seeded into copies of it, the checks gave results that miss a defect, contradict the rest of the output or point away from the cause, in the cases below.

The facts below were observed on 2026-12-08 in Chrome Headless Shell 159.0.8154.6, driven by `playwright-core` 1.65.1 with the server's browser settings, on Windows 11, at a window of 1280 by 720 CSS pixels, the one that the server used before it moved to 1280 by 800. Only the checkout case and the clean app were run at 1280 by 800, as their items say. Each case ran once, on the app's production build. What was read or inferred is marked as such.

- **2.1.1: controls whose action is native.** With `tabindex="-1"`, the product page's "Add to cart" (a submit button), its size guide's `<summary>` and the catalog's "Apply filters" (a submit button) gave no finding. None of them has a listener of click or pointer events: the browser submits the form or opens the disclosure itself, and the rule of ADR 0007 reads listeners only.
- **2.1.1: content that Escape closes.** In a dialog of the Angular CDK open at load, a link with `tabindex="-1"` gave no finding either. The walk presses Escape inside the dialog's cycle of focus, as ADR 0007 decides, the dialog closes, and the click targets, the elements that the 2.1.1 check reads as clickable, are read once the walk ends, when the dialog is gone. The dialog's other link, which Tab did reach, was not among the targets either.
- **2.1.1 behind a trap.** With a trap in the catalog's search field, the call gave the trap (2.1.2), 12 findings of 2.1.1 on the product cards, the pagination and the "Clear filters" button, all after the trap in document order, and listed 2.1.1, 2.4.3, 2.4.7 and 2.4.11 in `notChecked`. The 12 findings come from the trap alone, and `notChecked` already says that the findings of 2.1.1 are partial.
- **2.4.7: content that appears when focus leaves.** In the checkout, with the focus indicator removed from its six fields (five text fields and a select), the call gave 3 findings of 2.4.7, where 6 were expected:
  - the email and the name, in the window at load, against the frame at load: 0 changed pixels;
  - the postal code, against the frame once focus left: 0 changed pixels;
  - the street, the city and the country, against the frame once focus left, differed by 55 to 71 pixels, so they passed. Leaving an empty required field shows its error message right below it, inside the crop, the element's box plus a 12 px margin that 2.4.7 compares between a frame with focus and a frame without it. ADR 0007 names this limit among its consequences: anything that changes inside the crop after the frame without focus passes an element with no indicator.
  - At 1280 by 800, the call gave 4 findings: the street is in the window at load and fails against the frame at load, and the city and the country still pass against the frame once focus left.
- **2.4.3: a positive `tabindex`.** With `tabindex="1"` on "Add to cart", focus goes to it first and then jumps back to the skip link. The finding names the skip link, where the jump lands, 428 px up and 641 px to the left; the button with the positive `tabindex`, which causes the jump, appears nowhere in the output.
- **The clean app** has no element that the browser activates natively with a negative `tabindex` (read in its templates): its `tabindex="-1"` sits on the main region and on four headings that code focuses. Its radio buttons form two groups, the categories of the catalog and the delivery options of the checkout, and Tab stops at one radio button of each group in the app's keyboard-only end-to-end flows (observed). With the rules below, at 1280 by 800, it gives no finding on its five routes, `/catalog`, `/product/linen-shirt`, `/cart?mock=cart`, `/cart/added?mock=cart` and `/checkout?mock=cart` (observed). Reading every target at load gave one on `/cart/added`: the backdrop of the Angular CDK's dialog, open at load, whose click listener closes the dialog, as Escape and the dialog's own button do. Escape removes the backdrop, so, read at load, it was a target that Tab never reached (observed). That is why only the native targets are read at load.

## Options considered

- **2.1.1, which elements:**
  - those with a listener of click or pointer events, as now: blind to what the browser activates by itself;
  - those, plus the elements that the browser activates natively, when Tab does not reach them: catches the three controls above, at the risk of a control that is out of the Tab order on purpose because another one does its job;
  - every element with a negative `tabindex`: also headings and containers that code focuses, which are not controls.
- **2.1.1, when to read the targets:**
  - once the walk ends, as now: loses what Escape closed;
  - every target at load, before the first key, with the location of each read then, and again once the walk ends: keeps what Escape closes, but also a listener whose job Escape does too, as the backdrop of a dialog that closes it on a click, a finding on the clean app (observed);
  - the native targets at load, and every target once the walk ends: keeps the native controls that Escape closes, and, as ADR 0007 does, loses a target with a listener alone there.
- **2.1.1 behind a trap:**
  - keep every finding, as now: findings that `notChecked` contradicts;
  - drop the findings of the targets after the trap in document order: the output agrees with `notChecked`;
  - mark them with a field: the agent reads the reason, at the cost of a field in the contract;
  - one finding for them all: less output, at the cost of a finding with no single element.
- **2.4.7, the frame without focus:**
  - as now: passes an element whose neighbor appears or moves inside the crop;
  - a smaller margin: loses an outline drawn away from its element, as 4 px did in the trial of ADR 0007;
  - leave out of the comparison what appeared or moved between the frame without focus and the frame with focus: keeps the margin, at the cost of reading the boxes of the elements in both frames;
  - a frame taken just before the key that gives focus: does not show an element outside the window at load, which is why ADR 0007 took the frame once focus leaves.
- **2.4.3, where the finding points:**
  - at the element that the jump reaches, as now, with the stop before the jump added to the measurement;
  - at the stop before the jump when it has a positive `tabindex`: two locations for one rule;
  - always at the stop before the jump: moves every finding of 2.4.3.

## Decision

### 2.1.1 Keyboard

- **Which elements.** The targets of ADR 0007, those with a listener of click or pointer events, plus the elements that the browser activates natively:
  - `a` with `href`, `button`, `input` other than `type="hidden"`, `select` and `textarea`;
  - the `summary` of its `details` (its first `summary` child);
  - an editable element (an element whose content is editable and whose parent's is not).

  An element of these kinds, whether the page listens to its clicks or not, does not count when it matches `:disabled`, which also covers the controls inside a disabled `fieldset`, or is inert. Text fields and `textarea` with `readonly` are left out, and so are a control with `pointer-events: none`, which no click reaches, and one inside `aria-hidden="true"`: the server reports such a control when Tab reaches it (axe-core's `aria-hidden-focus`, 4.1.2), and the usual fix takes it out of the Tab order, as with an Angular link with `routerLink`, which has a listener. An element of another kind with a listener alone keeps the rule of ADR 0007. For either kind, a target counts as rendered when `checkVisibility` finds it visible, so the content of a closed `details` does not count, and one outside an open modal dialog does not count either, since HTML makes it inert. Both kinds of target go through the same rule: a finding when the walk reached neither the element nor an ancestor or a descendant of it.

- **The exclusions of ADR 0007 stay,** and the groups whose members move focus among themselves, with a roving tabindex (one member in the Tab order, the arrow keys move among the rest), add `toolbar` and `radiogroup`.
  - In a composite widget of ADR 0007, the member that holds a target is the target itself or its nearest ancestor with a member's role, as the cell of a grid that holds a link in the pattern of the ARIA Authoring Practices; the group counts as reached when the walk reached an element held by one of its members.
  - A member of a `toolbar` or a `radiogroup` is any target inside it, whatever its role, explicit or implicit; the group counts as reached when the walk reached any element inside it.
  - Radio buttons form a group when they share a `name` and a form owner in the same document or shadow root, as HTML defines a [radio button group](https://html.spec.whatwg.org/multipage/input.html#radio-button-group); the group counts as reached when the walk reached one of them.
  - The new native targets include buttons and radio buttons, which those groups keep out of the Tab order on purpose, so a reached group gives no finding.
- **When.** The native targets are read at load, before the first key, each with its location and whether it is rendered, disabled or inert then; every target is read once the walk ends, as ADR 0007 decides. A target in either list counts, judged by what was read when the page still held it. A target with a listener alone is not read at load: the backdrop of a dialog, whose click closes it as Escape does, would give a finding. A target read at load that the page no longer holds once the walk ends counts only when the walk pressed Escape, which removes content such as a dialog: a page can also replace a node by a copy that Tab reaches, and the node read at load is then no target.
- **Behind a trap.** When Tab ends in a trap, no finding of 2.1.1 goes out for a target after the trap's first stop in document order; 2.1.1 stays in `notChecked`, as now. A target before the trap still gives its finding.
- **The measurement** says whether the element is one that the browser activates natively, besides the kinds of listener of ADR 0007.

### 2.4.7 Focus Visible

- **What moved is left out.** The comparison leaves out the pixels of every element that appeared or moved between the two frames: one that the frame without focus holds and the frame with focus does not, or holds at another place, read from the boxes of the elements in both frames. The element, its ancestors and its descendants are never left out, nor is what only the frame with focus holds, which can be the indicator itself.
- **An element whose whole crop is left out** cannot be compared, and 2.4.7 goes to `notChecked`.
- **The measurement** adds how many pixels of the crop were left out.

### 2.4.3 Focus Order

- **The location** stays at the element that the jump reaches, as ADR 0007 decides.
- **The measurement** adds the stop before the jump: its selector, under `fromPage`, the field that marks text taken from the page as untrusted ([ADR 0006](0006-untrusted-page-text.md)).

### Why

Each change removes a case where the output missed a defect, contradicted itself or hid the cause, and keeps the rest of ADR 0007: the walk, its keys, its cap and the frames that it compares. The amended checks, with the targets read and located at load and the boxes read at each capture, took 7.1 s where those of ADR 0007 took 7.0 s on a page of 40 buttons with the twelve criteria, and 43.3 s where they took 42.7 s on one of 300 buttons with the five keyboard criteria (measured on Windows); denser pages were not measured. Leaving out what moved, rather than a smaller margin, keeps the outlines drawn away from their element that the trial of ADR 0007 needed the margin for. The location of 2.4.3 stays, so the findings of a page whose order is reversed in its layout keep pointing where they did, and the origin covers the case of a positive `tabindex`.

## Consequences

- The tool contract changes: the measurements of 2.1.1, 2.4.3 and 2.4.7 gain a field each, and the server's tests and `docs/tools.md` with them.
- 2.1.1 finds controls whose action is native, and those of content that Escape removes.
  - A target with a listener alone inside content that Escape removes, such as a clickable `div` with `tabindex="-1"` in a dialog open at load, gives no finding, as with ADR 0007.
  - A modal that Escape hides without removing it, as Bootstrap's does, keeps its targets in the page, which are judged once the walk ends, when they are not drawn: they give no finding.
  - A control of those kinds hidden from assistive technologies and out of the Tab order gives no finding of 2.1.1, though a mouse reaches it; an element of another kind with a listener alone still does, as with ADR 0007.
  - It can also give a finding for a control kept out of the Tab order on purpose because another control does its job, which passes 2.1.1: a person confirms it, as with every heuristic of ADR 0007.
  - A library whose roving tabindex groups native controls under another role than those listed, or under none, gives findings too.
  - The exclusion takes a `radiogroup` whole: a radio button that Tab does not reach, of another `name`, inside a `radiogroup` with a member reached, gives no finding.
- Behind a trap, the agent sees the trap and `notChecked`, and no longer the controls that the trap hides.
- 2.4.7 no longer passes a field because its error appears when focus leaves.
  - An indicator that moves, or that a neighbor that moves overlaps, can be left out with it, and gives a finding.
  - Reading the boxes of every element in each frame without focus takes time, measured with the rest of the changes in Why.
  - A page that does not settle, with animations beyond the cap of 1 s or a carousel, leaves more crops out, and so puts 2.4.7 in `notChecked` more often.
  - A change inside a box that does not move, such as new text, still counts as a change, and passes an element with no indicator, as the limit of ADR 0007 says.
- 2.4.3 shows where a jump starts, so the cause of a jump back that a positive `tabindex` makes can be found from the output.
- The strata of the seeded defects rest on what the server reports ([ADR 0011](0011-seeding-defects-as-patches.md), decision 5), so each defect of the catalog is audited again with the amended server. The expected result, inferred and to be confirmed by that audit: no stratum changes, and the notes of three trap defects, which describe the findings of 2.1.1 behind the trap, do.
- Every fact above comes from Windows and from one app; the findings that these changes add were not tried on another library. The exclusions of 2.1.1 were written for Angular Material in ADR 0007, and the new groups were not tried on it.
- Once this record is accepted, the `Status` of [ADR 0007](0007-keyboard-checks.md) names and links it: "Accepted, amended by ADR 0012".
