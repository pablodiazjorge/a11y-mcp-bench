# 0011. Seeding defects as patches

- **Status:** Accepted; its decision 7 is amended by [ADR 0014](0014-run-isolation-and-agent-adapter.md), and its decisions 1, 3 and 9 by [ADR 0017](0017-study-1-analysis-and-preregistration.md)
- **Decided:** 2026-12-05

## Context

Study 1 gives a coding agent a copy of the reference app with one accessibility defect seeded in it, and measures how often the agent fixes it under each condition. This record fixes how the defects are made and seeded, how many tasks the study plans and what the agent sees, before the first defect is written. A task is one defect; a run is one attempt at one task under one condition.

Five records already bind it:

- **[ADR 0001](0001-scope-and-non-goals.md):** study 1 plans three conditions, no MCP server (A), this project's server (B) and a third-party server (C), and the author writes B.
- **[ADR 0002](0002-methodology.md):** a preregistration (the study plan, published in advance) fixes the tasks and the analysis; only tests decide whether a task is fixed, and no language model judges (rule 3); the agent never sees the hidden tests, and which other tests it sees is decided with the defects (rule 4); a pilot uses defects of its own (rule 5).
- **[ADR 0003](0003-monorepo-layout.md):** `fixtures/defects` holds one folder per defect, with its patch, its metadata and its test.
- **[ADR 0007](0007-keyboard-checks.md):** the audit never clicks or types, and from the page at load presses only Tab, Shift+Tab and Escape, so the server does not see what opens on a click.
- **[ADR 0010](0010-reference-app-architecture.md):** patches go on the app's source with LF line endings; every state to audit has a URL; and defects in a field's error stay out of the catalog, since neither axe-core nor the server sees them.

The facts below come from a trial on 2026-11-28, from benchmarks and papers read that day, and from the power tables ([`tables.md`](../../bench/power/tables.md), [`analyses.md`](../../bench/power/analyses.md)). The trial, on Windows and with no agent, wrote 24 sample defects as patches to the app and ran, with each, the app's build, lint and unit tests; with 18 of them, the hidden suite (`fixtures/shop-e2e`, 43 tests); and with 14, the server's `audit_route`. It also counted the app's sites, the elements of a template where a defect fits, and timed the scoring of a task. Each fact says whether it was observed, read or inferred.

- **Patches.** The 24 applied with `git apply`, reverted with `git apply -R`, and the app built with each; they had 10 to 31 lines and 382 to 1,292 bytes (observed). SWE-bench stores its fixes and tests as text diffs, and SWE-smith writes each defect as a `.diff`; two of its four ways of making one touch a single function or class (read).
- **What gives a defect away before any audit** (observed): 10 of the 24, 9 through the unit tests that the agent's copy carries and 3 through the lint (two through both). The other 14 were CSS, markup that no unit test checks, a keyboard handler and data. The unit tests check the same semantics as axe-core (inferred).
- **Traces in the copy.** The patched file kept a later time than the other 102 (observed); a git history, a build cache, `dist/` or the patch itself would also show the defect (inferred). About 52 of the app's 207 comment blocks give an accessibility reason, and 9 name 2.5.8 (target size) with the size they set (observed, by a keyword count); one sample defect had to change such a comment.
- **Hidden tests** (observed): with the defects that tools report, the hidden suite failed for the expected reason; one also failed two tests by a side effect, and one in the header 32 of the 43. Of the ten controls tried (defects that neither axe-core nor the server reports), four failed no test and two failed only by a side effect, so a control needs a test of its own; one, a poor text alternative, could only be judged by a person or a model (inferred). SWE-bench and SWE-smith require a test that the fix turns from failing to passing (read).
- **Strata overlap** (observed). A stratum is a group of tasks of one kind; the study plans four: defects that axe-core sees, keyboard and focus defects that only the server's keyboard check sees, defects whose fix needs Angular context, and controls. The same shared field component gave a defect of each of the first two kinds; in both, the finding named the template that declares the element, and the fix went in the field component.
- **Sites** (observed, at 1280×800 px): 32 Tab stops in 12 components, 22 texts of 20 characters or more, 2 images, and 6 fields with `autocomplete`, all of them in the checkout.
- **Capacity** (inferred from the sites and the sample defects). Counting no near-duplicates (decision 5) and only defects that the agent's tests do not give away, the app holds 19 to 35 defects that axe-core sees, 22 to 44 of keyboard and focus, 6 to 12 that need Angular context and 6 to 10 controls. With at most a third of a stratum per criterion and 8 pilot defects apart, 48 tasks fit, and 60 only if the Angular stratum reaches the top of its range. A cap of a quarter would leave the axe-core stratum under 19, since 1.1.1 (text alternatives) and 1.3.5 (input purpose) have almost no sites that the tests do not give away.
- **Power** (read in the tables), the chance that a test detects an effect of a given size when it is real; the tables search for 80%. In their mixed effect, the server gains +15 points on defects that axe-core sees, +25 on keyboard ones, +10 on Angular ones and none on controls. With the split of decision 1 and the controls apart, the exact McNemar test (which counts the tasks that only one condition fixed) on the majority of 5 runs (a condition fixes a task when most of its runs do) reaches 74.9% at 48 tasks and 86.1% at 60. Analyses of each task's share of fixed runs, such as the Wilcoxon signed-rank and the paired t-test, keep the 5% level and give far more power.
- **A run's cost and duration** (read, not measured here): medians of 46 to 136 s per run and 0.08 to 0.50 USD of list-price equivalent per condition in rea-lab, an earlier benchmark by the same author; 270 to 377 s and 0.56 to 0.62 USD for AccessLint (the README of `@accesslint/mcp` 0.11.1). How many runs a week a subscription allows cannot be worked out from its documentation (read).
- **Task statements** (read): SWE-bench gives the issue's text, SWE-smith warns that its wording changes the difficulty a lot, and no accessibility benchmark read publishes its statement. In [AccessLint's published comparison](https://dev.to/cameron-accesslint/accessibility-tooling-for-agentic-coding-loops-5b1h), the agent fixed 93.5% of the violations without a server, a ceiling that leaves no room to measure a gain.

## Options considered

1. **Size** (hours and dollars at rea-lab's medians; scoring a task, from its build to its hidden tests, took about 32 s, observed):
   - 40 tasks, majority of 3: 360 runs, 4.6 to 13.6 h, 29 to 180 USD; 48.1% power for the mixed effect with the tables' own split (16, 12, 6 and 6), so 80% only for about +25 points; fits with margin;
   - 48 tasks, majority of 5: 720 runs, 9.2 to 27.2 h, 58 to 360 USD; 74.9%, so 80% for about +20 points; fits;
   - 60 tasks, majority of 5: 900 runs, 11.5 to 34 h, 72 to 450 USD; 86.1%; fits only if the Angular stratum reaches the top of its range;
   - the sizes that reach 80% for the mixed effect with fewer runs, with the tables' own split, 72 tasks with the majority of 3 or 115 with one run: they do not fit in the app.
2. **Controls:**
   - in the primary test: the gain is measured over the whole catalog, at the cost of 6 more tasks for 80% power (59 instead of 53, computed with the tables' code; 68 instead of 59 with the tables' own split), which fit only if the Angular stratum reaches the top of its range;
   - out of it, with a check of their own: the primary test measures where the server can help;
   - no controls: the cheapest, but it loses the only check that a gain in B comes from the server's evidence and not from having one more tool.
3. **Runs and comparisons:**
   - one run per task: the fewest runs, but about twice the tasks, which do not fit;
   - the majority of 3 or of 5 runs, one pair per task: exact tests, whose false-positive rate stays under 5%; the majority of 5 needs fewer tasks;
   - every run as a pair: part of its power comes from false positives above 5% when a task's runs are alike;
   - a per-task test on each task's share of fixed runs, such as the Wilcoxon signed-rank or the paired t-test: keeps the 5% level and gives far more power ([`analyses.md`](../../bench/power/analyses.md));
   - B against A as the only primary comparison; B and C against A with Holm's adjustment, which splits the 5% between the two comparisons so that the first is tested at 0.025, needing 62 tasks for 80% (computed with the tables' code); or B against C, which no table models.
4. **Format:**
   - text patches on the source: what ADRs 0003 and 0010 already say, readable at a glance, though the copy must lose their traces;
   - a flag in the app per defect: every defect's code would sit in the agent's sight;
   - a branch per defect: 56 to 68 branches to keep up to date, and a history that shows the defect if it reaches the copy.
5. **Catalog:**
   - the [twelve criteria](../wcag-2.2-scope.md), with quotas: covers what the server claims; 1.1.1 and 1.3.5 have few sites;
   - only the criteria where the server adds most to axe-core: more expected effect, in a catalog built to favor B, which runs out of sites sooner;
   - no quotas: the fastest, and a choice that would look made for B.
6. **What the agent sees:**
   - every unit test and the lint, as they are: a copy like a real project's, but no defect that a test checks (53 to 101 sites, inferred);
   - the tests and lint without their accessibility checks: 86 to 139 sites, and two versions of the tests to keep;
   - the code only: the most sites, and no way for the agent to check that it breaks nothing;
   - every test but the one that would give each defect away: in between, with patches that touch tests.
7. **Task statement:** generic, "the app has an accessibility problem", where searching is part of the task, with a risk that no condition finds the defect in an app of five routes; the page, as an issue would name it, which narrows the search without naming the rule or the element; or the symptom or the criterion, with a risk of a ceiling, as AccessLint's.
8. **Pilot defects:** 4, one per stratum (60 runs), which says only whether a stratum is at a ceiling or a floor; 8, two per stratum (120 runs); or 16 (240 runs), which takes 16 sites from the study.
9. **Using the pilot:** fix the number of tasks now; fix a target and a rule now, and move the number with what the pilot measures; or fix it only after the pilot, leaving the catalog without a target.
10. **Checking each defect:** rules in a validator, run on every change of the app; or 56 to 68 defects reviewed by hand, and not again when the app changes.
11. **The advantage that ADR 0002 names,** where a hidden test shares a definition (such as what counts as visible focus) or the pinned axe-core 4.14.0 with this project's server, so that B can tell the agent what the grader checks and C cannot: accept it, as ADR 0002 does, without telling the defects apart; or declare and mark it, defect by defect, and report both groups apart.

## Decision

### 1. 48 tasks as the target, up to 60, with 5 runs per task and condition

- **48 tasks:** 19 that axe-core sees, 17 of keyboard and focus, 7 that need Angular context and 5 controls.
- **Up to 60** (24, 21, 9 and 6) if the catalog yields them without near-duplicates and the validator accepts them. The preregistration fixes the final number.
- **5 runs per task and condition:** 720 to 900 runs over the three conditions. The cost measured in the pilot confirms it before the preregistration.

**Why.** It is the largest size that surely fits in the app, and 5 runs give more power per task, the scarce resource, than 3 under every analysis of the tables at 30 tasks or more. With the majority of 5 and the split's shares, 80% power needs 53 tasks (computed with the tables' code, not in the tables), between the target and the ceiling.

**A close choice.** 40 tasks with the majority of 3 need half the runs, but detect with 80% power only about +25 points. If the pilot's cost does not allow 720 runs, that is the fallback, with a declared minimum effect to match; ADR 0001 also allows leaving out a condition.

### 2. Controls out of the primary test, checked separately

The controls check two things: that B does not change the fix rate where it has nothing to say, and A's rate without help. The difference between B and A on the controls is reported with its confidence interval, without a significance test, and the preregistration says in advance how an effect in the controls is read.

**Why.** The study asks whether the server helps fix what it can report; whether any extra tool changes what the agent does is another question, which reads well only apart.

### 3. The majority of 5 as the planned primary rule, and B against A as the only primary comparison

- **The rule:** one pair per task; a condition fixes a task when it fixes it in at least 3 of its 5 runs.
- **Comparisons:** B against A is the only primary comparison, at 0.05. C against A is secondary, reported with its interval, and the preregistration says so before any run.
- **The analysis is the preregistration's:** it starts from [`analyses.md`](../../bench/power/analyses.md), where per-task analyses such as the Wilcoxon signed-rank and the paired t-test keep the 5% level and give far more power than the majority.

**Why.** The majority of 5 is an exact test, stays under 5% whatever the spread between runs, and needs the fewest tasks of the one-pair rules. B against A is the question for which the server exists.

**A close choice, in the comparisons.** B and C against A with Holm's adjustment would answer the author's conflict of interest better, giving the third-party server the same standing as his, at about 9 points of power at 48 tasks (65.8% instead of 74.9%, computed with the tables' code).

### 4. Text patches on the source, one folder each in `fixtures/defects`

Each defect is a text patch on the app's source, with LF line endings, in its own folder with its metadata and its hidden test (ADR 0003). The app in the repository stays free of defects.

**Why.** It is the practice of the defect benchmarks read, it matches ADRs 0003 and 0010, and, unlike flags, it keeps the defects' code out of the app.

### 5. The twelve criteria, with quotas and a rule for the stratum

- **Quotas:** in the axe-core and the keyboard and focus strata, every criterion that has sites gets at least 2 defects and at most a third of its stratum. The Angular context stratum and the controls are too small for a cap per criterion (a third of 7 or of 5 is under 2), and the controls' sites are nearly all of 1.3.1, so there the near-duplicate rule and the cap per component do that work. No component holds more than 20% of the catalog. Each cap counts on the stratum's or the catalog's actual size, never less than the target of 48, so the catalog can grow to 60.
- **No near-duplicates:** two defects with the same criterion, mechanism and template count as one.
- **The stratum,** the first of these that holds:
  1. **control:** neither axe-core nor the server reports it at any URL of the app;
  2. **Angular context:** the fix goes in a file other than that of the component that the finding names, or needs an Angular API (a directive, a host binding, `::ng-deep`, content projection or injection);
  3. **keyboard and focus:** only the server's keyboard check reports it;
  4. **axe-core:** axe-core reports it.
- **The conditions already fixed still hold:** nothing in a field's error (ADR 0010); contrast only on texts longer than one letter, since axe-core leaves one-letter texts for review; `target-size` only on Tab stops; keyboard defects reachable without activating anything (ADR 0007); and nothing that axe-core leaves "needs review", which the server does not report.

**Why.** It covers what the server claims to check, and quotas keep the choice of defects from looking made for B.

### 6. The agent sees every unit test and the lint

The agent's copy carries all the app's unit tests and its lint configuration, as they are, and every defect leaves them green. The hidden suite and each defect's test stay out of the copy (ADR 0002, rule 4).

**Why.** It is the copy closest to a real project, and a defect that a unit test gives away measures nothing of the server: the agent would fix it from the test's output.

**A close choice.** If the catalog falls short of 48, dropping the one test that gives a defect away recovers sites in 1.1.1, 1.3.5 and 4.1.2, declared in the defect's metadata and counted in the report.

### 7. The statement names the page

The statement reads: "On /route, users of assistive technologies report an accessibility problem." It is the same text in every task but the route; it says "on every page" for a defect in the header, the footer or the skip link; it names neither the server nor any tool; and it is the same in the three conditions, published with the preregistration.

**Why.** An issue names where something happens, not the rule that fails. The search stays within one page, which is what the server's evidence shortens.

**A close choice.** A generic statement measures more of what the server adds to the search, at the risk of a floor in an app of five routes. The pilot shows which risk is real.

### 8. Eight pilot defects, two per stratum

They follow the same rules as the study's defects, are chosen before them and share no site with them. Four of the trial's sample defects can serve as their base.

**Why.** Two per stratum give a first idea of each stratum's fix rate and of how a task's runs vary, at 120 runs.

### 9. The pilot measures the assumptions, and a rule set now uses them

- **Measured:** the fix rate of A and of B per stratum; tau, how much a task's runs lean together toward one condition, from how its 5 runs vary; sigma, how much tasks differ in difficulty; and the cost, duration and subscription use per run.
- **The tables are recomputed** with the least favorable end of each estimate's interval, and the number of tasks is fixed with them, between 48 and what the catalog yields.
- **Ceiling:** if A fixes more than 85% of a stratum, that stratum is rebuilt with harder defects before the preregistration.
- **Floor:** if A and B both fix less than 10% of a stratum, it is rebuilt with easier defects. The statement does not change.
- **If tau comes out above 1:** the analysis that counts every run as its own pair without adjusting for the task ("Every run as a pair" in [`analyses.md`](../../bench/power/analyses.md)) is dropped; the clustered McNemar, which adjusts for it, is not.

**Why.** ADR 0002 allows the design to follow the pilot (rule 5), and a rule fixed before it keeps that from being a choice made after seeing data. The assumptions matter: with one run and +15 points, 80% power needs 109, 137 or 176 tasks for sigma = 2.5, 1.5 or 0.5 ([`tables.md`](../../bench/power/tables.md)).

### 10. A validator checks every defect, and the agent's copy carries no trace

- **The validator rejects a defect** if its patch does not apply cleanly or the app does not build; if the lint or a unit test fails; if no hidden test fails; or if a test fails that is not in the defect's list of expected failures.
- **Each defect brings its hidden test.** The list of expected failures comes from the hidden suite (the tests that turn from passing to failing), or from a test of its own when the suite does not see the defect. The rest of the suite checks for regressions.
- **A control has a deterministic test.** A control that only a judge could score, such as a poor text alternative, does not enter (ADR 0002, rule 3).
- **The patch contradicts no comment:** if it changes what a comment explains, it changes the comment too. The reviewer of each change checks it.
- **Shared definitions, declared and marked:** each defect's metadata records whether its hidden test shares a definition (such as what counts as visible focus) or the axe-core version with this project's server, and the report gives the results of both groups apart.
- **The agent's copy,** a condition for the harness, has no `.git` folder, no build cache or `dist/`, no patch, and the same time on every file.

**Why.** Every defect is checked the same way, again on every change of the app, which a review by hand of 56 to 68 defects would not do. The marks show a reader how much of a difference between B and C can come from the advantage that ADR 0002 names.

## Consequences

- **The catalog leans toward CSS and behavior:** the tests the agent sees give away most semantic defects, and 1.1.1 and 1.3.5 stay nearly empty. The quotas show it.
- **The Angular stratum mixes defects that axe-core sees with keyboard ones,** since its rule comes first, so its effect is an average. For those defects, the finding leads to the template it names, not to the file of the cause, which makes them harder without a server too.
- **Power.** With the majority of 5, at 48 tasks the study has 74.9% power for the mixed effect, not 80%; the per-task analyses give more ([`analyses.md`](../../bench/power/analyses.md)). If the preregistration keeps that rule and wants 80% at 48, its minimum effect of interest must be about +20 points. With the majority of 3 at 48 tasks, the power is 64.4%.
- **C against A as a secondary comparison** can read as favoring B, which the author writes; the preregistration states it before any run.
- **The shared definitions are measured, not removed:** the marks of decision 10 show that cost of ADR 0002, but B keeps the advantage.
- **An effect in the controls,** with 5 or 6 tasks, is hard to interpret. The preregistration says in advance how it is read.
- **The controls are tight:** after the pilot's two, 4 to 8 sites remain for the study's 5 or 6.
- **A later change of the app can stop a patch from applying;** the validator catches it (decision 10), and the patch is rewritten.
- **With 8 pilot tasks,** the intervals of sigma and tau are wide, and their least favorable ends can ask for more tasks than fit; the study then declares a lower power rather than repeat defects.
- **A comment that gives a defect away** can slip past a reviewer; the validator can look for sizes and criterion numbers in the patched file's comments, but not read the rest.
- **Left to other records:** the analysis, the minimum effect of interest and the final number of tasks, to the preregistration; the agent's copy (its dependencies, and how it is kept from reading the public tests and patches), the third-party server's version and cost, and whether it also misses the controls, to the record of the harness.
- **Not tested:** Ubuntu; scoring several tasks at once; a click listener added from TypeScript (2.1.1) and a focus order changed with CSS (2.4.3); defects that only an action shows (ADR 0007); and the agent itself, and so its cost.
- **Seen by the trial, not decided here** (observed): the server reported 3 of the checkout's 6 fields for a focus defect in the shared field, a keyboard trap left 12 more findings of 2.1.1 and four criteria in `notChecked`, and the finding of a positive `tabindex` named the skip link, not the button.
