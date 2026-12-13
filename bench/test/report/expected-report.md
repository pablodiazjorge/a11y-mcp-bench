# Report of study-1

`npm run report` writes this report from a results file and the ground truth of the defects, and the same files give the same report. It reads the last record of each run (a task, a condition and a repetition). A run counts when that record has no infrastructure failure, which is not a run of the agent (ADR 0015).

The report makes none of the choices that belong to the preregistration (ADR 0002, rule 1): which analysis is primary, how the p-values are adjusted for several comparisons and which runs are excluded. No analysis here is marked primary, every p-value is unadjusted, and the options below are the ones that the report was given.

## Options

- **Runs planned per task and condition:** 3. A task with fewer runs that count under a condition is incomplete there, and leaves the paired analyses.
- **Strata in the paired analyses:** `axe-core`, `keyboard-and-focus`, `angular-context`, `control`.
- **Runs that a model other than the one asked for answered:** they count.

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

The same counts, by what a task's hidden test shares with the server of condition B: a definition, such as what counts as visible focus, or the version of axe-core. Through it, B can tell the agent what the grader checks, and the report gives each group apart (ADR 0011, decision 10).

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

Each comparison pairs the tasks of the strata in the options. A task enters when runs count under both conditions and neither is incomplete; the others leave it, and are listed. The analyses are those of `bench/power/analyses.md`, on the tests of `bench/src/stats.ts`: the McNemar tests count the pairs that only one condition fixed, a pair being a task by the majority of its runs or two runs with the same repetition; the others read each task's difference in the share of its runs that count and fixed it. The favor columns count those pairs or tasks for each condition. Every p-value is two-sided and unadjusted, and n/a when there are too few pairs for the test.

### B against A

Tasks that enter: 3. Mean difference in the share of fixed runs, B minus A: +33.3 points.

- Incomplete under B: `tab-order`.

| Analysis                                  | Tasks | Pairs | Favor A | Favor B | Statistic          | p-value |
| ----------------------------------------- | ----- | ----- | ------- | ------- | ------------------ | ------- |
| Majority (`majority`)                     | 3     | 3     | 0       | 2       |                    | 0.5000  |
| Every run as a pair (`each-run`)          | 3     | 9     | 1       | 4       |                    | 0.3750  |
| Sign test (`sign`)                        | 3     | 3     | 1       | 2       |                    | 1.0000  |
| Wilcoxon signed-rank (`wilcoxon`)         | 3     | 3     | 1       | 2       | W+ = 5             | 0.5000  |
| Clustered McNemar (`clustered-mcnemar`)   | 3     | 9     | 1       | 4       | chi-square = 1.000 | 0.3173  |
| Paired, normal (Miller) (`paired-normal`) | 3     | 3     | 1       | 2       | z = 1.000          | 0.3173  |
| Paired t (`paired-t`)                     | 3     | 3     | 1       | 2       | t = 1.000          | 0.4226  |

### C against A

Tasks that enter: 3. Mean difference in the share of fixed runs, C minus A: +22.2 points.

- Incomplete under C: `tab-order`.

| Analysis                                  | Tasks | Pairs | Favor A | Favor C | Statistic          | p-value |
| ----------------------------------------- | ----- | ----- | ------- | ------- | ------------------ | ------- |
| Majority (`majority`)                     | 3     | 3     | 0       | 1       |                    | 1.0000  |
| Every run as a pair (`each-run`)          | 3     | 9     | 0       | 2       |                    | 0.5000  |
| Sign test (`sign`)                        | 3     | 3     | 0       | 2       |                    | 0.5000  |
| Wilcoxon signed-rank (`wilcoxon`)         | 3     | 3     | 0       | 2       | W+ = 3             | 0.5000  |
| Clustered McNemar (`clustered-mcnemar`)   | 3     | 9     | 0       | 2       | chi-square = 2.000 | 0.1573  |
| Paired, normal (Miller) (`paired-normal`) | 3     | 3     | 0       | 2       | z = 2.000          | 0.0455  |
| Paired t (`paired-t`)                     | 3     | 3     | 0       | 2       | t = 2.000          | 0.1835  |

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

Every run with a session, by its last record: the model that it asked for, each model that answered in its messages, and each model in its cost by model, which also counts compaction. A model is the one asked for when their ids match without the date of a snapshot, such as `-20261101`. A run that a model other than the one asked for answered is marked, and the preregistration says how it counts (ADR 0014).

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
