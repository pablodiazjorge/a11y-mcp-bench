# Power of the exact McNemar test for study 1

These tables help size study 1. The power of a test is the chance that it detects an effect of a given size when the effect is real; its false-positive rate is the chance that it reports an effect that is not there. Study 1 plans three conditions ([ADR 0001](../../docs/adr/0001-scope-and-non-goals.md)): no MCP server (A), this project's server (B) and a third-party server (C). The tables model one comparison, a server condition against A, written B.

`npm run gen` writes this file from `bench/src/power-tables.ts`, and `npm run power --workspace bench` writes it alone; do not edit it by hand. The header of `bench/src/power.ts` describes the model and the methods, and `tables.json` holds every number. The model rests on assumptions until a pilot estimates them: the pilot of [ADR 0002](../../docs/adr/0002-methodology.md) gives the fix rate without a server, and sigma and tau need repeated runs of each task.

- Test: the exact McNemar test, two-sided. Each task gives a pair, its result in A and in B, and a pair is discordant when only one condition fixed the task. The test compares the discordant pairs fixed only in A with those fixed only in B, and rejects at p below 0.05. That level is its nominal level: the false-positive rate it promises not to pass.
- Model: sigma = 1.5 says how much tasks differ in difficulty, and tau = 0.5 how much a task suits one condition more than the average effect says, shared by its runs in that condition. Both are standard deviations on the logit scale, log(p / (1 - p)), where a rate of 50% is 0 and 1 unit multiplies the odds by about 2.7.
- Effect: the difference of the mean fix rates per run, B minus A, in percentage points.
- Rules: one run counts only the first run of each task; the majority of k counts a task as fixed when more than half of its k runs fixed it, and a tie as not fixed; every run of k makes each run its own pair.
- Exact: computed from the model, not simulated.
- Monte Carlo: estimated from 10,000 simulated studies per cell, where a cell is one combination of parameters, with its own seed derived from base seed 1; simulation version 1. The standard error of an estimate is its typical distance from the value that infinitely many simulated studies would give.
- `n/a`: a fix rate of 100% in B, which the model cannot hold.

## Power with one pair per task

Exact. The columns are the effect in percentage points, and each cell is the power at that number of tasks. The one-run rule does not depend on the number of runs.

### Fix rate 30% in A

| Tasks | Rule          | 0    | +10   | +15   | +20   | +30   |
| ----- | ------------- | ---- | ----- | ----- | ----- | ----- |
| 20    | one run       | 1.4% | 4.8%  | 9.8%  | 17.8% | 42.5% |
| 20    | majority of 3 | 0.8% | 5.7%  | 14.2% | 28.3% | 65.7% |
| 20    | majority of 5 | 0.5% | 5.9%  | 16.4% | 34.0% | 75.5% |
| 24    | one run       | 1.8% | 6.5%  | 13.3% | 23.8% | 53.4% |
| 24    | majority of 3 | 1.2% | 8.6%  | 20.5% | 38.8% | 78.2% |
| 24    | majority of 5 | 0.8% | 9.4%  | 24.6% | 46.9% | 87.0% |
| 30    | one run       | 2.1% | 8.7%  | 18.1% | 32.0% | 66.7% |
| 30    | majority of 3 | 1.7% | 12.7% | 29.4% | 52.1% | 89.3% |
| 30    | majority of 5 | 1.3% | 14.8% | 36.1% | 62.5% | 95.1% |
| 40    | one run       | 2.5% | 12.4% | 26.5% | 45.7% | 82.6% |
| 40    | majority of 3 | 2.2% | 19.0% | 42.7% | 69.3% | 97.0% |
| 40    | majority of 5 | 1.9% | 23.3% | 52.2% | 79.7% | 99.1% |
| 50    | one run       | 2.8% | 16.3% | 34.5% | 57.1% | 91.0% |
| 50    | majority of 3 | 2.4% | 25.6% | 54.9% | 81.5% | 99.3% |
| 50    | majority of 5 | 2.2% | 31.3% | 65.3% | 89.8% | 99.9% |

### Fix rate 50% in A

| Tasks | Rule          | 0    | +10   | +15   | +20   | +30   |
| ----- | ------------- | ---- | ----- | ----- | ----- | ----- |
| 20    | one run       | 1.7% | 4.9%  | 9.8%  | 17.8% | 44.7% |
| 20    | majority of 3 | 1.2% | 6.3%  | 14.6% | 28.3% | 65.5% |
| 20    | majority of 5 | 1.0% | 6.8%  | 17.1% | 34.0% | 73.7% |
| 24    | one run       | 2.0% | 6.4%  | 13.0% | 23.8% | 56.4% |
| 24    | majority of 3 | 1.6% | 9.0%  | 20.7% | 38.8% | 78.9% |
| 24    | majority of 5 | 1.4% | 10.3% | 25.1% | 46.9% | 86.4% |
| 30    | one run       | 2.3% | 8.4%  | 17.6% | 32.0% | 70.0% |
| 30    | majority of 3 | 2.1% | 12.7% | 29.2% | 52.1% | 90.2% |
| 30    | majority of 5 | 1.8% | 15.4% | 36.3% | 62.5% | 95.2% |
| 40    | one run       | 2.7% | 12.0% | 25.8% | 45.7% | 85.3% |
| 40    | majority of 3 | 2.4% | 18.7% | 42.2% | 69.3% | 97.5% |
| 40    | majority of 5 | 2.3% | 23.3% | 51.9% | 79.7% | 99.2% |
| 50    | one run       | 2.9% | 15.4% | 33.4% | 57.1% | 93.1% |
| 50    | majority of 3 | 2.7% | 25.1% | 54.3% | 81.5% | 99.4% |
| 50    | majority of 5 | 2.5% | 31.2% | 65.0% | 89.8% | 99.9% |

### Fix rate 70% in A

| Tasks | Rule          | 0    | +10   | +15   | +20   | +30 |
| ----- | ------------- | ---- | ----- | ----- | ----- | --- |
| 20    | one run       | 1.4% | 4.5%  | 9.8%  | 19.8% | n/a |
| 20    | majority of 3 | 0.8% | 4.3%  | 10.6% | 21.4% | n/a |
| 20    | majority of 5 | 0.5% | 3.9%  | 10.3% | 20.8% | n/a |
| 24    | one run       | 1.8% | 6.5%  | 14.6% | 29.3% | n/a |
| 24    | majority of 3 | 1.2% | 7.2%  | 17.7% | 34.5% | n/a |
| 24    | majority of 5 | 0.8% | 7.1%  | 18.2% | 34.8% | n/a |
| 30    | one run       | 2.1% | 9.3%  | 21.5% | 42.2% | n/a |
| 30    | majority of 3 | 1.7% | 11.9% | 29.0% | 53.0% | n/a |
| 30    | majority of 5 | 1.3% | 12.7% | 31.5% | 55.2% | n/a |
| 40    | one run       | 2.5% | 13.6% | 32.0% | 59.5% | n/a |
| 40    | majority of 3 | 2.2% | 19.5% | 45.9% | 75.0% | n/a |
| 40    | majority of 5 | 1.9% | 22.4% | 51.7% | 79.1% | n/a |
| 50    | one run       | 2.8% | 18.2% | 42.3% | 72.7% | n/a |
| 50    | majority of 3 | 2.4% | 26.7% | 59.4% | 87.3% | n/a |
| 50    | majority of 5 | 2.2% | 31.5% | 66.9% | 91.0% | n/a |

## Power with every run as its own pair

Monte Carlo, with a standard error of at most 0.5 points, laid out as above. This rule treats the runs of a task as independent, so its false-positive rate grows with tau and with the runs. Part of its power therefore comes from false positives above the nominal level, so it is not comparable with that of the other rules.

### Every run, fix rate 30% in A

| Tasks | Rule           | 0    | +10   | +15   | +20   | +30    |
| ----- | -------------- | ---- | ----- | ----- | ----- | ------ |
| 20    | every run of 3 | 3.4% | 19.9% | 40.8% | 65.2% | 94.7%  |
| 20    | every run of 5 | 4.8% | 34.9% | 65.2% | 87.2% | 99.6%  |
| 24    | every run of 3 | 3.5% | 24.5% | 48.7% | 74.2% | 97.6%  |
| 24    | every run of 5 | 5.1% | 41.6% | 73.3% | 92.9% | 99.9%  |
| 30    | every run of 3 | 4.2% | 31.2% | 59.9% | 84.6% | 99.4%  |
| 30    | every run of 5 | 5.4% | 50.3% | 83.2% | 96.9% | 100.0% |
| 40    | every run of 3 | 4.4% | 41.3% | 74.7% | 93.7% | 99.9%  |
| 40    | every run of 5 | 5.3% | 63.1% | 92.2% | 99.4% | 100.0% |
| 50    | every run of 3 | 4.1% | 50.3% | 84.7% | 97.6% | 100.0% |
| 50    | every run of 5 | 5.9% | 72.0% | 96.4% | 99.9% | 100.0% |

### Every run, fix rate 50% in A

| Tasks | Rule           | 0    | +10   | +15   | +20   | +30    |
| ----- | -------------- | ---- | ----- | ----- | ----- | ------ |
| 20    | every run of 3 | 3.7% | 19.5% | 39.6% | 65.0% | 96.1%  |
| 20    | every run of 5 | 5.1% | 32.8% | 62.8% | 87.0% | 99.8%  |
| 24    | every run of 3 | 3.9% | 23.1% | 48.1% | 74.2% | 98.3%  |
| 24    | every run of 5 | 5.2% | 40.0% | 72.1% | 92.7% | 99.9%  |
| 30    | every run of 3 | 3.9% | 29.2% | 57.3% | 84.8% | 99.6%  |
| 30    | every run of 5 | 5.3% | 47.7% | 82.0% | 97.3% | 100.0% |
| 40    | every run of 3 | 4.5% | 39.8% | 73.9% | 93.5% | 100.0% |
| 40    | every run of 5 | 5.8% | 59.4% | 91.1% | 99.3% | 100.0% |
| 50    | every run of 3 | 4.5% | 48.3% | 82.9% | 97.7% | 100.0% |
| 50    | every run of 5 | 5.9% | 70.3% | 96.0% | 99.9% | 100.0% |

### Every run, fix rate 70% in A

| Tasks | Rule           | 0    | +10   | +15   | +20    | +30 |
| ----- | -------------- | ---- | ----- | ----- | ------ | --- |
| 20    | every run of 3 | 3.8% | 23.2% | 51.8% | 80.5%  | n/a |
| 20    | every run of 5 | 4.5% | 38.4% | 74.8% | 95.9%  | n/a |
| 24    | every run of 3 | 3.4% | 28.6% | 59.2% | 88.3%  | n/a |
| 24    | every run of 5 | 5.0% | 46.0% | 83.4% | 98.2%  | n/a |
| 30    | every run of 3 | 3.9% | 34.9% | 71.2% | 94.2%  | n/a |
| 30    | every run of 5 | 5.0% | 57.3% | 90.9% | 99.5%  | n/a |
| 40    | every run of 3 | 4.4% | 45.9% | 84.2% | 98.5%  | n/a |
| 40    | every run of 5 | 5.8% | 70.2% | 96.9% | 100.0% | n/a |
| 50    | every run of 3 | 4.5% | 57.0% | 92.4% | 99.7%  | n/a |
| 50    | every run of 5 | 6.0% | 80.1% | 98.8% | 100.0% | n/a |

## False positives at effect 0

Exact for the one-pair rules, Monte Carlo for every run. The one-pair rules stay well under 5% because the counts of discordant pairs are whole numbers: the exact test can reject only at the p-values that those counts allow, and the largest of them under 0.05 often lies well under it.

| Fix rate in A | Rule           | 20 tasks | 24 tasks | 30 tasks | 40 tasks | 50 tasks |
| ------------- | -------------- | -------- | -------- | -------- | -------- | -------- |
| 30%           | one run        | 1.4%     | 1.8%     | 2.1%     | 2.5%     | 2.8%     |
| 30%           | majority of 3  | 0.8%     | 1.2%     | 1.7%     | 2.2%     | 2.4%     |
| 30%           | majority of 5  | 0.5%     | 0.8%     | 1.3%     | 1.9%     | 2.2%     |
| 30%           | every run of 3 | 3.4%     | 3.5%     | 4.2%     | 4.4%     | 4.1%     |
| 30%           | every run of 5 | 4.8%     | 5.1%     | 5.4%     | 5.3%     | 5.9%     |
| 50%           | one run        | 1.7%     | 2.0%     | 2.3%     | 2.7%     | 2.9%     |
| 50%           | majority of 3  | 1.2%     | 1.6%     | 2.1%     | 2.4%     | 2.7%     |
| 50%           | majority of 5  | 1.0%     | 1.4%     | 1.8%     | 2.3%     | 2.5%     |
| 50%           | every run of 3 | 3.7%     | 3.9%     | 3.9%     | 4.5%     | 4.5%     |
| 50%           | every run of 5 | 5.1%     | 5.2%     | 5.3%     | 5.8%     | 5.9%     |
| 70%           | one run        | 1.4%     | 1.8%     | 2.1%     | 2.5%     | 2.8%     |
| 70%           | majority of 3  | 0.8%     | 1.2%     | 1.7%     | 2.2%     | 2.4%     |
| 70%           | majority of 5  | 0.5%     | 0.8%     | 1.3%     | 1.9%     | 2.2%     |
| 70%           | every run of 3 | 3.8%     | 3.4%     | 3.9%     | 4.4%     | 4.5%     |
| 70%           | every run of 5 | 4.5%     | 5.0%     | 5.0%     | 5.8%     | 6.0%     |

### False positives and tau, 30 tasks, fix rate 50%

With tau = 0, the runs of a task are independent once its difficulty is known: with no effect, each discordant pair is then a fair coin, as the test assumes, and every run as its own pair stays under the nominal level. Above 0, its rate grows with tau and with the runs. The number after ± is the standard error, in percentage points.

| tau | Runs | One run | Majority | Every run   |
| --- | ---- | ------- | -------- | ----------- |
| 0   | 3    | 2.3%    | 1.9%     | 3.1% ± 0.2  |
| 0   | 5    | 2.3%    | 1.6%     | 3.7% ± 0.2  |
| 0.5 | 3    | 2.3%    | 2.1%     | 3.9% ± 0.2  |
| 0.5 | 5    | 2.3%    | 1.8%     | 5.3% ± 0.2  |
| 1   | 3    | 2.4%    | 2.2%     | 5.9% ± 0.2  |
| 1   | 5    | 2.4%    | 2.1%     | 10.1% ± 0.3 |

## Smallest number of tasks for 80% power

Exact, searched up to 500 tasks. 80% is the power that these tables search for; the preregistration fixes the study's own target. The exact test's power goes up and down with the number of tasks. Where it differs, a number in parentheses says from which one it stays at the target; a single number means it stays from there. "Falls under again" means that the power reaches the target and is under it again at 500 tasks, and "over 500" that it does not reach it.

| Fix rate in A | Rule          | +10 | +15 | +20 | +30 |
| ------------- | ------------- | --- | --- | --- | --- |
| 30%           | one run       | 282 | 132 | 80  | 38  |
| 30%           | majority of 3 | 169 | 82  | 49  | 25  |
| 30%           | majority of 5 | 139 | 66  | 41  | 22  |
| 50%           | one run       | 302 | 137 | 80  | 36  |
| 50%           | majority of 3 | 177 | 84  | 49  | 25  |
| 50%           | majority of 5 | 141 | 67  | 41  | 22  |
| 70%           | one run       | 241 | 107 | 58  | n/a |
| 70%           | majority of 3 | 157 | 72  | 44  | n/a |
| 70%           | majority of 5 | 131 | 63  | 41  | n/a |

### Smallest number of tasks and sigma, one run, fix rate 50%

A larger sigma makes the two conditions agree on more tasks, which leaves fewer discordant pairs, but their difference stays the effect, so they lean more toward B, and the test, which reads only those pairs, needs fewer tasks.

| sigma | +10 | +15 | +20 | +30 |
| ----- | --- | --- | --- | --- |
| 0.5   | 389 | 176 | 99  | 44  |
| 1.5   | 302 | 137 | 80  | 36  |
| 2.5   | 231 | 109 | 63  | 31  |

## Two comparisons against A, at 0.025

If the primary outcome holds both comparisons, B against A and C against A, Holm's method (which keeps the chance of any false positive among the two comparisons at or under 5%) tests the smaller p-value at 0.05 / 2 = 0.025, so a comparison is sure to count only with p below 0.025, whatever the other gives. These tables repeat the smallest number of tasks and the power at that level; the tables above stay at 0.05.

### Smallest number of tasks for 80% power, at 0.025

| Fix rate in A | Rule          | +10 | +15 | +20 | +30 |
| ------------- | ------------- | --- | --- | --- | --- |
| 30%           | one run       | 338 | 158 | 93  | 46  |
| 30%           | majority of 3 | 202 | 96  | 58  | 29  |
| 30%           | majority of 5 | 162 | 79  | 47  | 25  |
| 50%           | one run       | 361 | 163 | 93  | 42  |
| 50%           | majority of 3 | 210 | 97  | 58  | 29  |
| 50%           | majority of 5 | 167 | 79  | 47  | 26  |
| 70%           | one run       | 288 | 124 | 68  | n/a |
| 70%           | majority of 3 | 184 | 85  | 50  | n/a |
| 70%           | majority of 5 | 152 | 72  | 47  | n/a |

### Power at 0.025, fix rate 50% in A

Exact, laid out as the power tables above.

| Tasks | Rule          | +10   | +15   | +20   | +30   |
| ----- | ------------- | ----- | ----- | ----- | ----- |
| 20    | one run       | 2.5%  | 5.4%  | 10.8% | 32.2% |
| 20    | majority of 5 | 3.1%  | 9.1%  | 21.1% | 58.7% |
| 24    | one run       | 3.6%  | 8.1%  | 16.1% | 44.9% |
| 24    | majority of 5 | 5.4%  | 15.6% | 33.6% | 76.6% |
| 30    | one run       | 5.2%  | 11.9% | 23.6% | 60.4% |
| 30    | majority of 5 | 9.5%  | 25.9% | 50.8% | 91.0% |
| 40    | one run       | 7.4%  | 17.7% | 34.7% | 77.6% |
| 40    | majority of 5 | 16.2% | 41.7% | 71.5% | 98.4% |
| 50    | one run       | 9.3%  | 23.1% | 44.8% | 87.8% |
| 50    | majority of 5 | 22.5% | 54.5% | 83.9% | 99.7% |

## Stratified scenarios

A stratum is a group of tasks of one kind, with its own share of the tasks, fix rate in A and effect. The test pools the strata marked as in the test. Tasks go to the strata by the Sainte-Laguë method, a rounding rule that keeps each stratum close to its share and never takes a task away from one when a task is added. The Allocation column gives the number of tasks in each stratum, in the order of the strata table, and the number of tasks counts every stratum. The columns of power follow the rules, Monte Carlo for every run and exact for the others.

### Mixed effect

The effect differs by kind of task: largest on keyboard and focus defects, smallest where the fix needs Angular context, none on the controls. Pooled over the strata in the test: fix rate in A 48%, effect +15 points.

| Stratum                 | Share | Fix rate in A | Effect | In the test |
| ----------------------- | ----- | ------------- | ------ | ----------- |
| Detected by axe-core    | 40%   | 60%           | +15    | yes         |
| Keyboard and focus only | 30%   | 40%           | +25    | yes         |
| Needs Angular context   | 15%   | 30%           | +10    | yes         |
| Control                 | 15%   | 50%           | 0      | yes         |

| Tasks | Allocation   | One run | Majority of 3 | Majority of 5 | Every run of 3 | Every run of 5 |
| ----- | ------------ | ------- | ------------- | ------------- | -------------- | -------------- |
| 20    | 8, 6, 3, 3   | 9.6%    | 13.7%         | 15.7%         | 40.5%          | 63.8%          |
| 24    | 9, 7, 4, 4   | 12.2%   | 18.5%         | 21.8%         | 46.5%          | 70.8%          |
| 30    | 12, 9, 5, 4  | 18.1%   | 29.0%         | 35.3%         | 60.1%          | 83.5%          |
| 40    | 16, 12, 6, 6 | 26.0%   | 41.3%         | 50.0%         | 74.1%          | 91.8%          |
| 50    | 20, 15, 8, 7 | 34.4%   | 54.2%         | 64.0%         | 83.5%          | 96.9%          |

Smallest number of tasks for 80% power: 134 with one run, 86 with majority of 3, 68 with majority of 5.

### Mixed effect, controls apart

The strata of the mixed effect, with the controls left out of the pooled test and checked apart. The number of tasks still counts them. Pooled over the strata in the test: fix rate in A 47.6%, effect +17.6 points.

| Stratum                 | Share | Fix rate in A | Effect | In the test |
| ----------------------- | ----- | ------------- | ------ | ----------- |
| Detected by axe-core    | 40%   | 60%           | +15    | yes         |
| Keyboard and focus only | 30%   | 40%           | +25    | yes         |
| Needs Angular context   | 15%   | 30%           | +10    | yes         |
| Control                 | 15%   | 50%           | 0      | no          |

| Tasks | Allocation   | One run | Majority of 3 | Majority of 5 | Every run of 3 | Every run of 5 |
| ----- | ------------ | ------- | ------------- | ------------- | -------------- | -------------- |
| 20    | 8, 6, 3, 3   | 9.8%    | 13.9%         | 15.9%         | 46.9%          | 70.8%          |
| 24    | 9, 7, 4, 4   | 13.4%   | 20.2%         | 23.8%         | 54.4%          | 78.7%          |
| 30    | 12, 9, 5, 4  | 20.4%   | 32.9%         | 39.8%         | 67.0%          | 88.6%          |
| 40    | 16, 12, 6, 6 | 29.7%   | 48.1%         | 58.0%         | 80.7%          | 95.6%          |
| 50    | 20, 15, 8, 7 | 39.6%   | 61.2%         | 71.8%         | 89.4%          | 98.4%          |

Smallest number of tasks for 80% power: 115 with one run, 72 with majority of 3, 59 with majority of 5.

### Half the mixed effect

The strata of the mixed effect, with every effect halved. Pooled over the strata in the test: fix rate in A 48%, effect +7.5 points.

| Stratum                 | Share | Fix rate in A | Effect | In the test |
| ----------------------- | ----- | ------------- | ------ | ----------- |
| Detected by axe-core    | 40%   | 60%           | +7.5   | yes         |
| Keyboard and focus only | 30%   | 40%           | +12.5  | yes         |
| Needs Angular context   | 15%   | 30%           | +5     | yes         |
| Control                 | 15%   | 50%           | 0      | yes         |

| Tasks | Allocation   | One run | Majority of 3 | Majority of 5 | Every run of 3 | Every run of 5 |
| ----- | ------------ | ------- | ------------- | ------------- | -------------- | -------------- |
| 20    | 8, 6, 3, 3   | 3.4%    | 3.6%          | 3.6%          | 12.9%          | 21.2%          |
| 24    | 9, 7, 4, 4   | 4.2%    | 5.0%          | 5.2%          | 13.4%          | 24.7%          |
| 30    | 12, 9, 5, 4  | 5.7%    | 7.6%          | 8.6%          | 18.4%          | 32.4%          |
| 40    | 16, 12, 6, 6 | 7.7%    | 10.9%         | 12.9%         | 24.5%          | 39.8%          |
| 50    | 20, 15, 8, 7 | 9.9%    | 14.7%         | 17.6%         | 31.6%          | 49.0%          |

Smallest number of tasks for 80% power: over 500 with one run, 302 with majority of 3, 239 with majority of 5.

### Keyboard only

The server helps only with keyboard and focus defects, which axe-core cannot see. Pooled over the strata in the test: fix rate in A 48%, effect +9 points.

| Stratum                 | Share | Fix rate in A | Effect | In the test |
| ----------------------- | ----- | ------------- | ------ | ----------- |
| Detected by axe-core    | 40%   | 60%           | 0      | yes         |
| Keyboard and focus only | 30%   | 40%           | +30    | yes         |
| Needs Angular context   | 15%   | 30%           | 0      | yes         |
| Control                 | 15%   | 50%           | 0      | yes         |

| Tasks | Allocation   | One run | Majority of 3 | Majority of 5 | Every run of 3 | Every run of 5 |
| ----- | ------------ | ------- | ------------- | ------------- | -------------- | -------------- |
| 20    | 8, 6, 3, 3   | 3.9%    | 4.5%          | 4.6%          | 15.2%          | 28.2%          |
| 24    | 9, 7, 4, 4   | 4.9%    | 6.1%          | 6.7%          | 17.8%          | 31.6%          |
| 30    | 12, 9, 5, 4  | 6.6%    | 9.2%          | 10.6%         | 23.6%          | 40.2%          |
| 40    | 16, 12, 6, 6 | 9.5%    | 13.6%         | 16.1%         | 31.5%          | 51.5%          |
| 50    | 20, 15, 8, 7 | 12.1%   | 18.5%         | 22.2%         | 39.6%          | 60.1%          |

Smallest number of tasks for 80% power: 368 (stays from 373) with one run, 222 (stays from 226) with majority of 3, 182 with majority of 5.
