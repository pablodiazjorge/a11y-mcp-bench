# Seeded defects

Each folder here is one accessibility defect that a task of a study or of the pilot seeds into a clean copy of the reference app, `fixtures/shop` ([ADR 0011](../../docs/adr/0011-seeding-defects-as-patches.md)). The agent under test never receives this folder, which holds the defects and their hidden tests. The hidden tests decide whether a task is fixed, and the agent never sees them: the end-to-end flows of `fixtures/shop-e2e` (the hidden suite) and, when those do not catch a defect, its own test.

Today it holds 57 defects:

- **the study's 48,** of kind `study`, from its four strata, each at its target ([ADR 0011's decision 1](../../docs/adr/0011-seeding-defects-as-patches.md#1-48-tasks-as-the-target-up-to-60-with-5-runs-per-task-and-condition)):
  - 19 of the axe-core stratum, defects that axe-core reports;
  - 17 of the keyboard and focus stratum, defects that only the server's keyboard check reports;
  - 7 of the Angular context stratum, defects whose fix goes in a file other than that of the component that the finding names, or needs an Angular API ([decision 5](../../docs/adr/0011-seeding-defects-as-patches.md#5-the-twelve-criteria-with-quotas-and-a-rule-for-the-stratum));
  - 5 controls, defects that neither axe-core nor the server reports at any URL of the app;
- **the pilot's eight,** of kind `pilot`, named `pilot-*`: the pilot is the small trial run before the study ([ADR 0002](../../docs/adr/0002-methodology.md)), and it takes two defects of each stratum, or kind of task ([ADR 0011's decision 8](../../docs/adr/0011-seeding-defects-as-patches.md#8-eight-pilot-defects-two-per-stratum));
- **`example-description-contrast`,** of kind `example`, which shows the format and never enters the study or the pilot.

## The format

A defect's folder, named after its id, holds:

- **`defect.patch`:** a unified diff of the app's source, as `git diff` writes it from the root of the repository, with LF line endings. It changes only existing files under `fixtures/shop/src/`, and no unit test (`*.spec.ts`), since the agent sees the unit tests as they are.
- **`metadata.json`:** what the catalog and the report need, checked by the schema in [`bench/src/defects/schema.ts`](../../bench/src/defects/schema.ts):
  - `id`, the folder's name; `kind`, `study`, `pilot` or `example`;
  - `stratum`, the kind of task: `axe-core`, `keyboard-and-focus`, `angular-context` or `control`, the first that holds in the rule of [ADR 0011's decision 5](../../docs/adr/0011-seeding-defects-as-patches.md#5-the-twelve-criteria-with-quotas-and-a-rule-for-the-stratum);
  - `criteria`, the WCAG criteria that it breaks, among the [twelve that the server covers](../../docs/wcag-2.2-scope.md);
  - `route`, the page that the task statement names, such as `/product/linen-shirt`, or `every page` for the header, the footer or the skip link.
    - a defect that shows only in a state of the app's mock API, the fake back end whose states a `?mock=` parameter loads ([ADR 0010, decision 4](../../docs/adr/0010-reference-app-architecture.md#4-a-mock-api-in-an-interceptor)), names the URL of that state, with one `?mock=` value and no other parameter, such as `/cart?mock=cart`, since every state to audit has a URL ([decision 7](../../docs/adr/0010-reference-app-architecture.md#7-every-state-to-audit-has-a-url)). The value must show the defect as the page loads: `?mock=order-error` shows its error only after the order is sent, so it does not qualify;
    - a control may sit in a state that only an action shows, which no URL loads and so no audit at load sees, such as a tab that the user has not chosen, the closed size guide or the order's confirmation; its route names the page where that action starts, such as `/checkout?mock=cart` for the confirmation;
    - the errors of a form's fields and their summary stay out, since no defect goes in a field's error ([ADR 0010, decision 3](../../docs/adr/0010-reference-app-architecture.md#3-signal-forms-with-a-field-component-of-the-app));
  - `cause`, the component and the file where the fix goes;
  - `site`, where the defect sits: its criterion, mechanism, template and element. The element is the one where the defect shows in the state that the route loads (so the loading state's defect names `.message`) or, for a control, in the state that its action shows. It is written as a CSS selector, so that the catalog's rules compare two defects by the same text: all its classes in the template, such as `.remove` or `.action.primary`, or its tag when it has no class, such as `input`; a component's host element (its own tag, as the parent's template writes it) by that tag, such as `app-load-state`, whatever classes it has, with the parent's template as the site's template; several elements are joined by a comma, as `input, select`. Two defects with the same criterion, mechanism and template are near-duplicates, and a pilot defect may not sit on the same element of the same template as a study defect;
  - `expectedFailures`, the hidden tests that pass on the clean app and fail with the defect, each named as `file > describe > test` from the root of the repository;
  - `ownTest`, whether the folder holds `defect.test.ts`;
  - `sharedWithServer`, whether a hidden test that catches it shares a definition (`definition`) or the pinned axe-core version (`axeCore`) with this project's server, so that the report can tell the two groups apart, since such a test may favor B, the condition with this project's server ([ADR 0002](../../docs/adr/0002-methodology.md#consequences));
  - `note`, optional: anything a reader of the catalog needs, such as what a later defect may reuse.
- **`defect.test.ts`,** when the hidden suite of `fixtures/shop-e2e` does not catch the defect: its own hidden test. A control needs a deterministic test like any defect, and a flow of the suite that catches it is one ([ADR 0011's decision 10](../../docs/adr/0011-seeding-defects-as-patches.md#10-a-validator-checks-every-defect-and-the-agents-copy-carries-no-trace)). A defect may also expect a test that another defect brings, as `product-facts-divs` does with that of `facts-description-list`, on the same site, and `size-guide-contrast` with that of `size-chart-contrast`, which its opacity also fails. The test runs with the end-to-end flows, imports only their support, `fixtures/shop-e2e/support/`, and passes on the clean app.

## Adding a defect

1. Change the app's source, and write the patch: `git diff --output=fixtures/defects/<id>/defect.patch -- fixtures/shop/src`. Git writes the file itself, so no shell changes its encoding or its line endings.
2. Undo the change with `git apply -R fixtures/defects/<id>/defect.patch`, so that the app in the repository stays free of defects and no other work is lost.
3. Write `metadata.json`, and `defect.test.ts` if the defect needs one.
4. Run `npm run defects -- check`, then `npm run defects -- verify <id>`, and, once each failing hidden test is checked to fail for the defect's reason, copy them into `expectedFailures`; run `verify` again.
5. The reviewer of the change checks that no comment, name or text of the patched files points at the defect ([what the checks do not cover](#what-the-checks-do-not-cover)).

## The commands

| Command                              | What it does                                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run defects -- list`            | Lists the defects, with their kind, stratum, criteria and route                                                                                                   |
| `npm run defects -- check`           | Checks every metadata file and patch, and the rules of the catalog that need no build; `npm run ci` runs them                                                     |
| `npm run defects -- apply <id>`      | Applies a defect to a clean copy of the app outside the repository, and prints where                                                                              |
| `npm run defects -- remove <folder>` | Removes a copy that `apply` made                                                                                                                                  |
| `npm run defects -- verify <id>`     | Verifies a defect on a clean copy of the app; `verify --all` verifies each one, and `verify --all --shard <k>/<n>` the k-th of n parts of the catalog, as CI does |

A copy borrows the repository's installed packages through a link (a junction on Windows), so it builds without an install. Delete a copy only with `remove`, since another tool that follows the link could delete the repository's packages. A `verify` that is interrupted leaves its copy in the system's temporary folder, in a folder named `a11y-mcp-bench-defect-*`; remove it with `npm run defects -- remove <folder>`.

`verify` first builds a clean copy of the app and runs the hidden suite on it, once for all the defects that it verifies: a failure there stops it as a failure of the tools, never as a verdict on a defect. Then, for each defect, it applies the patch to a copy of its own, which must hold the same app as the clean copy (`verify` compares a digest of their files), builds, lints and runs the unit tests and the hidden suite again; the hidden suite and the defects' own tests must not have changed since the clean app's run either. The clean app takes about 22 s, once, and each defect about 30 s, two thirds of it in the hidden suite (measured on Windows with Node 26). The first run on a machine is slower, about 50 s for its first defect: Node's compile cache in the temporary folder is still empty, and the installed packages are read from disk for the first time. It needs Chromium (`npm run browser:install`).

## In CI

The workflow `.github/workflows/defects.yml` runs `verify --all` in six parts at once (`--shard 1/6` to `6/6`):

- **on a pull request,** on Ubuntu, when it changes something that a verdict depends on: the app, its hidden flows, the defects, their tooling, the static server that the flows import, the installed packages, the settings of Node, npm and git, or the workflow itself. The job `defects-result` sums up the parts, and passes too when the pull request changes none of those and the parts are skipped, so it can be the check that a pull request requires;
- **on every push to `main` and by hand,** on Ubuntu and on Windows. The Windows parts run only on `main` and by hand, so they never block a pull request; the defects were written and verified on Windows, and a verdict that differs between the two systems is a question for the author.

## The ground truth

`fixtures/defects/ground-truth.json` holds, for each defect of the study and of the pilot, what a task needs to seed it and to score a fix: its kind, stratum, criteria, route, cause, site, expected failures and `sharedWithServer`, and the SHA-256 of its patch and of its own test. It also holds the SHA-256 of each file of the hidden suite that git tracks, on which the expected failures depend, and the number of tasks of each kind by stratum. The harness, the grader and the report will read it, and the study's lock, which freezes the study's inputs before its first run, will hash it.

`npm run gen` writes it from the folders of the defects; never edit it by hand. A test fails when it differs from what the catalog gives, so run `npm run gen` after changing a defect or the hidden suite.

## What the checks enforce

- **The patch** (`check`, and `git apply --numstat` before a copy is patched, which reads the patch as git applies it): only `git diff` sections of existing files under `fixtures/shop/src/`, no unit test, and nothing between them that git could read as another change.
- **Line endings** (`verify`): every text file of the copy has LF line endings before the patch, since an editor may save one with CRLF in the working tree without `git status` showing it, and the files that the patch changes keep LF after it. The patch applies as written, whatever the machine's git settings (`core.autocrlf` or the `apply.*` whitespace settings). A file whose line endings differ from the rest draws the agent to it, to the defect's file or away from it, so `verify` stops on a CRLF line ending as a failure of the tools, not of the defect. The check skips symbolic links: `npm run check:repo` refuses one in the repository, and `git apply` does not patch through one.
- **The catalog** (`check`), for study and pilot defects:
  - at most the split of 60 tasks per stratum (24, 21, 9 and 6), and 2 pilot defects per stratum;
  - in the axe-core and the keyboard and focus strata, at most a third of the stratum per criterion, counted on the stratum's study defects and never on fewer than its target (19 and 17), a cap never under 2; the other two strata are too small for this cap;
  - at most 20% of the catalog per component's template, counted on the study defects and never on fewer than 48;
  - no near-duplicates, and no pilot defect on the same element of the same template as a study defect: two sites of one template clash when they share any element of their lists.
- **Every defect** (`check`): an axe-core or a keyboard and focus defect is fixed in the component's template where it sits, since rule 2 of decision 5 makes any other an Angular context defect; its route is a page of the app, read from its router, with at most one `?mock=` value among the modes of the mock API, read from its source; and an expected failure in another defect's folder names a defect of the catalog that has its own test, since that test runs only while its defect stays.
- **A defect** (`verify`) is rejected when its patch does not apply cleanly or the app does not build; when the lint or a unit test fails, which would give it away; when no hidden test fails; when the hidden tests that fail are not exactly its `expectedFailures`; and when a comment of a patched file names one of its criteria or a length that the patch takes away.

## What the checks do not cover

- **Other comments and names** that point at the defect: the reviewer of the change checks them.
- **The stratum and the cause:** no check runs axe-core or the server, so they are the author's claim, checked with an audit of the route (for a control, that neither reports anything there), until the pilot or the harness shows them.
- **Why a hidden test fails:** `verify` checks which tests fail, not why; the author checks each one before listing it.
- **Whether the route shows the defect as the page loads,** with or without a `?mock=` value: `check` reads only that the page and the value exist, so the author checks it with an audit of the route.
- **The minimum of 2 defects per criterion with sites:** it needs the final catalog and the list of the criteria that have sites, so the review of the catalog checks it.
- **The agent's copy** with no trace of the patch (no `.git`, cache, `dist/` or patch, LF line endings in every file, and the same time on every file): the harness that makes that copy ensures it.
