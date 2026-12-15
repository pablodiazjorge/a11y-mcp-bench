# 0017. The analysis of study 1 and what its preregistration freezes

- **Status:** Accepted
- **Decided:** 2026-12-14

## Context

[ADR 0002](0002-methodology.md) (rule 1) asks the preregistration (the study plan, published before the first run) to fix the primary outcome and the comparisons that test it, the number of runs and why it is enough, the analysis, the exclusions and the stopping rule. [ADR 0011](0011-seeding-defects-as-patches.md) (decision 3) planned the majority of 5 runs as the primary rule, with B against A as the only primary comparison, and left the analysis to the preregistration. This record fixes those choices, and four more that the preregistration freezes: the proof of its date, the statement's text, the settings file and what is published. The pilot has not run yet: where a choice depends on it, this record fixes now the rule with which the pilot settles it.

Terms used below:

- **A task's difference:** the share of its 5 runs fixed in B minus the share fixed in A. It goes from -1 to +1 in steps of 0.2, so many tasks tie. Its mean over the tasks is the difference in fix rate per run, in percentage points, the scale of the effect in the power tables.
- **Power:** the chance that the test detects an improvement that is real. **Level:** the highest chance of a false positive, declaring an improvement that does not exist, that the study accepts: 5%.
- **Sigma and tau,** the two assumptions of the power model ([`tables.md`](../../bench/power/tables.md)): sigma, how much tasks differ in difficulty; tau, how much a task suits one condition more than the average effect says, shared by its runs in that condition. The tables' grid goes from sigma 0.5 to 2.5 and from tau 0 to 1. A cell is one combination of them.
- **Exact test:** one whose p-value comes from counting every possible outcome, not from a curve that holds only with many tasks, so it keeps its level with any number of tasks.
- **Holm's method** splits the 5% between two comparisons: the one with the smaller p-value is tested at 0.025 and, if it passes, the other at 0.05.
- **Intervals:** the t interval is the mean plus and minus a multiple of its standard error, read from Student's t curve; the Hodges-Lehmann interval surrounds the median of the means of every pair of differences; Wilson's interval is one for a proportion; a bootstrap repeats a computation on many samples of the tasks drawn at random.
- **Interim analysis:** a look at the results before the end of a study, with the option to stop it.
- **OpenTimestamps:** a service that anchors a hash in Bitcoin's chain, so that anyone can check later, without trusting anyone, that a file existed by that date (as its documentation describes; not tried here).
- **Events:** the record that Claude Code writes of a session.
- **The analyses** named below (the sign, Wilcoxon, clustered McNemar, Miller's normal and paired t tests, and `each-run`, the exact McNemar test with each run as its own pair) are explained in [`analyses.md`](../../bench/power/analyses.md).

The facts below were checked on 2026-12-10. Each says whether it was read or computed. "Computed" means with the code of `bench/src` and the tables' seeds, 10,000 simulated studies per cell for a power and 4,000 for the coverage of an interval; the tables do not print those figures.

- **The catalog** holds 48 study tasks: 19 that axe-core sees, 17 of keyboard and focus, 7 that need Angular context and 5 controls (read, `fixtures/defects/ground-truth.json`). Without the controls, 43 enter the test.
- **The level** (read, `analyses.md`). With no effect, the two conditions of a task are interchangeable, so the sign and Wilcoxon tests cannot pass 5% beyond the Monte Carlo error (the margin of a figure obtained from simulated studies), whatever sigma and tau are. At 48 tasks and 5 runs, with tau from 0 to 1 and A's rate at 30%, 50% or 70%, the Wilcoxon test gave 4.5% to 5.3% false positives; `each-run` gave up to 10.6%, and Miller's normal test up to 5.8%.
- **The power for the mixed effect** (+15 points on defects that axe-core sees, +25 on keyboard ones and +10 on Angular ones), at 48 tasks and 5 runs: at 0.05, 74.9% with the majority and 97.8% with the Wilcoxon test (read, `analyses.md`, "The planned split"); at 0.025, 65.8% and 95.9% (computed).
- **The power for a uniform +15 points,** the same in every tested stratum, with the Wilcoxon test, at 48 tasks and 5 runs: 91.8% at 0.05 and 86.5% at 0.025 with the tables' sigma 1.5 and tau 0.5. The worst cell of the grid is sigma 0.5 with tau 1, at 70.1% at 0.05 and 58.9% at 0.025; with +20 points, 86.9% there at 0.025 (computed).
- **The intervals** (computed). The 95% t interval of the mean difference covered the true value in 94.9% to 95.5% of studies with 43 tasks, at about ±9 to ±12 points, and in 95.4% to 96.4% with 5 tasks, at about ±32 to ±39 points. The Hodges-Lehmann interval has no 95% level with 5 tasks, and with 43 its ends move in steps of 10 points. `stats.ts` has no quantile of Student's t, the value of the curve that leaves 95% inside, which the t interval needs (read).
- **Repetition numbers** (computed). Shuffling them within each task and condition changes the p-value of `each-run`, and of no other analysis.
- **Sigma and tau from the pilot.** `bench/src` can simulate them but not estimate them from rows (read). With 8 pilot tasks, their intervals would cover nearly the whole grid (inferred, as ADR 0011 already warns).

## Options considered

1. **Primary test:** the majority of 5 with the exact McNemar test (ADR 0011's plan); the exact Wilcoxon signed-rank test on the task's difference; the paired t-test on the same difference; the sign test; the clustered McNemar test.
2. **Comparisons:** B against A alone at 0.05 (ADR 0011); B and C against A with Holm's method; a fixed order, C tested only if B passes; B against C as primary.
3. **Size:** 48 tasks with 5 runs; 48 with 3; 60 with 5, which needs 12 more defects.
4. **Incomplete tasks:** only complete tasks; whatever runs count; a lasting failure counted as not fixed.
5. **Minimum effect:** +10, +15 or +20 points. **Using the pilot:** write an estimator of sigma and tau; declare the power at the central and the worst cell; declare the central cell only.
6. **Exclusions:** runs of another model count, are dropped or are repeated; after failed gradings, stop or count the run as not fixed; an isolation leak found by hand is repeated or kept.
7. **Intervals:** the mean difference with its t interval; Hodges-Lehmann; a bootstrap over tasks; Wilson's interval per condition, counting runs.
8. **Other analyses:** each with a label; only the primary test and descriptive tables; every analysis with its p-value and no label.
9. **Stopping rule:** fixed size; interim analyses with boundaries; stop when a budget runs out.
10. **Proof of date:** the tag and the merged pull request; plus an OpenTimestamps stamp; plus a deposit in Zenodo or OSF Registries.
11. **Statement:** freeze the current text; edit it before the pilot; fix it after the pilot.
12. **Report's options:** in the settings file; in the preregistration's text and the command's flags; in a file of their own.
13. **Publication:** rows, diffs and report in the repository, without the events; plus the cleaned events outside git; everything in git.

## Decision

### 1. The primary outcome: the task's difference, with the exact Wilcoxon signed-rank test

- **What is measured:** the difference of each task of the axe-core, keyboard and focus, and Angular context strata that enters the comparison (decision 4).
- **The test:** the exact two-sided Wilcoxon signed-rank test (`wilcoxonSignedRankExact` in `bench/src/stats.ts`). It ranks the differences by size and asks whether the positive ones outweigh the negative ones more than chance would; differences of 0 drop out. Two-sided, since a server could also make things worse.
- **The test decides:** the conclusion comes only from its p-value, adjusted as decision 2 says. The interval of decision 7 describes the size and does not change the conclusion.
- **The majority of 5** becomes a secondary analysis (decision 8).

**Why.** It is exact for any sigma and tau, so its level does not rest on the model, and it gives nearly the most power: 97.8% for the mixed effect, against 74.9% for the majority.

**A close choice.** The paired t-test puts the test, the estimate and the interval on one scale, with about the same power (98.2%, `analyses.md`), but its level is checked only in the simulation's model.

### 2. Two primary comparisons, B and C against A, with Holm's method

- **B against A and C against A** are both primary, adjusted with Holm's method, which keeps the chance of any false positive among the two at or under 5%. A comparison with p below 0.025 always counts.
- **B against C is exploratory:** the mean difference with its interval (decision 7), with no test, outside the two comparisons that Holm's method adjusts.
- **If C is left out** for its cost (decision 3), B against A is tested alone, at 0.05.

**Why.** [ADR 0001](0001-scope-and-non-goals.md) asks whether an accessibility server helps, and the author writes one of the two. The same standing for both removes a reason to doubt the result. With the Wilcoxon test the adjustment costs 2 points of power for the mixed effect (97.8% to 95.9%) and 5 for a uniform +15 (91.8% to 86.5%).

**A close choice.** B against A alone, as ADR 0011 decided, gives B 2 to 5 points more power and leaves an accepted record as it is.

### 3. 48 tasks with 5 runs

- **All 48 study tasks** of the catalog, with 5 runs per task in each of the three conditions: 720 runs, 43 tasks in the test. No more defects are written, and the budget has no fixed cap.
- **Two exits, only if the author does not accept the cost that the pilot projects:** first, C runs 3 times per task; then, C is left out, as ADR 0001 allows. The author decides before the tag, and the preregistration fixes the runs of each condition and, if C is left out, why. A and B always keep 5 runs.
- **If C runs 3 times,** C against A uses A's first 3 repetitions, and the runner and the report need runs per condition ("Code that these decisions need").
- **If C is left out,** B against A is tested alone, at 0.05 (decision 2), and its power is declared at that level: 91.8% for a uniform +15 with the tables' assumptions, and 70.1% at the worst cell of the grid.

**Why.** With the Wilcoxon test, 48 tasks reach the power of decision 5 without writing more defects; 60 would need 12 more.

### 4. Only complete tasks enter a comparison

- **A task enters a comparison** only when every planned run counts in both conditions, as [ADR 0015](0015-grader-infrastructure-failures-and-runner.md) (section 2) already states. It can leave one comparison and stay in another. With 5 counted runs per condition, the majority never ties.
- **`each-run` is not read:** its p-value depends on the repetition number, which means nothing across conditions, and its false positives pass 5%. The study's report does not print it.
- **Many tasks out:** if more than 4 of the 43 leave a primary comparison, the report says so and gives the causes. The analysis does not change.

**Why.** Using whatever runs count mixes shares of different precision, and counting a lasting failure as not fixed biases against the condition that the environment fails more often.

### 5. The minimum effect of interest: +15 points, with two declared powers

- **The minimum effect of interest,** the smallest improvement the study wants to detect, is +15 percentage points of fix rate per run.
- **Two powers are declared** for B against A, with the Wilcoxon test, 48 tasks, 5 runs and a uniform +15: 86.5% with the tables' assumptions (sigma 1.5, tau 0.5), and 58.9% at the worst cell of the grid (sigma 0.5, tau 1). Both are at 0.025, the level that Holm's method guarantees each comparison, so they are lower bounds. With no model of C's effect, no power is given for C.
- **Sigma and tau are not estimated** from the pilot. The pilot measures A's rate per stratum, against the ceiling and the floor of ADR 0011 (decision 9). If that rate falls outside 30% to 70%, the range that the tables cover, the power is computed again with it before the preregistration. The number of tasks stays at 48.

**Why.** +15 points is the improvement with which the study was sized. An estimator of sigma and tau would be new code for intervals that, with 8 pilot tasks, bound almost nothing.

**A close choice.** +20 points gives at least 86.9% in every cell of the grid, but leaves improvements of 15 points, which matter, out of reach.

### 6. Exclusions

- **The controls** stay out of the primary test (ADR 0011, decision 2).
- **A run that another model answered** ([ADR 0014](0014-run-isolation-and-agent-adapter.md), section 4) counts. A sensitivity analysis, one that repeats the test with a different choice to see whether the result holds, runs the primary test without those runs.
- **Infrastructure failures** follow ADR 0015, with the caps of the settings file (decision 12).
- **Failed grading:** after two failed gradings of an attempt the runner stops, the author fixes the environment and the attempt is graded again. A grading failure never becomes "not fixed". If the fault is in locked code, its fix is a deviation ([ADR 0016](0016-study-lock.md)).
- **An isolation leak found by hand** after a run is treated as kind 1 of ADR 0015: the run is repeated, both records are published, and the report counts them.
- **No other exclusion after the tag.** No task leaves the analysis except by decision 4. Any other exclusion is a deviation, and the report gives the analysis with and without it.

**Why.** A run of another model is the agent as configured, and dropping it would leave its task incomplete and could bias the result if the safeguard flags some content more often. A run that saw the hidden tests measures nothing.

### 7. Intervals: the mean difference with its 95% t interval

- **For B minus A, C minus A, B minus C and the controls:** the mean of the tasks' differences with its 95% t interval. The intervals are not adjusted for the number of comparisons; the test is.
- **As description,** the share of tasks that each condition fixes by majority, with its Wilson interval.
- **The controls,** read by a rule fixed now:
  - their 5 differences are shown, with their mean and interval;
  - if the controls' mean reaches at least half of the tested tasks' mean, in the same direction, the report says that part of the gain may come from having one more tool, not from its evidence;
  - the conclusion of the test does not change;
  - with an interval of about ±32 points, the controls can show only a large effect, not its absence, and the report says so.

**Why.** The t interval keeps its 95% with 43 tasks, on the scale of the effect. The Hodges-Lehmann estimate measures something other than the difference in fix rate, its ends move in steps of 10 points, and with 5 controls it reaches only 93.75%.

### 8. Secondary, sensitivity and descriptive analyses, each with its label

- **Secondary:** the majority of 5 with the exact McNemar test, the rule that ADR 0011 planned.
- **Sensitivity:** the sign test, the clustered McNemar test and the paired t-test; and the primary test without the runs of another model (decision 6).
- **Not read:** `each-run` (decision 4) and Miller's normal test, whose false positives pass 5%.
- **Descriptive, with no test:** the strata; the groups by what a hidden test shares with B (ADR 0011, decision 10), where C pins the same axe-core 4.14.0 as B, so that advantage is shared by both servers; the use of the servers, the models, the attempts and the marked runs.
- **Cost and time, secondary and unadjusted:**
  - per task, the mean list-price equivalent cost and time of its runs that report a cost, and the logarithm of the ratio B/A and C/A;
  - the Wilcoxon test on that logarithm, with differences under 0.001 counted as zero, and the Hodges-Lehmann estimate of the ratio with its exact 95% interval;
  - the runs with no cost are counted per condition; above 5% in any condition, a sensitivity analysis gives them the cap of 5 USD.

**Why.** The reader sees every number and knows which one decides. Cost is continuous, so the Hodges-Lehmann estimate suffers no ties there.

### 9. Fixed size, with no interim analysis

- **All 720 runs, analyzed once at the end,** with no interim analysis: the study's report is not generated until the last run, and the author follows progress, failures and cost in the runner's log.
- **The runner's stops** (ADR 0015, section 2) are operational: the study resumes once the cause is fixed.
- **The study is abandoned** if a fault of the harness changes results already graded and cannot be fixed without changing a locked input, which then needs a new preregistration (ADR 0016), or if the model or the version of Claude Code stops being available.
- **A stopped study** is published with the runs made and the report of its partial results file, marked as stopped with the reason (ADR 0002, rule 6).

**Why.** Nothing is decided midway. Interim analyses would split the level among the looks and need more code and rules.

### 10. The proof of date: the tag, the merged pull request and an OpenTimestamps stamp

- **Beyond the tag and the merged pull request** of ADR 0002, the author stamps with OpenTimestamps the hash of the tag's commit and that of the lock file, when tagging.
- **The proof,** a `.ots` file, goes beside the preregistration in a later commit and is published with the results.
- **A deposit in Zenodo or OSF Registries** can be added when the data are published (decision 13).

**Why.** A commit's date is written by its author, GitHub's records depend on one platform, and the repository's owner can move a tag. The stamp is independent of all three and costs one step.

### 11. The statement's text, frozen now

The statement is the one of `bench/src/conditions/prompt.ts`, which the pilot uses:

```text
On <route>, users of assistive technologies report an accessibility problem.
The app is served at http://127.0.0.1:<port>/ and is rebuilt each time a file of its source changes.
Nobody will answer questions or grant permissions during this task.
Fix it in the app's source.
```

It is reopened only if a pilot run ends on a question, or if more than 10% of the pilot runs end without changing the app's code and without reaching a limit. Then the sentence at fault is rewritten and the pilot is repeated.

**Why.** The pilot's rates depend on the statement, and changing it after the pilot would void what the pilot measured.

### 12. The settings file, with the report's options in it

- **`bench/study/study-1.json`** holds the values of [`bench/study/pilot.json`](../../bench/study/pilot.json) but three: `study` is `study-1`, `mode` is `study`, and `seed` is an integer drawn at random once, before the tag, and written in the file, never chosen. The pilot can still change the limits of a run and of a grading step, and the cap of failed sessions (below).
- **The report's three options** go in the same file: the runs planned per task (`repetitions`, already there), the strata in the paired analyses (`axe-core`, `keyboard-and-focus` and `angular-context`) and whether a run of another model counts (`count`). The report reads them from it.

**Why.** One locked file, read by the runner and by the report, so that no report depends on someone typing its options right.

### 13. What is published

- **In the repository,** in `bench/results/study-1/`:
  - `results.jsonl`, with every row, failed attempts included;
  - one diff per attempt, and the apps saved in place of a diff, compressed, if any;
  - the report, in English and in Spanish;
  - the SHA-256 of each file of events.

  The settings file and the lock file are already in the tag. The pilot is published the same way, in `bench/results/pilot-1/`.

- **The events,** cleaned and compressed, outside git, in a release or an archive, with their SHA-256 in the repository. The cleaning turns the paths of the run and of the home folder into `<run>` and `<home>` and removes the fields that name the account or the subscription plan. Then `npm run check:repo` and the credential check of ADR 0015 (kind 1) run on them, and any warning is reviewed by hand before publication.
- **Where the events go** is decided at publication, with the size that the pilot measures and the limits of each host checked that day. If those of the study take a few megabytes once compressed, they go in the repository.

**Why.** Everything can be checked without making the repository heavy. Events hold local paths, which is why rea-lab, an earlier benchmark by the same author, published none.

### The amendments to ADR 0011

- **Decision 1.** ADR 0011 named, as its close choice, a fallback for a pilot whose cost did not allow 720 runs: 40 tasks with the majority of 3. It is no longer used. The two exits of decision 3 take its place, and A and B keep 48 tasks with 5 runs.
- **Decision 3.** ADR 0011 made B against A the only primary comparison, at 0.05, with C against A as secondary. Decision 2 here makes both primary, with Holm's method. ADR 0011 had named that as its close choice, at about 9 points of power with the majority (74.9% to 65.8%); with the Wilcoxon test the cost is 2 points. The majority of 5, its planned rule, becomes secondary (decision 1), a choice that ADR 0011 had left to the preregistration.
- **Decision 9.** ADR 0011 asked the pilot to estimate sigma and tau and to compute the tables again with the least favorable end of each estimate's interval. With no estimator, and only 8 pilot tasks, that end becomes the worst cell of the grid, sigma 0.5 with tau 1, and sigma and tau are not estimated (decision 5); the pilot publishes how tasks and runs vary, as description. Its rule for a tau above 1, which dropped `each-run`, lapses: `each-run` is never read (decision 4). The ceiling and the floor stay as they are.

### What the pilot settles

| What the pilot measures                                 | Rule                                                                                                             |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A's fix rate per stratum                                | The ceiling and the floor of ADR 0011 (decision 9); outside 30% to 70%, the power is computed again (decision 5) |
| How tasks and runs vary                                 | Published as description; sigma and tau are not estimated (decision 5)                                           |
| Runs that end on a question or without changing the app | They reopen the statement (decision 11)                                                                          |
| The time of each grading step                           | A 95th percentile above 200 s, a third of its 10-minute limit, doubles the limit                                 |
| The time and cost of a run                              | The limits double as ADR 0014 (section 5) says                                                                   |
| Runs that another model answered                        | Above 5% in a condition, decision 6 is reviewed before the preregistration                                       |
| Tasks left incomplete                                   | If any, the cap of failed sessions (`sessionAttempts`) is reviewed                                               |
| Verdicts that change when an attempt is graded twice    | A rule for tests that pass or fail by chance, as ADR 0015 (section 1) says                                       |
| The projected cost of the study                         | Before the tag, the author accepts it or applies the exits of decision 3                                         |
| The size of the cleaned events                          | Where they are published (decision 13)                                                                           |

### Code that these decisions need

It comes in a later change, before the preregistration:

- the quantile of Student's t in `stats.ts`, and the mean difference with its t interval;
- in `bench/power/analyses.md`, the powers at 0.025, the worst cell of the grid and the coverage of the intervals, so that anyone can reproduce them before the preregistration cites them;
- in the study's report: the primary test marked, Holm's method over the two comparisons, B against C, no `each-run` and no Miller's test, the intervals, the controls' rule, the majority with Wilson's interval, and cost and time with the Hodges-Lehmann ratio;
- the report's options in the settings file, and the report reading them;
- the runs planned per condition, in the runner and in the report, only if C runs 3 times;
- later, the cleaning of the events and the package that publishes them.

## Consequences

- **The study declares two powers.** If the real improvement is about 15 points and the tasks are much alike, it has a little over one chance in two of detecting it (58.9%).
- **If C helps and B does not,** the study says so with the same strength. That is accepted before any data.
- **At the edge, the test and the interval can disagree:** a p-value under 0.05 with an interval that touches 0, or the reverse. The test decides, and the preregistration says so in those words.
- **The preregistration repeats these rules** (ADR 0002, rule 1), and the report applies them, adding no decision of its own.
