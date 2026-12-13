# 0015. The grader, infrastructure failures and the runner

- **Status:** Accepted
- **Decided:** 2026-12-13

## Context

A run is one attempt by the agent at one task under one condition ([ADR 0014](0014-run-isolation-and-agent-adapter.md)). This record fixes what every run goes through after the agent stops: the grader, which decides whether the defect was fixed; which failed runs are failures of the environment, and are repeated; and the runner, which takes the runs in order and records each one. [ADR 0002](0002-methodology.md) sets the frame: a task is fixed only if the defect's own test passes, the regression tests still pass and the app builds, judged by tests outside the agent's folder and never by a language model, and the agent's change is published so that anyone can grade it again (rule 3); the runs of all conditions are interleaved in an order fixed by a seed (rule 2); and the preregistration says which runs may be dropped or repeated (rule 1). The isolation, the adapter and the copy are ADR 0014's, and the lock that freezes the grader's code, [ADR 0016](0016-study-lock.md)'s.

The facts below were checked on 2026-12-08 unless an item gives another date. Each says whether it was observed, read or inferred.

- **What the grader can reuse** (read). `npm run defects -- verify` already runs the hidden suite once on a clean copy of the app as a baseline, which must pass in full: a failure there is a failure of the tools, never a verdict. It then compares, for a patched copy, the hidden tests that went from passing to failing with the defect's expected failures, the tests that the defect breaks ([ADR 0011](0011-seeding-defects-as-patches.md), decision 10). The other tests of the hidden suite are the regressions.
- **Time** (observed on 2026-11-28, on Windows). Grading a task, from its build to its hidden tests, took about 32 s; `verify` takes about 22 s for the clean app and 30 s per defect.
- **What the agent can touch** (read). It sees the app's unit tests and lint and can change them ([ADR 0011](0011-seeding-defects-as-patches.md), decision 6).
- **rea-lab's rules,** from an earlier benchmark by the same author (read): a session that ends without starting, or with an error before its first tool call, is an infrastructure failure and runs again up to twice, its attempts kept; a fault of isolation is fixed and the run repeated; reaching the time or cost limit, a refusal and a wrong or missing answer count as not solved; a task whose pair, its result under the two conditions compared, stays incomplete after the repetitions leaves the analysis. Of its 710 recorded runs, none was an infrastructure failure (observed).
- **What Claude Code reports** (read). Before it retries a call to its API, it emits an event with the attempt and a category of error, among them `rate_limit`, `overloaded`, `server_error` and `authentication_failed`. Its final event says why the session ended, with values such as `completed`, `api_error`, `budget_exhausted` and `blocking_limit`. Its first event lists each MCP server with its status, and the entries it skipped. In each run of rea-lab, an event gave the account's use of its five-hour and weekly limits, in whole points, a point being 1% of a limit (observed).
- **New causes here** (inferred): a run cut by the subscription's limit, likely across hundreds of runs; a copy or a served app that fails before the agent starts; a server that does not start; and a grader that fails.
- **Order and pace** (inferred). Runs at the same time share the processor with the builds and the browser, and change each other's times. With Sonnet 5.5, a study run one at a time stays within the five-hour window; the weekly limit is the one that binds.

## Options considered

1. **What counts as fixed:**
   - the minimum of ADR 0002: the defect's own tests, the rest of the hidden suite and the build; a fix that breaks a unit test or the lint still counts;
   - that minimum plus the app's unit tests and lint, run with the original tests and configuration put back: a fix counts only if it breaks nothing the agent could see, and changing a test to make it pass gains nothing;
   - the same, with the tests and configuration that the agent left: rewards changing a test until it passes.
2. **Which runs are infrastructure failures:**
   - rea-lab's definition: proven and simple, and silent on a run cut by the usage limit, a server that does not connect and a grader that fails;
   - four kinds, each with its own treatment: covers the new causes, with more rules to write and test;
   - any run with an error: would repeat the agent's own failures, which are results.
3. **How the runner works:**
   - one run at a time, graded right after it: clean times, and a broken grader shows at the first run;
   - one run at a time, all graded at the end: a little faster, and a broken grader shows late;
   - several runs at a time: faster, with times that mix and a five-hour window used faster.

## Decision

### 1. A run is fixed when it breaks nothing the agent could see

The grader works on a fresh copy, outside the agent's folder: the seeded copy plus the agent's final change, saved as a diff. In it, the protected files are put back to the seeded copy's version, by name and at any depth: the unit tests (`*.spec.ts`), and the files that the build, the lint or the tests read as configuration, `package.json`, `angular.json` and `.angular.json`, `tsconfig*.json`, `eslint.config.*`, `postcss.config.json`, `.postcssrc*`, `.npmrc` and `tailwind.config.*`. The lint runs with `--no-inline-config`, so that a comment in the code cannot turn a rule off. Then, with the repository's tools at the preregistration's tag (a link to its installed packages is allowed here, since the agent has stopped), a run is fixed when all of these hold:

- the app builds;
- its unit tests and its lint pass;
- each of the defect's expected failures passes;
- every other test of the hidden suite passes.

The run's row keeps each part of the verdict apart, and marks a change to a protected file and any change outside `src/`.

- **The baseline** is `verify`'s: the hidden suite on the clean app, once per grading session, with the same digests, hashes of their files, of the app and the suite; and the clean app's unit tests, which must pass under the isolation described below. A failure there stops grading as a failure of the tools (section 2, kind 4).
- **Grading again** needs only the saved diff and the tag, never a new run. The diffs are published with the results.
- **The pilot checks the grader:** every pilot run is graded twice. If a verdict changes, the preregistration adds a rule for tests that pass or fail by chance before the study starts.
- **Each step has a time limit,** 10 minutes unless the preregistration fixes another. A build, a lint or unit tests that run past it fail that part. A hidden suite that runs past it runs again on the clean app: past the limit there too, it is a failure of the grader (kind 4); otherwise both parts that it decides fail, the defect's expected failures and the regressions. In the baseline, any step past its limit is kind 4.
- **The unit tests run last, apart.** They run the agent's code in Node, under jsdom, outside the agent's sandbox and with the grader's rights, so they could write to the grading copy, its hidden suite included, to the clone or to the results. The build, the hidden suite, with the defect's own test, and the lint run first; the unit tests then run on a separate copy, thrown away after. On Linux they run under bubblewrap (`bwrap`), the Linux tool that runs a command in namespaces of its own: no network, nothing writable but that copy and a temporary folder of their own, and nothing of the home folder or the clone in sight but Node and the clone's installed packages, read-only. Before them, the isolation check runs inside bubblewrap, before each grading session and each run, apart from the probe of ADR 0014: it finds no network but the loopback, no other process, no variable beyond the step's and no hidden folder in sight. A missing `bwrap`, one that does not start, or an isolation check that fails is a failure of the grader (kind 4). On Windows, the fallback of ADR 0014, they run without that isolation, and the report states the limit.

**Why.** A fix that breaks a unit test or the lint breaks something the agent had in sight, so it is not a fix of the app. Putting the tests back means that changing them gains nothing, and removing or hiding the element already fails the hidden flows, which find each control by its role and name (inferred).

### 2. Four kinds of infrastructure failure

| Kind                                               | When                                                                                                                                                                                                                                                                                                                                                                                                                   | Treatment                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Before the agent                                | The copy's digest is not the expected one, the served app does not answer, the condition's server is not connected or Claude Code skipped its entry, or the session loads anything outside its condition, or a credential shows in the run's events, its diff or the tool results that Claude Code saved (an isolation fault)                                                                                          | Fixed and repeated, with no cap. It does not count as a run, even when Claude Code had started. A leaked credential also stops the runner |
| 2. A session that fails before its first tool call | No first event, no final event, or a final error with no tool call (for example `api_error`, `overloaded`, `authentication_failed`)                                                                                                                                                                                                                                                                                    | Repeated up to twice, as in rea-lab, with the attempts kept                                                                               |
| 3. Cut by the usage limit, at any point            | A session that ended with no result or with an error, together with Claude Code's signal that the limit is spent: a `rate_limit_event` with the status `rejected`, retries of category `rate_limit` that run out, or the one that the probe of [ADR 0014](0014-run-isolation-and-agent-adapter.md) finds; failing that, the reported use at 100%. A session that ended normally counts as a run, even with that signal | The runner waits until the limit renews and repeats the run on a fresh copy. It does not count toward the cap of two                      |
| 4. The grader fails                                | The clean app does not pass its hidden suite or its unit tests, or one of its steps runs past its limit; the browser or the isolation of the unit tests does not start, or the isolation check fails; or a hidden suite past its limit runs past it again on the clean app                                                                                                                                             | Graded again from the saved diff. The run is not repeated                                                                                 |

**Not infrastructure failures,** and counted as not fixed: reaching the time or cost limit, a refusal, a fix that does not build, a diff that the grader refuses for what it holds (such as a link, a submodule, a rename, a path outside the app's files or a line it does not know), a change that git cannot read (below), and an error of an MCP tool during the run. The last one is part of its condition, unless the probe or the logs show a cause in the environment, such as a missing browser; that is fixed and the run repeated.

- **A change that git cannot read:** when the agent made a git repository of its own inside the app, git refuses to add its change. The run counts as not fixed; its app, without `node_modules` and the other folders that a copy leaves out, is saved and published in place of the diff, and its row marks it for review by hand, with the hash of an empty diff. Any other refusal of git stops the runner.
- **The runner stops** when kinds 1 and 2 pass 5% of a day's runs, the day starting at midnight in the machine's time zone, or in `TZ` when it is set, counted from the runner's start or the day's, whichever is later, once the day has 20 attempts; also after 3 failures before the agent in a row on one run, and at once on a leaked credential, with the thresholds in the study's settings file. The author decides.
- **A task whose pair stays incomplete** after the repetitions leaves the analysis, and the report says so, as in rea-lab.
- **The preregistration repeats these rules,** as ADR 0002 asks of the exclusions.

**Why.** Each kind has a cause outside the agent and a treatment that does not repeat the agent's own failures.

### 3. One run at a time, graded right after it

- **The plan** comes from the seed, with the conditions interleaved (ADR 0002).
- **One run at a time,** graded before the next one starts. The copy of the next run is prepared while the current one works (ADR 0014).
- **At the usage limit** (kind 3), the runner pauses until it renews.
- **Resuming:** the results file holds one row per attempt or per grading, the last one counting, so a run graded again replaces its row and an interrupted study goes on where it stopped. After a crash during a run, the runner ends the agent's process tree, whose id it kept in the attempt's folder, and sets aside, without removing them, the events of an attempt that has no row.
- **The outputs lie outside the checkout, in a folder that the sandbox denies:** the copies, the diffs and the results. A diff of the same task under another condition is its answer. In the fallback to Windows of ADR 0014, with no sandbox, the agent can read the diffs of other runs and the next run's copy, prepared ahead, a limit that the report states.

**What each row holds,** at least:

- the task, its stratum, the condition, the repetition and the run's place in the order;
- the versions: Claude Code, the model asked for and the models that answered, the effort, the two servers, Node and the browser;
- wall time, turns, the list-price equivalent cost, and the tokens by model;
- the use of the weekly limit and of the five-hour window that the run reports;
- the calls to each server's tools and the permissions denied;
- the servers' status at start, the isolation marks, the kind of infrastructure failure and the attempt;
- the verdict by part, the protected files put back, and the hash of the diff.

**Why.** Times do not mix, a broken grader shows at the first run, and the five-hour window does not slow a study run one at a time. The report reads these rows, with the analysis that the preregistration fixes, and adds no decision of its own.

## Consequences

- **Grading adds time to each run,** about 30 s on Windows and not yet measured on Linux, where the study runs (ADR 0014). The pilot measures it.
- **A valid fix that the author did not foresee** can still fail a test, the cost that ADR 0002 already states. The published diffs let a reader check it.
- **Changing a unit test to pass never helps,** and the run's row shows who tried.
- **Runs cut by the usage limit** spend part of the subscription without a result. They are reported apart, and the study takes longer than its runs alone.
- **Kind 3 rests on a signal not yet seen:** until the probe finds it, the runner reads the reported use.
- **The stop at 5%** puts the author in the loop on a bad day, at the cost of pauses.
