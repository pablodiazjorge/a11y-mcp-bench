# Analyses of each task's runs

These tables check the analyses that read every run of each task, at the sizes the study may have (20 to 60 tasks): whether each keeps its false-positive rate at effect 0, and how much power it gives. They began beside the exact McNemar test on one pair per task, with each condition counted as having fixed the task when it fixed the majority of its runs, one of the rules of [`tables.md`](tables.md), which ADR 0011 first planned as study 1's primary test. [ADR 0017](../../docs/adr/0017-study-1-analysis-and-preregistration.md) takes the Wilcoxon signed-rank test as the primary test instead, keeps the majority as a secondary analysis, and cites the last three sections below. They use the model of [`tables.md`](tables.md), which explains its terms (power, the false-positive rate, sigma, tau, the effect and the Monte Carlo method), with one comparison, a server condition (B) against no server (A).

`npm run gen` writes this file from `bench/src/analyses-tables.ts`, and `npm run power --workspace bench` writes it alone; do not edit it by hand. `analyses.json` holds every number, with each cell's seed: simulation version 1, base seed 1, 10,000 simulated studies per cell, sigma = 1.5.

## The analyses

Each condition runs each task k times (3 or 5 here) and fixes it in some of those runs. A task's difference is the runs fixed in B minus the runs fixed in A.

- **Majority:** the exact McNemar test on one pair per task, where a condition counts as having fixed the task when it fixed more than half of its runs.
- **Every run as a pair:** the exact McNemar test with each run as its own pair. It treats the runs of a task as independent, which they are not when tau is above 0.
- **Sign test:** an exact test, whose p-value comes from counting the possible outcomes rather than from an approximation. It counts the tasks where B fixed more runs and those where A did, and asks whether they split more unevenly than a fair coin would.
- **Wilcoxon signed-rank:** the exact test of `bench/src/stats.ts`, study 1's primary test. It ranks the differences by size, with equal sizes sharing a rank, and asks whether the ranks of the positive differences outweigh those of the negative ones more than chance would.
- **Clustered McNemar:** the McNemar test on every run as a pair, with its uncertainty measured from how the tasks vary rather than how the runs vary, so that runs of one task that tend to agree do not make it overconfident (Durkalski and coauthors, Statistics in Medicine, 2003, with the formula of the R package clust.bin.pair). It is a large-sample test: its p-value comes from an approximation, the chi-square distribution, that is accurate only with many tasks.
- **Paired, normal (Miller):** the average over the tasks of the difference in the share of runs fixed, divided by its standard error (how much that average would vary with another set of tasks), and compared with the normal curve, as ["Adding Error Bars to Evals"](https://arxiv.org/abs/2411.00640) (Evan Miller, 2024) does. It is a large-sample test too, so it can pass the nominal level with few tasks.
- **Paired t (extra):** the same statistic read against Student's t, a wider curve than the normal that allows for estimating the spread from few tasks (with degrees of freedom one less than the tasks): the paired t-test. Miller, writing for evals with many questions, gives no rule for few; this column shows what the usual small-sample rule changes.

The last three are near relatives: with k runs per task, the clustered McNemar statistic is the paired statistic squared, with the variance taken around 0 instead of around the mean, and divided by n rather than n - 1.

These tables leave out a mixed-effects logistic model, a regression that gives each task its own baseline. The project adds no dependency, so it would need its own fitting code, an integral over each baseline inside a numerical optimization with checks that it converged, and it could not be made sound and run 10,000 times per cell within the time of `npm run gen`. Its tests are large-sample as well, so with 20 to 60 tasks they would share the limits of the clustered McNemar test and of the paired test with the normal reference.

## How to read the tables

- Each cell is a percentage: the false-positive rate at effect 0, and the power at the other effects. The columns are the number of tasks, and Runs is k, the runs per task and condition.
- The power of the majority and of the sign test is computed exactly from the model; that of the other analyses is a Monte Carlo estimate, with a standard error of at most 0.5 points.
- At effect 0, a Monte Carlo rate more than 3 standard errors above 5%, too far to be simulation noise, is in bold. With no effect the two conditions of a task are interchangeable, so the sign and Wilcoxon tests, which are exact tests, stay at or under 5%; the Wilcoxon test's Monte Carlo values can still pass it by the Monte Carlo error.
- The power of an analysis that passes the nominal level is not comparable with the others: part of it comes from false positives.

## False positives at effect 0

### tau = 0, fix rate 50% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 1.1%     | 1.9%     | 2.3%     | 2.6%     | 2.9%     |
| Majority                | 5    | 0.7%     | 1.6%     | 2.1%     | 2.3%     | 2.6%     |
| Every run as a pair     | 3    | 2.9%     | 3.1%     | 3.8%     | 3.5%     | 3.9%     |
| Every run as a pair     | 5    | 3.2%     | 3.7%     | 3.8%     | 3.6%     | 4.2%     |
| Sign test               | 3    | 2.4%     | 3.0%     | 2.9%     | 3.0%     | 3.2%     |
| Sign test               | 5    | 2.5%     | 3.0%     | 3.0%     | 3.1%     | 3.5%     |
| Wilcoxon signed-rank    | 3    | 3.1%     | 3.8%     | 4.4%     | 4.2%     | 4.7%     |
| Wilcoxon signed-rank    | 5    | 4.0%     | 4.2%     | 4.8%     | 4.5%     | 5.0%     |
| Clustered McNemar       | 3    | 4.9%     | 5.0%     | 5.1%     | 4.6%     | 5.1%     |
| Clustered McNemar       | 5    | 5.0%     | 4.6%     | 5.0%     | 4.7%     | 5.1%     |
| Paired, normal (Miller) | 3    | **6.5%** | **6.3%** | **6.1%** | 5.4%     | 5.6%     |
| Paired, normal (Miller) | 5    | **6.4%** | 5.6%     | **5.9%** | 5.3%     | 5.7%     |
| Paired t (extra)        | 3    | 5.3%     | 5.1%     | 5.1%     | 4.7%     | 5.2%     |
| Paired t (extra)        | 5    | 5.2%     | 4.8%     | 5.1%     | 4.8%     | 5.2%     |

### tau = 0.5, fix rate 50% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 1.2%     | 2.1%     | 2.4%     | 2.7%     | 2.9%     |
| Majority                | 5    | 1.0%     | 1.8%     | 2.3%     | 2.5%     | 2.8%     |
| Every run as a pair     | 3    | 3.7%     | 3.9%     | 4.5%     | 4.6%     | 4.7%     |
| Every run as a pair     | 5    | 5.1%     | 5.3%     | **5.8%** | 5.6%     | **5.9%** |
| Sign test               | 3    | 2.4%     | 3.0%     | 2.9%     | 3.0%     | 3.3%     |
| Sign test               | 5    | 2.6%     | 2.9%     | 3.0%     | 3.1%     | 3.5%     |
| Wilcoxon signed-rank    | 3    | 3.1%     | 3.7%     | 4.2%     | 4.6%     | 4.6%     |
| Wilcoxon signed-rank    | 5    | 3.9%     | 4.3%     | 4.8%     | 4.9%     | 4.8%     |
| Clustered McNemar       | 3    | 4.9%     | 4.7%     | 4.8%     | 4.9%     | 4.9%     |
| Clustered McNemar       | 5    | 4.6%     | 4.6%     | 5.0%     | 4.8%     | 4.8%     |
| Paired, normal (Miller) | 3    | **6.2%** | **5.8%** | **5.8%** | 5.7%     | 5.3%     |
| Paired, normal (Miller) | 5    | **6.3%** | **5.7%** | **5.8%** | 5.5%     | 5.3%     |
| Paired t (extra)        | 3    | 5.1%     | 4.7%     | 4.8%     | 5.0%     | 5.0%     |
| Paired t (extra)        | 5    | 4.9%     | 4.7%     | 5.1%     | 4.9%     | 4.9%     |

### tau = 1, fix rate 50% in A

| Analysis                | Runs | 20 tasks | 30 tasks  | 40 tasks  | 48 tasks  | 60 tasks  |
| ----------------------- | ---- | -------- | --------- | --------- | --------- | --------- |
| Majority                | 3    | 1.5%     | 2.2%      | 2.6%      | 2.8%      | 3.0%      |
| Majority                | 5    | 1.4%     | 2.1%      | 2.5%      | 2.7%      | 2.9%      |
| Every run as a pair     | 3    | 5.5%     | **5.9%**  | **6.6%**  | **6.4%**  | **6.9%**  |
| Every run as a pair     | 5    | **9.6%** | **10.1%** | **10.1%** | **10.6%** | **10.7%** |
| Sign test               | 3    | 2.4%     | 3.0%      | 3.0%      | 3.0%      | 3.4%      |
| Sign test               | 5    | 2.7%     | 2.9%      | 3.0%      | 3.3%      | 3.6%      |
| Wilcoxon signed-rank    | 3    | 3.5%     | 4.1%      | 4.5%      | 4.6%      | 4.7%      |
| Wilcoxon signed-rank    | 5    | 4.2%     | 4.5%      | 4.9%      | 5.3%      | 5.1%      |
| Clustered McNemar       | 3    | 4.8%     | 4.6%      | 4.9%      | 4.6%      | 4.9%      |
| Clustered McNemar       | 5    | 4.4%     | 4.7%      | 4.9%      | 5.1%      | 5.1%      |
| Paired, normal (Miller) | 3    | **6.3%** | 5.6%      | 5.7%      | 5.5%      | 5.4%      |
| Paired, normal (Miller) | 5    | **6.5%** | **5.9%**  | **5.8%**  | **5.8%**  | 5.6%      |
| Paired t (extra)        | 3    | 5.0%     | 4.8%      | 5.0%      | 4.7%      | 5.0%      |
| Paired t (extra)        | 5    | 4.9%     | 4.9%      | 5.0%      | 5.3%      | 5.1%      |

### tau = 0, fix rate 30% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 0.7%     | 1.5%     | 2.1%     | 2.3%     | 2.6%     |
| Majority                | 5    | 0.4%     | 1.1%     | 1.7%     | 2.0%     | 2.3%     |
| Every run as a pair     | 3    | 2.9%     | 3.0%     | 3.6%     | 3.6%     | 3.7%     |
| Every run as a pair     | 5    | 3.1%     | 3.5%     | 3.6%     | 3.8%     | 3.6%     |
| Sign test               | 3    | 2.3%     | 2.8%     | 2.9%     | 3.0%     | 3.1%     |
| Sign test               | 5    | 2.4%     | 3.0%     | 2.9%     | 3.0%     | 3.3%     |
| Wilcoxon signed-rank    | 3    | 2.8%     | 3.5%     | 4.1%     | 4.3%     | 4.5%     |
| Wilcoxon signed-rank    | 5    | 3.5%     | 4.4%     | 4.5%     | 4.8%     | 4.6%     |
| Clustered McNemar       | 3    | 4.7%     | 5.2%     | 5.1%     | 4.9%     | 5.0%     |
| Clustered McNemar       | 5    | 4.7%     | 5.0%     | 4.7%     | 4.9%     | 4.7%     |
| Paired, normal (Miller) | 3    | **6.3%** | **6.3%** | **6.0%** | 5.6%     | 5.6%     |
| Paired, normal (Miller) | 5    | **6.3%** | **6.1%** | 5.6%     | **5.7%** | 5.1%     |
| Paired t (extra)        | 3    | 5.1%     | 5.3%     | 5.1%     | 4.9%     | 5.0%     |
| Paired t (extra)        | 5    | 5.0%     | 5.2%     | 4.8%     | 5.0%     | 4.7%     |

### tau = 0.5, fix rate 30% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 0.8%     | 1.7%     | 2.2%     | 2.4%     | 2.7%     |
| Majority                | 5    | 0.5%     | 1.3%     | 1.9%     | 2.2%     | 2.5%     |
| Every run as a pair     | 3    | 3.4%     | 4.2%     | 4.4%     | 4.3%     | 4.8%     |
| Every run as a pair     | 5    | 4.8%     | 5.4%     | 5.3%     | **5.8%** | 5.6%     |
| Sign test               | 3    | 2.3%     | 2.9%     | 2.9%     | 3.0%     | 3.1%     |
| Sign test               | 5    | 2.5%     | 3.0%     | 3.0%     | 3.0%     | 3.4%     |
| Wilcoxon signed-rank    | 3    | 2.8%     | 3.9%     | 4.3%     | 4.1%     | 4.9%     |
| Wilcoxon signed-rank    | 5    | 3.8%     | 4.6%     | 4.4%     | 4.8%     | 4.6%     |
| Clustered McNemar       | 3    | 4.8%     | 5.3%     | 5.0%     | 4.6%     | 5.2%     |
| Clustered McNemar       | 5    | 4.8%     | 5.0%     | 4.5%     | 4.9%     | 4.6%     |
| Paired, normal (Miller) | 3    | **6.4%** | **6.6%** | **6.0%** | 5.5%     | **5.8%** |
| Paired, normal (Miller) | 5    | **6.3%** | **6.0%** | 5.3%     | 5.5%     | 5.2%     |
| Paired t (extra)        | 3    | 5.1%     | 5.4%     | 5.0%     | 4.7%     | 5.3%     |
| Paired t (extra)        | 5    | 5.1%     | 5.1%     | 4.5%     | 4.9%     | 4.7%     |

### tau = 1, fix rate 30% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks  | 48 tasks  | 60 tasks  |
| ----------------------- | ---- | -------- | -------- | --------- | --------- | --------- |
| Majority                | 3    | 1.1%     | 1.9%     | 2.3%      | 2.5%      | 2.8%      |
| Majority                | 5    | 0.9%     | 1.7%     | 2.2%      | 2.4%      | 2.7%      |
| Every run as a pair     | 3    | 5.7%     | 5.5%     | **6.1%**  | **6.4%**  | **6.8%**  |
| Every run as a pair     | 5    | **8.7%** | **9.7%** | **10.2%** | **10.1%** | **10.3%** |
| Sign test               | 3    | 2.4%     | 2.9%     | 2.9%      | 3.0%      | 3.2%      |
| Sign test               | 5    | 2.5%     | 3.0%     | 3.0%      | 3.1%      | 3.5%      |
| Wilcoxon signed-rank    | 3    | 3.4%     | 4.1%     | 4.1%      | 4.4%      | 4.7%      |
| Wilcoxon signed-rank    | 5    | 4.0%     | 4.9%     | 5.0%      | 4.9%      | 4.7%      |
| Clustered McNemar       | 3    | 4.9%     | 4.8%     | 4.5%      | 4.6%      | 5.1%      |
| Clustered McNemar       | 5    | 4.5%     | 5.0%     | 4.9%      | 5.0%      | 4.8%      |
| Paired, normal (Miller) | 3    | **6.4%** | 5.6%     | 5.4%      | 5.3%      | 5.6%      |
| Paired, normal (Miller) | 5    | **6.3%** | **6.0%** | **5.7%**  | **5.8%**  | 5.5%      |
| Paired t (extra)        | 3    | 5.2%     | 4.9%     | 4.5%      | 4.7%      | 5.1%      |
| Paired t (extra)        | 5    | 4.9%     | 5.2%     | 5.0%      | 5.1%      | 4.9%      |

### tau = 0, fix rate 70% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 0.7%     | 1.5%     | 2.1%     | 2.3%     | 2.6%     |
| Majority                | 5    | 0.4%     | 1.1%     | 1.7%     | 2.0%     | 2.3%     |
| Every run as a pair     | 3    | 3.0%     | 3.3%     | 3.0%     | 3.6%     | 3.2%     |
| Every run as a pair     | 5    | 3.0%     | 3.6%     | 3.4%     | 4.1%     | 3.6%     |
| Sign test               | 3    | 2.3%     | 2.8%     | 2.9%     | 3.0%     | 3.1%     |
| Sign test               | 5    | 2.4%     | 3.0%     | 2.9%     | 3.0%     | 3.3%     |
| Wilcoxon signed-rank    | 3    | 2.9%     | 3.6%     | 3.7%     | 4.2%     | 4.2%     |
| Wilcoxon signed-rank    | 5    | 3.4%     | 4.3%     | 4.4%     | 4.7%     | 4.7%     |
| Clustered McNemar       | 3    | 4.7%     | 5.0%     | 4.6%     | 4.9%     | 4.4%     |
| Clustered McNemar       | 5    | 4.5%     | 4.8%     | 4.6%     | 4.9%     | 4.8%     |
| Paired, normal (Miller) | 3    | **6.2%** | **6.1%** | 5.3%     | 5.4%     | 5.0%     |
| Paired, normal (Miller) | 5    | **6.1%** | **5.9%** | 5.5%     | 5.7%     | 5.4%     |
| Paired t (extra)        | 3    | 5.1%     | 5.1%     | 4.6%     | 4.9%     | 4.5%     |
| Paired t (extra)        | 5    | 4.7%     | 4.9%     | 4.7%     | 4.9%     | 4.8%     |

### tau = 0.5, fix rate 70% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 0.8%     | 1.7%     | 2.2%     | 2.4%     | 2.7%     |
| Majority                | 5    | 0.5%     | 1.3%     | 1.9%     | 2.2%     | 2.5%     |
| Every run as a pair     | 3    | 3.8%     | 3.9%     | 4.4%     | 4.1%     | 4.8%     |
| Every run as a pair     | 5    | 4.5%     | 5.0%     | **5.8%** | 5.5%     | 5.3%     |
| Sign test               | 3    | 2.3%     | 2.9%     | 2.9%     | 3.0%     | 3.1%     |
| Sign test               | 5    | 2.5%     | 3.0%     | 3.0%     | 3.0%     | 3.4%     |
| Wilcoxon signed-rank    | 3    | 3.1%     | 3.8%     | 4.6%     | 4.2%     | 4.6%     |
| Wilcoxon signed-rank    | 5    | 3.5%     | 4.2%     | 4.7%     | 4.8%     | 4.5%     |
| Clustered McNemar       | 3    | 5.1%     | 5.0%     | 5.3%     | 4.8%     | 5.0%     |
| Clustered McNemar       | 5    | 4.4%     | 4.6%     | 4.9%     | 4.9%     | 4.4%     |
| Paired, normal (Miller) | 3    | **6.8%** | **6.2%** | **6.2%** | 5.4%     | 5.6%     |
| Paired, normal (Miller) | 5    | **6.1%** | **5.8%** | 5.7%     | 5.4%     | 5.0%     |
| Paired t (extra)        | 3    | 5.5%     | 5.1%     | 5.3%     | 4.8%     | 5.1%     |
| Paired t (extra)        | 5    | 4.8%     | 4.8%     | 5.0%     | 4.9%     | 4.5%     |

### tau = 1, fix rate 70% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 1.1%     | 1.9%     | 2.3%     | 2.5%     | 2.8%     |
| Majority                | 5    | 0.9%     | 1.7%     | 2.2%     | 2.4%     | 2.7%     |
| Every run as a pair     | 3    | 5.4%     | 5.5%     | **6.6%** | **6.4%** | **6.8%** |
| Every run as a pair     | 5    | **8.6%** | **9.2%** | **9.8%** | **9.9%** | **9.9%** |
| Sign test               | 3    | 2.4%     | 2.9%     | 2.9%     | 3.0%     | 3.2%     |
| Sign test               | 5    | 2.5%     | 3.0%     | 3.0%     | 3.1%     | 3.5%     |
| Wilcoxon signed-rank    | 3    | 3.3%     | 3.8%     | 4.8%     | 4.5%     | 4.7%     |
| Wilcoxon signed-rank    | 5    | 3.8%     | 4.6%     | 4.9%     | 4.7%     | 4.7%     |
| Clustered McNemar       | 3    | 4.7%     | 4.4%     | 5.2%     | 4.7%     | 4.9%     |
| Clustered McNemar       | 5    | 4.4%     | 4.6%     | 4.9%     | 4.5%     | 4.8%     |
| Paired, normal (Miller) | 3    | **6.2%** | 5.5%     | **6.2%** | 5.5%     | 5.4%     |
| Paired, normal (Miller) | 5    | **6.1%** | **5.8%** | 5.6%     | 5.3%     | 5.3%     |
| Paired t (extra)        | 3    | 4.8%     | 4.6%     | 5.3%     | 4.7%     | 5.0%     |
| Paired t (extra)        | 5    | 4.7%     | 4.7%     | 5.0%     | 4.7%     | 4.9%     |

## Power at tau = 0.5

### +10 points, fix rate 50% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 6.3%     | 12.7%    | 18.7%    | 23.9%    | 31.0%    |
| Majority                | 5    | 6.8%     | 15.4%    | 23.3%    | 29.6%    | 38.9%    |
| Every run as a pair     | 3    | 19.5%    | 29.2%    | 39.8%    | 47.0%    | 56.5%    |
| Every run as a pair     | 5    | 32.8%    | 47.7%    | 59.4%    | 68.6%    | 77.7%    |
| Sign test               | 3    | 12.5%    | 21.3%    | 27.9%    | 33.9%    | 43.4%    |
| Sign test               | 5    | 18.5%    | 29.5%    | 39.8%    | 48.1%    | 59.9%    |
| Wilcoxon signed-rank    | 3    | 17.4%    | 28.2%    | 38.3%    | 45.6%    | 55.2%    |
| Wilcoxon signed-rank    | 5    | 27.0%    | 41.7%    | 53.9%    | 64.0%    | 73.2%    |
| Clustered McNemar       | 3    | 21.2%    | 30.8%    | 40.1%    | 46.9%    | 56.3%    |
| Clustered McNemar       | 5    | 29.2%    | 42.8%    | 54.6%    | 64.6%    | 73.8%    |
| Paired, normal (Miller) | 3    | 25.0%    | 34.3%    | 43.0%    | 49.5%    | 57.7%    |
| Paired, normal (Miller) | 5    | 34.8%    | 46.6%    | 57.6%    | 67.2%    | 75.5%    |
| Paired t (extra)        | 3    | 21.7%    | 31.5%    | 40.5%    | 47.3%    | 56.5%    |
| Paired t (extra)        | 5    | 30.6%    | 43.2%    | 55.1%    | 65.0%    | 74.1%    |

### +15 points, fix rate 50% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 14.6%    | 29.2%    | 42.2%    | 52.0%    | 64.0%    |
| Majority                | 5    | 17.1%    | 36.3%    | 51.9%    | 62.6%    | 75.3%    |
| Every run as a pair     | 3    | 39.6%    | 57.3%    | 73.9%    | 81.4%    | 89.5%    |
| Every run as a pair     | 5    | 62.8%    | 82.0%    | 91.1%    | 95.3%    | 98.5%    |
| Sign test               | 3    | 27.7%    | 45.9%    | 58.8%    | 68.2%    | 79.7%    |
| Sign test               | 5    | 40.9%    | 61.4%    | 76.0%    | 84.5%    | 92.5%    |
| Wilcoxon signed-rank    | 3    | 36.1%    | 55.2%    | 71.6%    | 80.0%    | 88.4%    |
| Wilcoxon signed-rank    | 5    | 54.9%    | 76.3%    | 88.2%    | 93.5%    | 97.6%    |
| Clustered McNemar       | 3    | 41.9%    | 58.2%    | 73.4%    | 80.9%    | 89.0%    |
| Clustered McNemar       | 5    | 57.5%    | 77.5%    | 88.6%    | 94.0%    | 97.8%    |
| Paired, normal (Miller) | 3    | 46.6%    | 62.2%    | 76.3%    | 82.7%    | 89.8%    |
| Paired, normal (Miller) | 5    | 63.3%    | 80.4%    | 90.0%    | 94.7%    | 98.1%    |
| Paired t (extra)        | 3    | 42.7%    | 58.8%    | 73.6%    | 81.1%    | 89.1%    |
| Paired t (extra)        | 5    | 59.2%    | 77.8%    | 88.8%    | 94.1%    | 97.8%    |

### +20 points, fix rate 50% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 28.3%    | 52.1%    | 69.3%    | 79.5%    | 89.0%    |
| Majority                | 5    | 34.0%    | 62.5%    | 79.7%    | 88.2%    | 95.1%    |
| Every run as a pair     | 3    | 65.0%    | 84.8%    | 93.5%    | 97.2%    | 99.0%    |
| Every run as a pair     | 5    | 87.0%    | 97.3%    | 99.3%    | 99.8%    | 100.0%   |
| Sign test               | 3    | 49.0%    | 72.7%    | 85.3%    | 91.6%    | 96.8%    |
| Sign test               | 5    | 67.2%    | 87.0%    | 95.4%    | 98.2%    | 99.6%    |
| Wilcoxon signed-rank    | 3    | 59.8%    | 82.6%    | 92.4%    | 96.6%    | 98.8%    |
| Wilcoxon signed-rank    | 5    | 81.3%    | 95.1%    | 98.9%    | 99.7%    | 100.0%   |
| Clustered McNemar       | 3    | 65.5%    | 84.8%    | 93.3%    | 96.9%    | 98.9%    |
| Clustered McNemar       | 5    | 83.3%    | 95.4%    | 99.0%    | 99.6%    | 100.0%   |
| Paired, normal (Miller) | 3    | 70.1%    | 86.9%    | 94.3%    | 97.4%    | 99.0%    |
| Paired, normal (Miller) | 5    | 87.1%    | 96.5%    | 99.2%    | 99.7%    | 100.0%   |
| Paired t (extra)        | 3    | 66.2%    | 85.2%    | 93.4%    | 97.0%    | 98.9%    |
| Paired t (extra)        | 5    | 84.4%    | 95.5%    | 99.0%    | 99.7%    | 100.0%   |

### +10 points, fix rate 30% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 5.7%     | 12.7%    | 19.0%    | 24.2%    | 32.1%    |
| Majority                | 5    | 5.9%     | 14.8%    | 23.3%    | 29.7%    | 39.3%    |
| Every run as a pair     | 3    | 19.9%    | 31.2%    | 41.3%    | 48.6%    | 59.5%    |
| Every run as a pair     | 5    | 34.9%    | 50.3%    | 63.1%    | 71.0%    | 80.4%    |
| Sign test               | 3    | 13.3%    | 22.7%    | 30.0%    | 36.3%    | 46.0%    |
| Sign test               | 5    | 19.6%    | 32.0%    | 42.7%    | 51.1%    | 63.3%    |
| Wilcoxon signed-rank    | 3    | 17.2%    | 29.6%    | 39.4%    | 47.2%    | 58.4%    |
| Wilcoxon signed-rank    | 5    | 29.0%    | 44.4%    | 58.2%    | 66.6%    | 76.3%    |
| Clustered McNemar       | 3    | 22.0%    | 33.0%    | 42.0%    | 48.8%    | 59.7%    |
| Clustered McNemar       | 5    | 31.5%    | 45.8%    | 59.3%    | 67.3%    | 77.0%    |
| Paired, normal (Miller) | 3    | 25.6%    | 36.7%    | 45.4%    | 51.6%    | 61.3%    |
| Paired, normal (Miller) | 5    | 36.8%    | 49.5%    | 61.6%    | 69.8%    | 78.4%    |
| Paired t (extra)        | 3    | 22.5%    | 33.6%    | 42.2%    | 49.1%    | 60.0%    |
| Paired t (extra)        | 5    | 32.8%    | 46.2%    | 59.7%    | 67.7%    | 77.2%    |

### +15 points, fix rate 30% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 14.2%    | 29.4%    | 42.7%    | 52.6%    | 65.0%    |
| Majority                | 5    | 16.4%    | 36.1%    | 52.2%    | 62.9%    | 75.7%    |
| Every run as a pair     | 3    | 40.8%    | 59.9%    | 74.7%    | 82.5%    | 90.1%    |
| Every run as a pair     | 5    | 65.2%    | 83.2%    | 92.2%    | 96.2%    | 98.6%    |
| Sign test               | 3    | 28.6%    | 47.4%    | 60.5%    | 69.9%    | 81.2%    |
| Sign test               | 5    | 42.1%    | 63.3%    | 77.7%    | 85.8%    | 93.4%    |
| Wilcoxon signed-rank    | 3    | 36.1%    | 57.7%    | 72.8%    | 81.0%    | 89.4%    |
| Wilcoxon signed-rank    | 5    | 57.0%    | 78.2%    | 89.1%    | 94.8%    | 97.8%    |
| Clustered McNemar       | 3    | 42.3%    | 61.3%    | 74.7%    | 82.5%    | 90.0%    |
| Clustered McNemar       | 5    | 59.7%    | 79.2%    | 89.9%    | 95.1%    | 97.9%    |
| Paired, normal (Miller) | 3    | 47.3%    | 65.1%    | 77.1%    | 84.0%    | 90.6%    |
| Paired, normal (Miller) | 5    | 65.7%    | 81.8%    | 91.1%    | 95.7%    | 98.1%    |
| Paired t (extra)        | 3    | 43.2%    | 61.9%    | 74.8%    | 82.7%    | 90.1%    |
| Paired t (extra)        | 5    | 61.3%    | 79.5%    | 90.0%    | 95.2%    | 98.0%    |

### +20 points, fix rate 30% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 28.3%    | 52.1%    | 69.3%    | 79.5%    | 89.0%    |
| Majority                | 5    | 34.0%    | 62.5%    | 79.7%    | 88.2%    | 95.1%    |
| Every run as a pair     | 3    | 65.2%    | 84.6%    | 93.7%    | 97.1%    | 99.2%    |
| Every run as a pair     | 5    | 87.2%    | 96.9%    | 99.4%    | 99.8%    | 100.0%   |
| Sign test               | 3    | 49.0%    | 72.7%    | 85.3%    | 91.6%    | 96.8%    |
| Sign test               | 5    | 67.2%    | 87.0%    | 95.4%    | 98.2%    | 99.6%    |
| Wilcoxon signed-rank    | 3    | 60.1%    | 82.6%    | 92.8%    | 96.2%    | 99.0%    |
| Wilcoxon signed-rank    | 5    | 81.2%    | 95.0%    | 98.9%    | 99.7%    | 100.0%   |
| Clustered McNemar       | 3    | 66.0%    | 84.7%    | 93.4%    | 96.6%    | 99.2%    |
| Clustered McNemar       | 5    | 83.1%    | 95.6%    | 99.1%    | 99.7%    | 100.0%   |
| Paired, normal (Miller) | 3    | 70.4%    | 87.1%    | 94.5%    | 97.1%    | 99.3%    |
| Paired, normal (Miller) | 5    | 86.8%    | 96.4%    | 99.2%    | 99.7%    | 100.0%   |
| Paired t (extra)        | 3    | 66.6%    | 85.1%    | 93.6%    | 96.7%    | 99.2%    |
| Paired t (extra)        | 5    | 84.1%    | 95.7%    | 99.1%    | 99.7%    | 100.0%   |

### +10 points, fix rate 70% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 4.3%     | 11.9%    | 19.5%    | 25.3%    | 33.8%    |
| Majority                | 5    | 3.9%     | 12.7%    | 22.4%    | 29.8%    | 39.9%    |
| Every run as a pair     | 3    | 23.2%    | 34.9%    | 45.9%    | 55.9%    | 65.5%    |
| Every run as a pair     | 5    | 38.4%    | 57.3%    | 70.2%    | 78.1%    | 86.8%    |
| Sign test               | 3    | 15.2%    | 26.0%    | 35.6%    | 42.5%    | 52.7%    |
| Sign test               | 5    | 22.7%    | 38.3%    | 49.9%    | 58.9%    | 71.0%    |
| Wilcoxon signed-rank    | 3    | 19.1%    | 32.7%    | 44.4%    | 54.2%    | 64.4%    |
| Wilcoxon signed-rank    | 5    | 31.6%    | 50.7%    | 65.1%    | 74.6%    | 83.8%    |
| Clustered McNemar       | 3    | 25.3%    | 37.4%    | 47.3%    | 56.4%    | 66.1%    |
| Clustered McNemar       | 5    | 35.2%    | 52.7%    | 66.6%    | 75.3%    | 84.4%    |
| Paired, normal (Miller) | 3    | 29.4%    | 41.2%    | 50.4%    | 58.6%    | 67.7%    |
| Paired, normal (Miller) | 5    | 40.8%    | 56.6%    | 69.0%    | 77.1%    | 85.7%    |
| Paired t (extra)        | 3    | 26.2%    | 37.9%    | 47.4%    | 56.5%    | 66.4%    |
| Paired t (extra)        | 5    | 36.5%    | 53.4%    | 66.8%    | 75.5%    | 84.6%    |

### +15 points, fix rate 70% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 10.6%    | 29.0%    | 45.9%    | 57.0%    | 70.3%    |
| Majority                | 5    | 10.3%    | 31.5%    | 51.7%    | 64.3%    | 77.8%    |
| Every run as a pair     | 3    | 51.8%    | 71.2%    | 84.2%    | 90.7%    | 95.8%    |
| Every run as a pair     | 5    | 74.8%    | 90.9%    | 96.9%    | 98.8%    | 99.8%    |
| Sign test               | 3    | 36.3%    | 58.1%    | 73.6%    | 81.8%    | 90.3%    |
| Sign test               | 5    | 52.7%    | 76.6%    | 88.3%    | 93.8%    | 97.8%    |
| Wilcoxon signed-rank    | 3    | 43.3%    | 68.1%    | 82.6%    | 89.6%    | 95.2%    |
| Wilcoxon signed-rank    | 5    | 65.9%    | 87.2%    | 95.4%    | 98.2%    | 99.6%    |
| Clustered McNemar       | 3    | 52.4%    | 73.2%    | 84.7%    | 90.7%    | 95.7%    |
| Clustered McNemar       | 5    | 69.8%    | 88.3%    | 95.8%    | 98.3%    | 99.6%    |
| Paired, normal (Miller) | 3    | 57.9%    | 76.1%    | 86.5%    | 91.7%    | 96.1%    |
| Paired, normal (Miller) | 5    | 75.3%    | 90.2%    | 96.4%    | 98.5%    | 99.7%    |
| Paired t (extra)        | 3    | 53.6%    | 73.6%    | 84.8%    | 90.8%    | 95.7%    |
| Paired t (extra)        | 5    | 71.2%    | 88.5%    | 95.9%    | 98.3%    | 99.6%    |

### +20 points, fix rate 70% in A

| Analysis                | Runs | 20 tasks | 30 tasks | 40 tasks | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- | -------- | -------- | -------- |
| Majority                | 3    | 21.4%    | 53.0%    | 75.0%    | 85.4%    | 93.7%    |
| Majority                | 5    | 20.8%    | 55.2%    | 79.1%    | 89.3%    | 96.3%    |
| Every run as a pair     | 3    | 80.5%    | 94.2%    | 98.5%    | 99.7%    | 100.0%   |
| Every run as a pair     | 5    | 95.9%    | 99.5%    | 100.0%   | 100.0%   | 100.0%   |
| Sign test               | 3    | 65.4%    | 87.2%    | 95.9%    | 98.3%    | 99.6%    |
| Sign test               | 5    | 83.0%    | 96.7%    | 99.4%    | 99.9%    | 100.0%   |
| Wilcoxon signed-rank    | 3    | 72.8%    | 92.4%    | 98.1%    | 99.6%    | 99.9%    |
| Wilcoxon signed-rank    | 5    | 91.6%    | 99.1%    | 99.9%    | 100.0%   | 100.0%   |
| Clustered McNemar       | 3    | 80.0%    | 94.6%    | 98.5%    | 99.7%    | 100.0%   |
| Clustered McNemar       | 5    | 93.1%    | 99.3%    | 99.9%    | 100.0%   | 100.0%   |
| Paired, normal (Miller) | 3    | 83.8%    | 95.8%    | 98.8%    | 99.8%    | 100.0%   |
| Paired, normal (Miller) | 5    | 95.2%    | 99.5%    | 100.0%   | 100.0%   | 100.0%   |
| Paired t (extra)        | 3    | 80.8%    | 94.8%    | 98.5%    | 99.7%    | 100.0%   |
| Paired t (extra)        | 5    | 93.7%    | 99.3%    | 100.0%   | 100.0%   | 100.0%   |

## The planned split

The tasks split among the strata as planned so far (the preregistration fixes the final split), 19, 17, 7 and 5 of 48 tasks, or 24, 21, 9 and 6 of 60 tasks, with the fix rates and effects of the mixed effect of [`tables.md`](tables.md), the shares below and tau = 0.5. In this plan the controls would be checked separately and enter no analysis, unlike most stratified scenarios of [`tables.md`](tables.md), whose test pools them.

| Stratum                 | Share | Fix rate in A | Effect | In the test |
| ----------------------- | ----- | ------------- | ------ | ----------- |
| Detected by axe-core    | 40%   | 60%           | +15    | yes         |
| Keyboard and focus only | 35%   | 40%           | +25    | yes         |
| Needs Angular context   | 15%   | 30%           | +10    | yes         |
| Control                 | 10%   | 50%           | 0      | no          |

| Analysis                | Runs | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- |
| Majority                | 3    | 64.4%    | 77.0%    |
| Majority                | 5    | 74.9%    | 86.1%    |
| Every run as a pair     | 3    | 91.5%    | 96.2%    |
| Every run as a pair     | 5    | 98.8%    | 99.7%    |
| Sign test               | 3    | 80.9%    | 89.7%    |
| Sign test               | 5    | 92.8%    | 97.4%    |
| Wilcoxon signed-rank    | 3    | 89.9%    | 95.5%    |
| Wilcoxon signed-rank    | 5    | 97.8%    | 99.4%    |
| Clustered McNemar       | 3    | 90.6%    | 96.0%    |
| Clustered McNemar       | 5    | 98.1%    | 99.5%    |
| Paired, normal (Miller) | 3    | 91.7%    | 96.5%    |
| Paired, normal (Miller) | 5    | 98.3%    | 99.6%    |
| Paired t (extra)        | 3    | 90.8%    | 96.1%    |
| Paired t (extra)        | 5    | 98.2%    | 99.5%    |

## The planned split at 0.025

[ADR 0017](../../docs/adr/0017-study-1-analysis-and-preregistration.md) (decision 2) tests B and C against A with Holm's method, which keeps the chance of any false positive among the two comparisons at or under 5%: the smaller p-value is tested at 0.025 and, if it passes, the other at 0.05. So a comparison is sure to count only with p below 0.025, and its power at that level is a lower bound. The table repeats the planned split at 0.025, on the same simulated studies.

| Analysis                | Runs | 48 tasks | 60 tasks |
| ----------------------- | ---- | -------- | -------- |
| Majority                | 3    | 54.1%    | 66.8%    |
| Majority                | 5    | 65.8%    | 78.7%    |
| Every run as a pair     | 3    | 85.9%    | 93.6%    |
| Every run as a pair     | 5    | 97.7%    | 99.3%    |
| Sign test               | 3    | 72.8%    | 84.5%    |
| Sign test               | 5    | 88.7%    | 95.2%    |
| Wilcoxon signed-rank    | 3    | 83.2%    | 92.0%    |
| Wilcoxon signed-rank    | 5    | 95.9%    | 98.6%    |
| Clustered McNemar       | 3    | 83.8%    | 92.6%    |
| Clustered McNemar       | 5    | 96.1%    | 98.7%    |
| Paired, normal (Miller) | 3    | 86.3%    | 93.7%    |
| Paired, normal (Miller) | 5    | 96.9%    | 99.0%    |
| Paired t (extra)        | 3    | 84.7%    | 92.8%    |
| Paired t (extra)        | 5    | 96.3%    | 98.8%    |

## The grid of sigma and tau

The power of the Wilcoxon test, study 1's primary test, over the grid of sigma and tau of [`tables.md`](tables.md), on the planned split with 48 tasks and 5 runs, and with the same effect in every stratum in the test. [ADR 0017](../../docs/adr/0017-study-1-analysis-and-preregistration.md) (decision 5) declares the power at the tables' assumptions, sigma = 1.5 and tau = 0.5, and at the worst cell of the grid, the one with the lowest power. Each cell reads the same simulated studies at both levels.

| Effect | Level | sigma 0.5, tau 0 | sigma 0.5, tau 0.5 | sigma 0.5, tau 1 | sigma 1.5, tau 0 | sigma 1.5, tau 0.5 | sigma 1.5, tau 1 | sigma 2.5, tau 0 | sigma 2.5, tau 0.5 | sigma 2.5, tau 1 |
| ------ | ----- | ---------------- | ------------------ | ---------------- | ---------------- | ------------------ | ---------------- | ---------------- | ------------------ | ---------------- |
| +15    | 0.05  | 89.4%            | 83.2%              | 70.1%            | 95.4%            | 91.8%              | 80.8%            | 98.7%            | 96.7%              | 89.2%            |
| +15    | 0.025 | 83.0%            | 74.3%              | 58.9%            | 91.9%            | 86.5%              | 71.7%            | 96.7%            | 93.9%              | 82.4%            |
| +20    | 0.05  | 99.0%            | 97.3%              | 92.4%            | 99.9%            | 99.4%              | 96.5%            | 100.0%           | 99.9%              | 99.1%            |
| +20    | 0.025 | 97.8%            | 95.0%              | 86.9%            | 99.6%            | 98.6%              | 93.5%            | 99.9%            | 99.7%              | 98.0%            |

The worst cell of every row is sigma 0.5, tau 1.

## Coverage of the t interval

[ADR 0017](../../docs/adr/0017-study-1-analysis-and-preregistration.md) (decision 7) reports the size of each comparison as the mean of the tasks' differences in the share of fixed runs, with its 95% t interval: the mean plus and minus the quantile of Student's t times its standard error. Its coverage is the share of simulated studies, 4,000 per case, whose interval holds the true mean difference, which the model fixes exactly. A study whose differences are all the same gives no interval and counts as not covering. The half-width is half the length of the interval, in points. The controls are a single stratum of the study's 5 tasks, with a fix rate of 50% in A.

| Case                                    | Tasks in the test | Runs | sigma | tau | True difference | Coverage | Median half-width | No interval |
| --------------------------------------- | ----------------- | ---- | ----- | --- | --------------- | -------- | ----------------- | ----------- |
| Planned split, no effect                | 43                | 5    | 1.5   | 0.5 | 0               | 94.9%    | 8.7               | 0           |
| Planned split, mixed effect             | 43                | 5    | 1.5   | 0.5 | +18.1           | 95.5%    | 9.0               | 0           |
| Planned split, mixed effect, worst cell | 43                | 5    | 0.5   | 1   | +18.1           | 95.4%    | 11.6              | 0           |
| Five controls, no effect                | 5                 | 5    | 1.5   | 0.5 | 0               | 95.4%    | 32.4              | 18          |
| Five controls, +10                      | 5                 | 5    | 1.5   | 0.5 | +10             | 95.8%    | 32.4              | 15          |
| Five controls, no effect, tau = 1       | 5                 | 5    | 1.5   | 1   | 0               | 96.4%    | 39.3              | 6           |
