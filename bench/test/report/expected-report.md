# Report of study-1

`npm run report` writes this report from a results file and the ground truth of the defects, and the same files give the same report. It reads the last record of each run (a task, a condition and a repetition). A run counts when that record has no infrastructure failure, which is not a run of the agent (ADR 0015).

The report applies the analysis that ADR 0017 fixes for study 1 (ADR 0002, rule 1): the primary test and its adjustment, the label of every other analysis, and which runs enter. It makes no choice of its own: the options below are those of the study's settings file or of the flags that it was given. The tables by condition, stratum, shared definition and task, and those after cost and time, are descriptive, with no test (ADR 0017, decision 8).

## Options

- **Runs planned per task and condition:** 3. A task with fewer runs that count under a condition is incomplete there, and leaves the paired analyses.
- **Strata in the paired analyses:** `axe-core`, `keyboard-and-focus`, `angular-context`.
- **Runs that a model other than the one asked for answered:** they count.
- **Cost cap of a run:** 5.00 USD, which the sensitivity analysis of cost gives to the runs that report no cost.

## Versions

- **Claude Code:** 2.1.332
- **Model asked for:** claude-sonnet-5-5
- **Effort:** medium
- **Node:** 26.1.0
- **Chromium:** 140.0.7339.16
- **MCP servers:** mcp-accessibility-scanner 6.0.0, wcag-evidence-mcp 0.1.0+7f4ea92

## Runs by condition

Fixed is out of the runs that count. The failures are the runs whose last record is still an infrastructure failure, by type; the table of attempts counts every attempt. The cost, the wall time and the turns are of the runs that count, and the cost is the equivalent cost that Claude Code computes at list price, not money spent.

| Condition | Runs | Runs that count | Fixed        | Failed before the agent | Failed session | Cut by the usage limit | Grader failed | Answered by another model | Median cost          | Total cost           | Median wall time | Median turns   |
| --------- | ---- | --------------- | ------------ | ----------------------- | -------------- | ---------------------- | ------------- | ------------------------- | -------------------- | -------------------- | ---------------- | -------------- |
| A         | 12   | 12              | 6/12 (50.0%) | 0                       | 0              | 0                      | 0             | 0                         | 0.20 USD             | 2.40 USD             | 183 s            | 24             |
| B         | 12   | 11              | 9/11 (81.8%) | 0                       | 1              | 0                      | 0             | 1                         | 0.40 USD (1 unknown) | 4.00 USD (1 unknown) | 183 s            | 24 (1 unknown) |
| C         | 12   | 11              | 7/11 (63.6%) | 0                       | 0              | 0                      | 1             | 0                         | 0.30 USD             | 3.30 USD             | 183 s            | 24             |

## How the runs ended

Of the runs that count. A run that reached its time or cost limit, or that the model ended with a refusal, counts as not fixed (ADR 0015).

| Condition | Runs that count | Time limit | Cost limit | Refusals | Runs with a safety stop | Denied calls | API retries |
| --------- | --------------- | ---------- | ---------- | -------- | ----------------------- | ------------ | ----------- |
| A         | 12              | 0          | 0          | 0        | 0                       | 12           | 0           |
| B         | 11              | 1          | 0          | 1        | 0                       | 11           | 0           |
| C         | 11              | 0          | 0          | 0        | 0                       | 11           | 0           |

## By stratum

Runs fixed out of the runs that count, and tasks fixed by the majority of their runs out of the tasks whose majority is decided; the table by task gives the outcome of each.

| Stratum              | Tasks | A: runs fixed | A: tasks fixed | B: runs fixed | B: tasks fixed | C: runs fixed | C: tasks fixed |
| -------------------- | ----- | ------------- | -------------- | ------------- | -------------- | ------------- | -------------- |
| `axe-core`           | 1     | 1/3 (33.3%)   | 0/1 (0.0%)     | 3/3 (100.0%)  | 1/1 (100.0%)   | 2/3 (66.7%)   | 1/1 (100.0%)   |
| `keyboard-and-focus` | 2     | 2/6 (33.3%)   | 1/2 (50.0%)    | 4/5 (80.0%)   | 1/1 (100.0%)   | 2/5 (40.0%)   | 0/1 (0.0%)     |
| `control`            | 1     | 3/3 (100.0%)  | 1/1 (100.0%)   | 2/3 (66.7%)   | 1/1 (100.0%)   | 3/3 (100.0%)  | 1/1 (100.0%)   |

## By what the hidden test shares with this project's server

The same counts, by what a task's hidden test shares with the server of condition B: a definition, such as what counts as visible focus, or the version of axe-core. Through it, B can tell the agent what the grader checks, and the report gives each group apart (ADR 0011, decision 10). C pins the same version of axe-core as B, so that advantage is shared by both servers (ADR 0017, decision 8).

| Shares         | Tasks | A: runs fixed | A: tasks fixed | B: runs fixed | B: tasks fixed | C: runs fixed | C: tasks fixed |
| -------------- | ----- | ------------- | -------------- | ------------- | -------------- | ------------- | -------------- |
| `a definition` | 1     | 0/3 (0.0%)    | 0/1 (0.0%)     | 2/3 (66.7%)   | 1/1 (100.0%)   | 1/3 (33.3%)   | 0/1 (0.0%)     |
| `axe-core`     | 1     | 1/3 (33.3%)   | 0/1 (0.0%)     | 3/3 (100.0%)  | 1/1 (100.0%)   | 2/3 (66.7%)   | 1/1 (100.0%)   |
| `neither`      | 2     | 5/6 (83.3%)   | 2/2 (100.0%)   | 4/5 (80.0%)   | 1/1 (100.0%)   | 4/5 (80.0%)   | 1/1 (100.0%)   |

## By task

Each cell gives the runs that fixed the task out of the runs that count, then its outcome: fixed or not fixed by a strict majority of those runs, a tie, incomplete when fewer runs count than planned, or none when no run counts. The runs that do not count follow in parentheses: failed, for an infrastructure failure, or by another model, when the options leave those out.

| Task            | Stratum              | Shares       | A             | B                         | C                         |
| --------------- | -------------------- | ------------ | ------------- | ------------------------- | ------------------------- |
| `alt-text`      | `axe-core`           | axe-core     | 1/3 not fixed | 3/3 fixed                 | 2/3 fixed                 |
| `focus-ring`    | `keyboard-and-focus` | a definition | 0/3 not fixed | 2/3 fixed                 | 1/3 not fixed             |
| `tab-order`     | `keyboard-and-focus` | neither      | 2/3 fixed     | 2/2 incomplete (1 failed) | 1/2 incomplete (1 failed) |
| `label-control` | `control`            | neither      | 3/3 fixed     | 2/3 fixed                 | 3/3 fixed                 |

## Paired comparisons

The analysis of ADR 0017. Each comparison pairs the tasks of the strata in the options that are complete under both conditions: a task with no run that counts, or fewer than planned, under either condition leaves it, and is listed. A task's difference is the share of its runs that count and fixed it under the second condition minus that under the first. The primary test reads those differences, and the mean difference with its 95% t interval describes their size, unadjusted, without changing the conclusion. The other analyses are secondary or sensitivity analyses, with p-values unadjusted; `each-run` and Miller's normal test are not read (ADR 0017, decisions 4 and 8). Every p-value is two-sided, and n/a when there are too few pairs for the test.

### The primary test

The exact two-sided Wilcoxon signed-rank test on each task's difference, B and C against A, adjusted together with Holm's method; a comparison with no p-value, for want of runs or of tasks, counts as p = 1 in the adjustment. A comparison holds when its adjusted p-value is under 0.05; the conclusion comes from that alone.

| Comparison  | Tasks that enter | Favor the first | Favor the second | Statistic | p-value | p-value after Holm's method | Under 0.05 |
| ----------- | ---------------- | --------------- | ---------------- | --------- | ------- | --------------------------- | ---------- |
| B against A | 2                | 0               | 2                | W+ = 3    | 0.5000  | 1.0000                      | no         |
| C against A | 2                | 0               | 2                | W+ = 3    | 0.5000  | 1.0000                      | no         |

### B against A

Tasks that enter: 2. Mean difference in the share of fixed runs, B minus A: +66.7 points, no interval (every difference is the same).

- Incomplete under B: `tab-order`.

| Analysis                                             | Label       | Tasks | Pairs | Favor A | Favor B | Statistic          | p-value  |
| ---------------------------------------------------- | ----------- | ----- | ----- | ------- | ------- | ------------------ | -------- |
| Wilcoxon signed-rank (`wilcoxon`)                    | primary     | 2     | 2     | 0       | 2       | W+ = 3             | 0.5000   |
| Majority (`majority`)                                | secondary   | 2     | 2     | 0       | 2       |                    | 0.5000   |
| Sign test (`sign`)                                   | sensitivity | 2     | 2     | 0       | 2       |                    | 0.5000   |
| Clustered McNemar (`clustered-mcnemar`)              | sensitivity | 2     | 6     | 0       | 2       | chi-square = 2.000 | 0.1573   |
| Paired t (`paired-t`)                                | sensitivity | 2     | 2     | 0       | 2       | t = +∞             | < 0.0001 |
| Wilcoxon signed-rank, runs of another model left out | sensitivity | 1     | 1     | 0       | 1       | W+ = 1             | 1.0000   |

### C against A

Tasks that enter: 2. Mean difference in the share of fixed runs, C minus A: +33.3 points, no interval (every difference is the same).

- Incomplete under C: `tab-order`.

| Analysis                                             | Label       | Tasks | Pairs | Favor A | Favor C | Statistic          | p-value  |
| ---------------------------------------------------- | ----------- | ----- | ----- | ------- | ------- | ------------------ | -------- |
| Wilcoxon signed-rank (`wilcoxon`)                    | primary     | 2     | 2     | 0       | 2       | W+ = 3             | 0.5000   |
| Majority (`majority`)                                | secondary   | 2     | 2     | 0       | 1       |                    | 1.0000   |
| Sign test (`sign`)                                   | sensitivity | 2     | 2     | 0       | 2       |                    | 0.5000   |
| Clustered McNemar (`clustered-mcnemar`)              | sensitivity | 2     | 6     | 0       | 2       | chi-square = 2.000 | 0.1573   |
| Paired t (`paired-t`)                                | sensitivity | 2     | 2     | 0       | 2       | t = +∞             | < 0.0001 |
| Wilcoxon signed-rank, runs of another model left out | sensitivity | 2     | 2     | 0       | 2       | W+ = 3             | 0.5000   |

### B against C

Exploratory, with no test (ADR 0017, decision 2). Tasks that enter: 2. Mean difference in the share of fixed runs, B minus C: +33.3 points, no interval (every difference is the same).

- Incomplete under C: `tab-order`.
- Incomplete under B: `tab-order`.

### Controls

The tasks of the control stratum, complete under both conditions, where the server has nothing to report. Their differences are given one by one, with their mean and its 95% t interval, and their mean is read against the mean of the tasks in the comparison: when it reaches at least half of it, in the same direction, part of the gain may come from having one more tool, not from its evidence (ADR 0017, decision 7). The reading never changes the conclusion of the primary test. With few controls, such as the 5 of study 1, the interval is wide, so the controls can show only a large effect, not its absence.

| Comparison  | Differences           | Mean of the controls                 | Mean of the tasks in the comparison | Reading                               |
| ----------- | --------------------- | ------------------------------------ | ----------------------------------- | ------------------------------------- |
| B against A | `label-control` -33.3 | -33.3 points, no interval (one task) | +66.7 points                        | under half, or in the other direction |
| C against A | `label-control` 0.0   | 0.0 points, no interval (one task)   | +33.3 points                        | under half, or in the other direction |

### Tasks fixed by the majority of their runs

Descriptive. Of the tasks of the paired strata whose majority is decided, those that each condition fixed in most of their runs, with Wilson's 95% interval, over tasks, which are independent, and never over runs, which are not (ADR 0017, decision 7).

| Condition | Tasks decided | Fixed      | Wilson's 95% interval |
| --------- | ------------- | ---------- | --------------------- |
| A         | 3             | 1 (33.3%)  | 6.1% to 79.2%         |
| B         | 2             | 2 (100.0%) | 34.2% to 100.0%       |
| C         | 2             | 1 (50.0%)  | 9.5% to 90.5%         |

## Cost and time

Secondary, unadjusted (ADR 0017, decision 8). For each task that enters a comparison, the mean list-price equivalent cost and the mean wall time of its runs that count and report a cost, under each condition; then, over the tasks, the Hodges-Lehmann estimate of the ratio of the second condition to the first, with its exact 95% interval, and the exact Wilcoxon signed-rank test on the logarithms of the ratios, with differences under 0.001 counted as zero. A task has no ratio when a condition has no run that reports a cost. When the runs with no cost pass 5% under either condition, a sensitivity analysis gives them the cost cap of a run, 5.00 USD.

| Comparison                                   | Label       | Tasks | Tasks with no ratio | Ratio | 95% interval       | p-value |
| -------------------------------------------- | ----------- | ----- | ------------------- | ----- | ------------------ | ------- |
| B/A, cost                                    | secondary   | 2     | 0                   | 2.00  | n/a, too few tasks | 0.5000  |
| B/A, time                                    | secondary   | 2     | 0                   | 1.00  | n/a, too few tasks | 1.0000  |
| B/A, cost with the cap for runs with no cost | sensitivity | 2     | 0                   | 4.40  | n/a, too few tasks | 0.5000  |
| C/A, cost                                    | secondary   | 2     | 0                   | 1.50  | n/a, too few tasks | 0.5000  |
| C/A, time                                    | secondary   | 2     | 0                   | 1.00  | n/a, too few tasks | 1.0000  |

Runs with no cost, B against A: A 0 of 6, B 1 of 6.

Runs with no cost, C against A: A 0 of 6, C 0 of 6.

## Grade by part

Of the runs that count, every one of them graded. Each part gives the runs where it passed, failed or did not run, such as the hidden suite of an app that does not build. A run is fixed only when every part passed (ADR 0015). The last two columns count the runs in which the grader put back a protected file that the agent changed, such as a unit test, and those in which the agent changed a file outside `src/`.

| Condition | Graded | Defect's tests (passed / failed / not run) | Regressions (passed / failed / not run) | Build (passed / failed / not run) | Unit tests (passed / failed / not run) | Lint (passed / failed / not run) | Protected file put back | Changed outside `src/` |
| --------- | ------ | ------------------------------------------ | --------------------------------------- | --------------------------------- | -------------------------------------- | -------------------------------- | ----------------------- | ---------------------- |
| A         | 12     | 6 / 5 / 1                                  | 11 / 0 / 1                              | 11 / 1 / 0                        | 12 / 0 / 0                             | 12 / 0 / 0                       | 0                       | 1                      |
| B         | 11     | 10 / 1 / 0                                 | 11 / 0 / 0                              | 11 / 0 / 0                        | 11 / 0 / 0                             | 11 / 0 / 0                       | 1                       | 0                      |
| C         | 11     | 8 / 3 / 0                                  | 10 / 1 / 0                              | 11 / 0 / 0                        | 11 / 0 / 0                             | 11 / 0 / 0                       | 0                       | 0                      |

## MCP servers

Of the runs that count under each condition with an MCP server; A has none. A tool of a server is named `mcp__<server>__<tool>`.

| Condition | Server                      | Runs that count | Runs that called it | Calls | Median calls per run |
| --------- | --------------------------- | --------------- | ------------------- | ----- | -------------------- |
| B         | `wcag-evidence-mcp`         | 11              | 10/11 (90.9%)       | 32    | 3                    |
| C         | `mcp-accessibility-scanner` | 11              | 11/11 (100.0%)      | 33    | 3                    |

| Condition | Tool                                        | Calls | Runs that called it |
| --------- | ------------------------------------------- | ----- | ------------------- |
| B         | `mcp__wcag-evidence-mcp__audit_route`       | 30    | 10                  |
| B         | `mcp__wcag-evidence-mcp__explain_criterion` | 2     | 1                   |
| C         | `mcp__mcp-accessibility-scanner__scan_page` | 33    | 11                  |

## Models

Every run with a session, by its last record: the model that it asked for, each model that answered in its messages, and each model in its cost by model, which also counts compaction. A model is the one asked for when their ids match without the date of a snapshot, such as `-20261101`. A run that a model other than the one asked for answered is marked, and the options say whether it counts (ADR 0014; ADR 0017, decision 6).

| Condition | Model               | Asked for | Answered in runs | In the cost of runs |
| --------- | ------------------- | --------- | ---------------- | ------------------- |
| A         | `claude-sonnet-5-5` | yes       | 12               | 12                  |
| B         | `claude-haiku-5-5`  | no        | 1                | 1                   |
| B         | `claude-sonnet-5-5` | yes       | 11               | 10                  |
| C         | `claude-sonnet-5-5` | yes       | 12               | 12                  |

Runs that a model other than the one asked for answered:

- `alt-text`, B, repetition 2: `claude-haiku-5-5`; it counts.

## Attempts

Every attempt of every run, from every record of the file: the runner attempts a run again after an infrastructure failure, and an attempt graded again has a new record. The failures are those of every record, a grade that failed and was done again included, and the cost is that of every attempt, those cut by the usage limit included (ADR 0015).

| Condition | Runs | Attempts | Runs attempted again | Grades again | Failed before the agent | Failed session | Cut by the usage limit | Grader failed | Cost of every attempt |
| --------- | ---- | -------- | -------------------- | ------------ | ----------------------- | -------------- | ---------------------- | ------------- | --------------------- |
| A         | 12   | 13       | 1                    | 1            | 0                       | 0              | 1                      | 1             | 2.60 USD              |
| B         | 12   | 12       | 0                    | 0            | 0                       | 1              | 0                      | 0             | 4.00 USD (2 unknown)  |
| C         | 12   | 12       | 0                    | 0            | 0                       | 0              | 0                      | 1             | 3.60 USD              |

## Runs flagged for review

Runs whose last record marks something for a person to review: a path outside the run's folder, a command or an access to the network, by the index of the event in the run's raw events, or a change that git could not read, whose app is saved in place of the diff:

- `alt-text`, C, repetition 1: path at event 12.
