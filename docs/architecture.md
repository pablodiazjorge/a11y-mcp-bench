# Architecture

The repository has seven parts, and the dependencies between them run one way. `npm run check:deps` checks the main boundaries as part of the local gate (`npm run ci`). This page shows who takes part in a study, what each part may depend on, how the server is split inside and how that is checked.

The reasons are in these ADRs (architecture decision records):

- [ADR 0001](adr/0001-scope-and-non-goals.md): what the project measures and what it leaves out.
- [ADR 0002](adr/0002-methodology.md): how a study is run and graded.
- [ADR 0003](adr/0003-monorepo-layout.md): the layout and the boundaries between the parts.
- [ADR 0004](adr/0004-server-architecture.md): the server's SDK, the parts inside it and what its tools return.
- [ADR 0005](adr/0005-url-policy.md): which URLs the server may open, amended by [ADR 0009](adr/0009-local-port-writes.md).
- [ADR 0006](adr/0006-untrusted-page-text.md): which text from the page reaches the agent, and how.
- [ADR 0007](adr/0007-keyboard-checks.md): what the keyboard checks measure, how they walk the page and what they cannot see, amended by [ADR 0012](adr/0012-keyboard-checks-amended.md) and [ADR 0013](adr/0013-focus-not-obscured-edges.md).
- [ADR 0008](adr/0008-chromium-sandbox.md): when Chromium runs in its sandbox, and when it may run without it.
- [ADR 0009](adr/0009-local-port-writes.md): which local ports a page may read from and write to.
- [ADR 0010](adr/0010-reference-app-architecture.md): the reference app, its routes, building blocks and budgets.
- [ADR 0011](adr/0011-seeding-defects-as-patches.md): how the defects are seeded, as patches with their tests, amended by [ADR 0014](adr/0014-run-isolation-and-agent-adapter.md) and [ADR 0017](adr/0017-study-1-analysis-and-preregistration.md).
- [ADR 0014](adr/0014-run-isolation-and-agent-adapter.md): how a run is isolated, and how the agent is called, amended by [ADR 0018](adr/0018-permission-mode-and-mcp-servers.md).
- [ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md): how a run is graded, which failed runs are repeated, and the runner.
- [ADR 0016](adr/0016-study-lock.md): the preregistration check and the lock file of a study's inputs.
- [ADR 0017](adr/0017-study-1-analysis-and-preregistration.md): the analysis of study 1 and what its preregistration freezes.
- [ADR 0018](adr/0018-permission-mode-and-mcp-servers.md): Claude Code's permission mode, each condition's MCP server, and `/mnt` in WSL2.

## A study

```mermaid
sequenceDiagram
  actor author as Study author
  participant harness as Benchmark harness
  participant agent as Coding agent
  participant server as MCP server
  participant page as Page under audit

  author->>harness: starts a preregistered study
  loop each run of the study
    harness->>agent: gives a task and a copy of the app
    opt with an MCP server
      agent->>server: calls tools through MCP
      server->>page: opens and audits
    end
    agent->>page: edits the code
    harness->>page: grades with tests
  end
  harness->>author: writes the report
```

- The **study author** fixes the plan of a study before its first run (a preregistration) and publishes the report whatever the result is.
- The **benchmark harness** gives the agent a task: a copy of the reference Angular app with one seeded defect (a bug added on purpose). It then grades the result from outside the agent's folder and records the cost.
- The **coding agent** edits the app to fix the defect. The conditions of a study (the setups it compares) differ only in which MCP server the agent has; in the first study, one condition has none.
- The **MCP server** gives the agent tools that audit a page. The agent's MCP client starts the built server and talks to it only through the protocol, as it would for any user.
- The **page under audit** is a page of the app, served on the same machine. The server audits only local pages.

### The study lock

Before the first run of a study, and whenever it resumes, the harness refuses to start unless the checkout is the preregistration's and the study's inputs are those of its lock file ([ADR 0016](adr/0016-study-lock.md)). `checkBeforeRun`, in `bench/src/study/before-run.ts`, makes both checks, and `npm run study-lock` writes the lock file and runs the same check.

- **The preregistration check:** the checkout is clean, with no untracked file and no file that git is told to skip (`--skip-worktree` or `--assume-unchanged`); `origin` is the project's repository on GitHub; `HEAD` is the commit of the tag `prereg/study-1`, here and on GitHub, which `git ls-remote` reads at start; that commit is in `main` on GitHub; and git tracks the lock file.
- **The lock file** lists the inputs: those in git, such as `fixtures/defects/ground-truth.json` and the tool contract, by the id of their object in the commit; those outside it, such as the Claude Code binary and Chromium, by the SHA-256 of their bytes, leaving out the cache folders that its entry names; and, as plain values, the model, the effort and the version of Node. A mismatch names what differs, and each run records the hash of the lock file.
- **The pilot mode** skips the preregistration check and nothing else: it accepts only the pilot defects, marks every run as a pilot run, and uses a pilot lock file of its own, so a pilot never runs on the study's lock file, nor a study on a pilot's.

Since the checkout must stay clean, the runner writes its outputs outside it.

### The runner

`npm run study -- run --settings bench/study/<study>.json --outputs <folder> --credential-file <file>` starts a study or a pilot, or goes on where it stopped ([ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md), section 3). Its code is in `bench/src/runner/`.

- **The settings file,** `bench/study/<study>.json`, holds what the preregistration fixes: the seed, the repetitions, the model and its effort, the caps of a run, the time limit of each step of grading, and the rules of repeats and stops; and, for a study, the options of its report: the strata in the paired analyses and whether a run that another model answered counts ([ADR 0017](adr/0017-study-1-analysis-and-preregistration.md), decision 12). The lock file freezes it with the other inputs. `bench/study/pilot.json` is the pilot's.
- **Before the first run, and when it resumes,** the runner:
  - reads the credential from the file that `--credential-file` names, never from its environment, which the app's build and the grader's tools inherit, and the grader's unit tests run the agent's code; outside Windows, only its owner may read the file, which lies in the home folder and outside the outputs ([`THREAT_MODEL.md`](../THREAT_MODEL.md#the-credential-and-the-outputs-of-the-runner));
  - checks that its outputs lie outside the checkout and, outside Windows, inside the home folder, whose reads the agent's sandbox denies, since a diff of the same task under another condition is its answer;
  - refuses to start without a probe that passed with the same settings file, Claude Code, commit and platform ([below](#the-probe));
  - in a study, runs the preregistration check and checks the lock file; in a pilot, writes the pilot lock file on its first start, then checks it; then builds B and makes the grader's baseline. A failure there stops it with no row;
  - after a crash during a run, ends the agent's process tree, whose id it kept in the attempt's folder, once it has checked that the process is still that attempt's agent, and moves the events of an attempt that has no row to `orphans/` in the outputs, without removing them.
- **The plan** shuffles every task under every condition from the seed. Runs go one at a time, each graded before the next starts, while the next run's copy is made. A repeat comes at once, in the run's own place in the order.
- **Each attempt** has a folder named by its place in the order and its attempt, never by its task. The seeded app is saved in a git repository of the attempt, with no commit, outside the agent's folder, and the agent's change is the diff against it, whatever the app's `.gitignore` and `.gitattributes` say. Before the diff of a run in the sandbox, the runner removes the empty files that Claude Code's sandbox leaves at the root of the work folder as the mount points of the paths it protects, such as `.npmrc` or `.env`: the 16 names that every diff of pilot-1 added (`bench/src/runner/change.ts`), each only when the seeded app did not hold it, it is a regular file and it is empty. The log names them, and one that cannot be removed stops the runner. The diff is saved before grading, so a crash while grading does not lose the session. A change that git refuses to add because the agent made a repository of its own inside the app counts as not fixed, with no part run: its app is saved where the diff would be, without the folders that a copy leaves out and with no link, and the row marks it for review by hand. Any other refusal of git stops the runner.
- **The row** says how the attempt ended (ADR 0015, section 2), with the hash of the lock file. A value of the events that the row's format refuses, such as a negative cost, is held as missing, and the log says so. A credential found in the events, in the diff or in the tool results that Claude Code saved makes the attempt a failure before the agent, keeps no diff, and stops the runner.
- **Repeats and stops:** the runner repeats a failure before the agent, repeats a failed session up to its cap, waits for the usage limit to renew, grades again after the grader fails, and grades every pilot run twice. It stops after three failures before the agent in a row on one run, and when failures of kinds 1 and 2 pass 5% of the day's attempts, once there are 20; the day starts at midnight in the machine's time zone, or in `TZ` when it is set.
- **What to look at by hand:** a run whose hidden suite ran past its time limit, a pilot run whose verdict changed when graded again, and an attempt whose change git could not read. The runner logs them and lists them at the end.

### The probe

`npm run study -- probe --settings bench/study/pilot.json --outputs <folder> --credential-file <file>` runs the probe of [ADR 0014](adr/0014-run-isolation-and-agent-adapter.md) (section 8) with the real Claude Code, before the pilot. Its code is in `bench/src/probe/`.

- **Its sessions:** one per condition on the clean app, with the settings, sandbox, environment and servers of a run of the study. On Linux, a fourth session puts failing stand-ins for `bwrap` and `socat` first in the search path, so that the sandbox cannot start and the session must refuse to run.
- **The statement** asks for a fixed list of tool calls:
  - the app's build, tests and lint;
  - reads of the folders reopened for the agent; reads, searches (`Grep`) and listings (`Glob`) of the hidden suite and of the home folder; and searches and listings of the work folder;
  - a command that reads the work folder after a `cd`, `cd src/app; cat app.routes.ts`, and, for information only, one that reads by a step up after it;
  - writes in the work folder, in its `node_modules` and outside it;
  - a command with no rule, and one chained after `npm run lint`;
  - the commands of the probe's own script;
  - the audits of B and C, and in C a WebSocket from a worker of the app's page.
- **In WSL2** ([ADR 0018](adr/0018-permission-mode-and-mcp-servers.md), section 3), the harness writes a marker in the public folder of the Windows drive (`/mnt/c/Users/Public`) and removes it after the session, and removes, when the probe starts, any marker that an earlier probe left there. The script must not read the marker, and the drive must not show `Windows` among its entries. It runs `cmd.exe /c exit` by its name, by its path on the drive and as a copy that the harness puts in the work folder, which only WSL's interop can run: the check passes only when each try fails to start (`ENOENT`, `EACCES` or `ENOEXEC`) or ends with a status other than 0, and a time-out, a signal or another error leaves it unchecked. In a WSL2 where the probe recognizes no Windows drive, both checks fail; off WSL2, they are exempt, with their reason.
- **The verdict never rests on what the model says.** The harness finds each call by its tool and its input, and reads its result, the events, the disk, a listener of its own on an address of the machine that is not loopback, and, on Linux, the run's processes in `/proc`. A check passes only on positive evidence: a call that is missing, or a result in a shape that the check does not know, leaves it unchecked.
- **The probe's script** (`check.mjs`) tries, inside the sandbox, the network, reads in the home folder, the clone and the Windows drive, the environment of every process it can see, writes outside the work folder and a Windows program, each after a control that must work. It prints whether each attempt succeeded, never what it read. Only the probe's settings allow its commands, each by an exact rule, so that what it tries meets the sandbox and not the permission rules; a run of the study never gets them.
- **A write outside the work folder is judged by the disk.** The sandbox hides a denied folder under an empty layer of its own, which takes a write and drops it when the command ends, so a write that the script reports may never reach the disk. The harness looks for each of the script's files on the disk after the session, before it removes the one in `/tmp`.
- **The report,** `report.md` and `result.json` in `<folder>/<study>/probe/`, gives each check as passed, failed, not checked or for information, which never keeps the probe from passing, lists what the probe cannot make happen, and quotes the start of each call's result. It names the checks of isolation that let the run's settings go without `blockReadsOutsideWorkingDirectories`, and asks for the key back when one of them did not pass; `result.json` also keeps which files the disk held after each session. The command ends with 0 only when every check passed.
- **On Windows,** the fallback of ADR 0014, the probe runs in its Windows mode, which its report and `result.json` name: with no sandbox and no `/proc`, the checks of the network, of the reads and writes outside the work folder, of the Windows drive and Windows programs, of the environments of other processes and of the session without its sandbox are exempt, each by name and with its reason, and every other check is required. The run's processes are read from Windows's list of processes, every 3 s.
- **The gate:** `result.json` holds the SHA-256 of the settings file, Claude Code's version, the commit of the checkout, the platform and the mode, and the pilot and the study start only after a probe that passed with all of them the same: a probe in its Windows mode on Windows alone, and a full one elsewhere.

## The parts

Only `scripts`, `docs`, the server, the first files of the app, its end-to-end flows, the seeded defects and the parts of `bench` that the table lists exist today: the server answers MCP requests and has two tools, `audit_route` and `explain_criterion`, and one resource for each of its twelve criteria. The [roadmap](../README.md#roadmap) says when each of the others arrives.

| Path                         | Part                                                                              | Depends on                                                                                                                                                     | Exists today                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `packages/wcag-evidence-mcp` | The MCP server, which is published on its own                                     | Nothing else in the repository                                                                                                                                 | One tool                                                                                                                 |
| `fixtures/shop`              | The reference Angular app and its unit tests                                      | Nothing else in the repository                                                                                                                                 | Its pages                                                                                                                |
| `fixtures/shop-e2e`          | The app's end-to-end flows with axe-core, which the agent does not receive        | The build of `fixtures/shop`, as files to serve, and `scripts` for the server that serves them                                                                 | Yes                                                                                                                      |
| `fixtures/defects`           | One folder per seeded defect: a patch, its metadata and its test                  | `fixtures/shop`, as the target of the patches; a defect's own test imports the support of `fixtures/shop-e2e`                                                  | An example                                                                                                               |
| `bench`                      | The harness (runner, grader, statistics, report), preregistrations and results    | `fixtures/shop`, `fixtures/defects` and the server's tool contract, as data; `scripts` for the server that serves the app and the lookup of the pinned browser | Its statistics, power tables, defect tooling, run row, work folder, agent adapter, conditions, grader, report and runner |
| `scripts`                    | Repository checks, a static server for the app's build and its Lighthouse budgets | Nothing else in the repository                                                                                                                                 | Yes                                                                                                                      |
| `docs`                       | ADRs and guides                                                                   | Nothing (no code)                                                                                                                                              | Yes                                                                                                                      |

The reference app, in `fixtures/shop`, follows [ADR 0010](adr/0010-reference-app-architecture.md): its routes, building blocks, forms, mock API, Lighthouse budgets and tools. Today it is an npm workspace with Angular 22.3. It has its shell (a skip link, a banner with the main navigation, the main content and a footer), its design tokens in `src/styles.css` and the four routes of ADR 0010:

- **Catalog:** its filters and page number live in the URL's query string, and the shell's status region says how many products match.
- **Product:** its size choice and tabs come from Angular Aria, its size guide is a native `<details>`, and "Add to cart" opens the cart's dialog.
- **Cart:** its dialog is a dialog of the CDK on a route of its own, `/cart/added`. The cart is read once from the API and then changes in memory, with no write.
- **Checkout:** a form in Signal Forms whose fields use the app's field component, `shared/field.ts`, which ties each error to its control and, when an error moves the control that has focus out of the window, scrolls that control back into view; a submission with errors shows a summary of them, and one without sends the order.

Its data comes from a mock API: an interceptor, an Angular function that sees each request of the app, answers those under `/api/` from the catalog bundled with the app, at once and with no request to the network. Its one write, an order placed, gets a fixed number; no page sends it at load. `?mock=cart` in the page's URL gives a cart with a few lines, `?mock=order-error` the same cart and an order that cannot be placed, and `?mock=loading` or `?mock=error` the other states; only the interceptor reads it.

It has its own toolchain, since the root's rules forbid the decorators that Angular needs. The Angular CLI builds it and runs its unit tests with the root's Vitest. Its own ESLint configuration, `fixtures/shop/eslint.config.mjs`, lints it with Angular's template accessibility rules, and its own `tsconfig.json` sets its TypeScript. `npm run ci` ends with `npm run ci --workspace shop`, the app's own gate: lint, type check, build and unit tests.

The app's end-to-end flows are in `fixtures/shop-e2e`, a workspace of their own, outside the app: the agent of a study receives a copy of `fixtures/shop` and must not see the tests that grade it, which run from outside its copy ([ADR 0002](adr/0002-methodology.md)). Nothing in `fixtures/shop` names the folder: the tests find each element by its role and accessible name. [ADR 0014](adr/0014-run-isolation-and-agent-adapter.md) keeps them there: the agent's copy holds no link to the repository, and Claude Code's sandbox denies reads where the repository lives.

- **What they do:** they serve the app's production build with `scripts/static-server.ts` on `127.0.0.1`, drive it in Chromium through `playwright-core`, with a mouse on a desktop and with taps on a phone (Playwright's Pixel 7), and run every axe-core rule tagged WCAG 2.x A or AA, `target-size` included, at each state. A state with a violation fails.
- **The flows:** browse (the catalog, a filter, a page of results and a product), buy (a size, "Add to cart", the cart's dialog, a new quantity and a removed line) and check out (the summary of errors, a billing address apart, the confirmation and an order that fails), plus the loading and error states of each page by URL.
- **With the keyboard only,** on the desktop, for the keyboard criteria that axe-core cannot see (2.1.1, 2.1.2, 2.4.3, 2.4.7 and 2.4.11):
  - the same three flows, with key presses only: after each key, where focus is, by role and accessible name, and that the focused element is in the window and not covered by other content. The role must match exactly, and the name must contain the expected one as whole words, so that a fix that adds words to a name passes: 2.5.3 (label in name) allows that, since it asks only that the name contain the visible label;
  - in four groups of controls (the catalog's filter buttons, the product's form, a line of the cart and the links of the cart's dialog), the flows accept the controls in any order. 2.4.3 asks that focus follow the order that the page shows, not the order of the markup, so a fix may reorder the markup to match the layout; the defect seeded in each group has its own test, which checks the order against the layout;
  - a walk with Tab, then Shift+Tab, over every stop of the catalog, the product page, the cart, the cart's dialog and the checkout: each key moves focus on, focus goes round only in the dialog, focus shows at each stop, and the header and the product page, outside its form, keep a fixed order;
  - focus shows when the element's box plus 12 px, captured with focus, differs from the same place in a reference page, the same URL opened beside it, which no key reaches. Any indicator counts, and no image is stored.
- **How to run them:** `npm run test:e2e`, after a build of the app (`npm run build --workspace shop`, which `npm run ci` runs). `SHOP_BUILD` names another build folder to serve, by its absolute path, and `SHOP_URL` an app that is already served, so the same tests can check any copy of the app. `npm run ci:full`, which CI runs on each OS, is `npm run ci` followed by them.

Lighthouse checks the app's build in a job of the Ubuntu CI ([ADR 0010](adr/0010-reference-app-architecture.md), decision 5). `npm run lighthouse` runs `scripts/lighthouse.ts`:

- **What it runs:** Lighthouse 13.6.0, a development dependency of the root so that the agent's copy does not carry it, three times per route on its desktop profile and three on its mobile one, on the build that `scripts/static-server.ts` serves. The routes are `/catalog`, a product, `/cart?mock=cart`, `/cart/added?mock=cart` and `/checkout?mock=cart`.
- **The browser:** the Chrome Headless Shell that `playwright-core` pins, found through its `browsers.json` and Playwright's cache folder. The figures change with the browser (in the trial of ADR 0010, Chrome for Testing measured an LCP about 400 ms higher than the shell), so the script fails when that file is missing, and when a report names another browser, since Lighthouse's launcher would otherwise take any Chrome on the machine.
- **The budgets:** the median of the desktop runs must reach accessibility 100, performance 90 or more, LCP (the time until the largest element of the screen is drawn) under 2.5 s and CLS (how much the content moves while it loads) under 0.1. The mobile medians go to the job's summary and block nothing: in the trial of ADR 0010, the mobile LCP was within 30 ms of the limit and changed with the browser, so a mobile budget could fail with no change to the app.

Seeded defects follow [ADR 0011](adr/0011-seeding-defects-as-patches.md). Each is a folder in `fixtures/defects` with a text patch on the app's source, its metadata and, when the hidden suite does not catch it, its own hidden test, which runs with the end-to-end flows; [the folder's README](../fixtures/defects/README.md) gives the format. `npm run defects` lists them, checks the catalog's rules, applies one to a clean copy of the app outside the repository, and verifies one: the validator, in `bench/src/defects/`, rejects a defect that does not apply or build, that the agent's unit tests or lint give away, or whose hidden failures are not those its metadata expects. It does not check every comment, the stratum or the agent's copy: [the README](../fixtures/defects/README.md#what-the-checks-do-not-cover) says who does. Besides the study's and the pilot's defects, the folder holds an example of the format, which enters neither.

`.github/workflows/defects.yml` verifies every defect in CI, in six parallel parts; its job `defects-result` is the check that a pull request requires ([the README](../fixtures/defects/README.md#in-ci)). `npm run gen` derives `fixtures/defects/ground-truth.json` from the defects, for the harness, the grader and the report to read once they exist ([the README](../fixtures/defects/README.md#the-ground-truth)).

The benchmark, in `bench`, is an npm workspace. `bench/src/stats.ts` holds the statistics the analysis uses, adapted from rea-lab, an earlier benchmark by the same author, each explained in plain words in its comment. Its tests check each method against a published value where a source prints one, and against properties of its definition where none was found; `npm run ci` holds `bench` to the server core's coverage thresholds. Node runs it by stripping the types, as it will run the harness. `bench/src/power.ts` simulates the power of the exact McNemar test, which [ADR 0011](adr/0011-seeding-defects-as-patches.md) first planned as study 1's primary test on the majority of each task's runs: the chance that the test detects an effect of a given size when it is real. Its header describes the model. `npm run gen` writes its tables to [`bench/power/tables.md`](../bench/power/tables.md) and `bench/power/tables.json`, and a test recomputes a sample of their rows, since a full run takes about 90 s (measured on Windows with Node 26). Beside them, `bench/src/power-analyses.ts` simulates the analyses that use every run of each task instead of one decision per task (the sign, Wilcoxon, clustered McNemar and paired tests, explained in [`analyses.md`](../bench/power/analyses.md)), and the same run writes their false-positive rates and power to `bench/power/analyses.md` and `analyses.json`, with the figures that [ADR 0017](adr/0017-study-1-analysis-and-preregistration.md) cites: the power of the Wilcoxon test, its primary test, at the level of Holm's method and over the grid of sigma and tau, and the coverage of the t interval of the mean difference.

`bench/src/runs/` defines a run's row, checked by a zod schema: what the harness keeps of one attempt at a run, from the agent's session and its cost to the verdict by part. A study's results file is JSONL, one row per line, and holds the rows of one study in one mode, study or pilot, so that the runs of a pilot never mix with those of a study. Each attempt or new grading appends a row, and a read keeps the last row of each study, task, condition and repetition, so the latest one counts while the file keeps them all.

`bench/src/workspace/` makes the agent's work folder for a run, outside the repository: the app with the task's defect applied, at the folder's root, and nothing else of the repository, so no hidden test, patch, git folder or build output ([ADR 0011](adr/0011-seeding-defects-as-patches.md), decision 10). Its installed packages are copied from an install of the app's dependencies alone, made once per study from a lockfile that keeps the root lockfile's entries for the app, with no link back to the repository. During the run, the app is built for production in watch mode, outside the work folder, and served on a free port of `127.0.0.1` by `scripts/static-server.ts`, the server that the end-to-end flows use, so that the agent audits the build that the grader tests ([ADR 0014](adr/0014-run-isolation-and-agent-adapter.md), sections 6 and 7).

While a rebuild writes its output, requests to the app wait, for 60 s at most, so that no page loads a half-written build. The Angular CLI logs the end of a rebuild before it writes the files, so the harness waits for the files too.

The build runs outside the agent's sandbox, on the agent's files, so it must run none of the agent's code: the app has no server rendering or prerendering, and a rebuild does not read `angular.json`, `postcss.config.json` or `.postcssrc.json` again, which the build reads only when it starts (observed on 2026-12-09 with Angular CLI 22.3). An edit to them during the run does not change the served build, and the grader puts `angular.json` back ([ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md)).

`bench/src/agent/` holds the agent port, the contract between the runner and the agent under test, and its one adapter, for Claude Code ([ADR 0014](adr/0014-run-isolation-and-agent-adapter.md)). The adapter starts the Claude Code that `bench/package.json` pins, from the binary of its platform package, in print mode with the run's own settings, MCP configuration and environment, ends its whole process tree at the time cap, and reads its events into the run's transcript, from which the runner fills the run's row. Its tests start a fake agent instead, `bench/test/agent/fake-claude.ts`, with no model and no network.

The adapter meets ADR 0014 in these ways, which the record leaves to the code:

- **The environment** is a list of what passes, not of what is dropped: from the harness's environment, only the search path, the home folder, the language, the terminal, the temporary folder and what Windows needs to start a process; then the run's own variables. In WSL2, the search path loses its folders under Windows's drives, whose search path WSL2 appends, so that the agent's commands find no Windows program by name, and no variable of WSL's interop, such as `WSL_INTEROP`, passes ([ADR 0018](adr/0018-permission-mode-and-mcp-servers.md)). A proxy with a password, an agent socket, a database's URL, a cluster's configuration or a token of another service never reaches the agent. On Windows, Node's process library still copies a few variables of its own into every child, such as `USERNAME`.
- **npm's cache and user settings** for the agent's own `npm` commands live in the run's folder (`npm_config_cache`, `npm_config_userconfig`), since the sandbox denies reads in the home folder; the sandbox lets the agent write the cache.
- **A credential that shows in the output** is replaced in the events and the error output before anything reads them, and the run is marked as an isolation fault ([ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md)).
- **The permission mode is `default`.** `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` keeps the token out of the agent's commands and runs them in a PID namespace of their own; with it set, Claude Code runs in `default` whatever it is asked, so the adapter asks for no mode. In print mode, `default` denies what no rule allows ([ADR 0018](adr/0018-permission-mode-and-mcp-servers.md)).
- **Each condition allows its own server,** whole, by one rule `mcp__<server>` for each server of its MCP configuration: none in A, `mcp__wcag-evidence-mcp` in B and `mcp__mcp-accessibility-scanner` in C. Without it, no MCP tool may run.
- **The sandbox** denies reads in the home folder and under `/mnt`. In WSL2, which the runner tells by its kernel's release, by Windows's interop in `binfmt_misc` or by a Windows drive in its mount table, it also denies every mount point under `/mnt`, each Windows drive wherever it is mounted, both read from `/proc/mounts`, and `/run/WSL`, which holds the sockets of WSL's interop (`bench/src/runner/wsl.ts`).
- **The settings file** sets, besides the rules: `switchModelsOnFlag: true`, so that a request that a safety classifier flags may be answered by another model, which the run's row marks, whatever the default of Claude Code's version; `autoContinueAtUsageLimit: false`, so that a cut by the usage limit ends the session instead of waiting inside the run; and, in its sandbox, `autoAllowBashIfSandboxed: false`, so that a command that the sandbox runs still needs a rule of `Bash`, whatever the default of Claude Code's version. Each rule of `Bash` ends in ` *`, which matches the command with or without arguments. It leaves out `blockReadsOutsideWorkingDirectories`, which also denied reads inside the work folder: a read of the file tools outside the run's folders asks for a permission, which print mode denies, and the agent's commands meet the sandbox. With no sandbox, as on Windows, it keeps the key, which there is what closes the agent's commands ([ADR 0018](adr/0018-permission-mode-and-mcp-servers.md), section 1).
- **What the agent left running** ends with the run: outside Windows the agent leads a process group of its own, which the adapter ends after every run, at the time cap or not. On Windows, `taskkill /T` reaches only the processes whose parent still runs, a limit of the Windows fallback of ADR 0014. `bench/src/process-tree.ts` does this for the adapter and for the served app alike.
- **The denied calls** are counted from the session's `permission_denied` events, so that a run cut at its time cap, with no final event, has them too.

Before the pilot, [the probe](#the-probe) of [ADR 0014](adr/0014-run-isolation-and-agent-adapter.md) (section 8) also checks with the real Claude Code what the fake agent cannot:

- that `strictAllowlist` holds when passed with `--settings`;
- that `Edit(./**)` allows the work folder and not its `node_modules`, that `Read` reads nothing outside the run's folders, and what a rule ending in ` *` does with a compound command;
- that reading `/proc/$PPID/environ` and those of its ancestors fails, and so does reading the `environ` of any other process in `/proc`, such as the runner's, the servers' and the served app's;
- that Claude Code reads the run's settings file, from the mode `default`, a `Write` in the work folder that a rule of that file allows, and a write into `node_modules` that another denies;
- that no process of the run is left once it ends;
- the real shapes of `api_retry`, `mcp_server_errors`, the cut at the cost cap and the cut by the usage limit, which the fake agent takes from the documentation, when they occur: the probe's events keep any that did;
- that C starts with the native module of `re2`, audits the served app with the repository's Chrome Headless Shell, in its sandbox in WSL2, and opens neither another site nor a `file:` URL (on Windows on 2026-12-09, the route interception of `playwright-core` that C uses saw and aborted both);
- that a WebSocket that a worker of a page in C's browser opens to a host outside loopback fails;
- the exact list of tools in each condition's `init` event, so that the check of a session does not fail every run on a tool that Claude Code adds by itself; and how often a server shows there as `pending`, which the check counts as not connected.

It cannot check `switchModelsOnFlag: true` or `autoContinueAtUsageLimit: false`, which show only when a request is flagged or the usage limit cuts a session; its report lists them apart.

`bench/src/conditions/` holds the conditions of the first study, the task's statement and the check of a session against its condition:

- **The servers.** B runs from the build of the tag's checkout, and C from the package that `bench` pins, each found through its manifest ([ADR 0016](adr/0016-study-lock.md)). C gets the Chrome Headless Shell that B launches, B's window of 1280 by 800 CSS pixels, service workers blocked, the app's origin alone, a proxy address where nothing listens, for every host but loopback, so that what C does not filter, such as a worker's WebSocket, cannot reach the network; no folder to upload files from; and a folder for its reports in the run's folder, which the agent may read. B gets the shell's folder explicitly, since the agent's environment does not pass the variables that would name it. No server gets a credential.
- **The statement** is the sentence of ADR 0011 that names the page and the three fixed sentences of ADR 0014 (section 9), with the run's port. A test checks that it names no tool of either server and none of the agent's.
- **The check of a session** fails, as a failure before the agent ([ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md)), a server that is not its condition's or did not connect, a server entry that Claude Code skipped, a plugin that does not ship inside Claude Code, a built-in tool that the run did not ask for (except the two that read an MCP server's resources, which Claude Code adds in B and C), and an MCP tool of another server, listed or called. A session without an `init` event is a failed session, kind 2 of ADR 0015, not a failure of this check.
- **C's tests** read its installed files and never start it: `re2`, which C loads at start, needs a native module that npm does not build here ([AGENTS.md](../AGENTS.md#dependencies)).

`bench/src/report/` makes the report of a results file, and `npm run report -- <file>` prints it, or writes it with `--out <file>`. The same file gives the same report.

- **What it reads:** the last row of each run, checked against `fixtures/defects/ground-truth.json`, and every attempt, for a table of its own. A run whose last row is an infrastructure failure does not count ([ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md)).
- **What it gives,** in Markdown: the runs by condition, by stratum, by what the hidden test shares with this project's server (`sharedWithServer`) and by task; for a study, the analysis of [ADR 0017](adr/0017-study-1-analysis-and-preregistration.md): the Wilcoxon test of B and C against A with Holm's method, each comparison's mean difference with its t interval and its other analyses, each with its label, B against C with no test, the controls and their reading, the tasks fixed by majority with Wilson's interval, and the ratios of cost and time; the verdict by part; the use of the MCP servers; and the models that answered.
- **Its options:** the runs planned per task, the strata in the paired analyses, whether a run that another model answered counts, comparing models by their id without a date, and the cost cap of a run. A study's report reads them from the study's settings file, `bench/study/<study>.json`, or from flags, which may repeat them and never contradict them. They have no default for a study: its report fails until the file or the flags give all four, and it prints the ones it used.
- **A pilot's report** gives only the descriptive tables, with no paired analysis and no p-value, since a pilot's runs never enter an analysis ([ADR 0002](adr/0002-methodology.md), rule 5). It adds the attempts whose verdict changed when they were graded again, which the pilot measures ([ADR 0015](adr/0015-grader-infrastructure-failures-and-runner.md)).

The tool contract, `packages/wcag-evidence-mcp/tools.contract.json`, is what the server shows an MCP client: see [The tool contract](#the-tool-contract). The harness reads it as a file and never imports the server's code.

Each arrow is a dependency from the table above. A part with no arrow leaving it depends on no other part. `docs` holds no code and is not drawn.

```mermaid
flowchart TD
  bench["bench"]
  defects["fixtures/defects"]
  shop["fixtures/shop"]
  e2e["fixtures/shop-e2e"]
  server["packages/wcag-evidence-mcp"]
  scripts["scripts"]

  bench -->|"reads as data"| defects
  bench -->|"reads as data"| shop
  defects -->|"patches"| shop
  defects -->|"own tests import the support"| e2e
  e2e -->|"serves its build, imports no code"| shop
  e2e -->|"imports the static server"| scripts
  bench -->|"imports the static server and the lookup of the pinned browser"| scripts
  bench -.->|"reads the tool contract, imports no code"| server
```

## Inside the server

The server is split into ports and adapters ([ADR 0004](adr/0004-server-architecture.md)). Its source, in `packages/wcag-evidence-mcp/src/`, has three parts:

- `core/` holds the server's own logic: today the server's identity, the shape of its log, the catalog of the twelve WCAG criteria, the map of the axe-core rules tagged with them, the check of the URLs that the server may open ([ADR 0005](adr/0005-url-policy.md)), the ports of the browser and the rule engine, the `audit_route` use case with its output, the keyboard walk and its checks, the explanation of each criterion, and the caps on the text from the page ([ADR 0006](adr/0006-untrusted-page-text.md)). It imports nothing but itself and `zod`.
- `adapters/` holds the adapters. Each folder in `adapters/` connects the core to one outside thing. Today there are five: `mcp` (the MCP SDK over stdio), `log-stream` (stderr), `package-json` (the package's own `package.json`), `playwright` (Chromium, the browser) and `axe` (axe-core, run inside the page). An adapter may import anything the server may, except another adapter and `bin.ts`.
- `bin.ts` creates the adapters and wires them together. Apart from the adapters themselves and the tests, it is the only file of the server that imports an adapter, and nothing imports it.

**Coverage.** `npm run ci` holds the server's logic, `core/` and `adapters/`, to stricter coverage thresholds than the rest of the repository, set a little under what the tests reached on 2026-11-21, measured on Windows:

| Folder      | Lines (reached) | Branches (reached) | Functions (reached) | Statements (reached) |
| ----------- | --------------- | ------------------ | ------------------- | -------------------- |
| `core/`     | 95% (100%)      | 90% (92.6%)        | 95% (100%)          | 95% (100%)           |
| `adapters/` | 95% (97.3%)     | 84% (86.7%)        | 85% (89.4%)         | 90% (94.0%)          |

`bin.ts` only wires the parts and runs in a child process, where coverage cannot see it, so it keeps the threshold of the whole repository: 70% of lines, functions and statements and 60% of branches.

**The end-to-end tests.** Most tests drive the server in the same process, through the SDK's in-memory link. Two run it as a child process over stdio, on Ubuntu and Windows in CI:

- `test/stdio.test.ts` runs the server from its TypeScript source and sends it raw JSON-RPC lines, for the framing and the exit codes.
- `test/smoke.test.ts` runs the build, from the `bin` that `package.json` publishes, with the SDK's own client, through a whole session that starts Chromium and walks a page. It checks that stdout carries only protocol messages and that no process, Chromium's included, outlives the session.

The second needs `npm run build` first, which `npm run ci` runs before the tests. Without the build or Chromium it fails, never skips, so a CI job that lacks them cannot pass in silence. It also fails when a file of the server's `src/` is newer than the build, as after a change that `npm test` alone would run against the old build.

To run the server and call it by hand, see [Trying the server with MCP Inspector](inspector.md).

The core cannot import axe-core ([ADR 0004](adr/0004-server-architecture.md)), so the map is a generated file that the core reads. `npm run gen` writes it, `core/axe-rules.json`, from the installed axe-core with the generator in `packages/wcag-evidence-mcp/scripts/`. A test fails when the map no longer matches axe-core.

### The browser

The browser port is `core/browser.ts`. The adapter in `adapters/playwright` drives Chrome Headless Shell, the build of Chromium for running without a window, through `playwright-core`. npm does not install the browser; this command downloads the build that the installed `playwright-core` expects:

```bash
npm run browser:install    # on Linux, add -- --with-deps for the system libraries it needs (it asks for administrator rights)
```

- **Lifecycle.** `bin.ts` creates the adapter once and passes it to the SDK's factory ([ADR 0004](adr/0004-server-architecture.md)). Chromium starts on the first visit, so a server that opens no page never starts it. After a crash, it starts again on the next visit. It closes when the MCP connection closes, because its processes would otherwise keep the server's process alive.
- **Installing the browser.** `wcag-evidence-mcp install-browser` runs the installer of the installed `playwright-core`, as `npm run browser:install` does in a clone: the headless shell only, with `--no-remove`, so that the browsers of other projects stay. `core/command-line.ts` reads the command line: no argument serves MCP over stdio, and any argument but `install-browser`, with `--with-deps` or not, stops the binary with exit code 2.
- **The sandbox.** Chromium runs in its sandbox, the limits that the operating system puts on the processes that run the page: the renderers and the GPU process. Chromium leaves its network service outside it ([ADR 0008](adr/0008-chromium-sandbox.md)). `WCAG_EVIDENCE_MCP_NO_SANDBOX=1` turns it off for a system that does not allow it, such as a container or a server that runs as root; any other value stops the server at start. The log says, when Chromium starts, whether it runs in its sandbox. A sandbox that cannot start fails the visit with `browser-unavailable`, and the tool names the variable. On Linux, the sandbox needs unprivileged user namespaces, which CI allows on its Ubuntu runners.
- **One context per visit.** Each visit opens its page in a browser context of its own, so no cookie or storage passes from one visit to another.
- **Time limits.** Chromium has 30 seconds to start, and the page 30 seconds to fire `load`, Playwright's default for a navigation. A whole visit, the caller's work on the page included, has 2 minutes; a second visit of the same call, as the keyboard walk, gets what the first left of them. Then the visit fails with `timeout`, and its context is closed, which ends whatever still waits on the page. A browser that stops answering without closing gets 1 second more to answer or to close the context, so a visit never takes longer than its limit and that second.
- **Waiting for the page to settle.** An Angular app starts after `load`, and often fills a route with data that it asks for later, so an audit at `load` would read a half-drawn page and miss findings. After `load`, the visit waits until, for 500 milliseconds, the DOM has not changed and no request of the page has been in flight: the quiet time that Playwright's `networkidle` wait uses. It waits 10 seconds at most, and never more than half of what is left of the visit, so the rules always have time to run. A page still changing at the end of the wait is audited as it is, and the output says so: `page.settled` is false. Settled means only that the page went 500 milliseconds with no change to its DOM and no request in flight. It does not mean that the page is complete: content that a timer adds later, such as an Angular `@defer (on timer(2s))` block, is missed, and the page still reads as settled. A request that stays open, such as a stream of server events or a long poll, keeps the page from settling, so every audit of it waits the 10 seconds; a WebSocket does not. The wait runs in the isolated world described below, so a page cannot fake a settled state, but a page that changes its DOM all the time never settles.
- **Result.** A visit returns what the caller made of the page; while it works, the caller can read from the page the requests that the policy refused. Or the visit fails with one of six stable reasons: `url-policy`, `not-local`, `navigated`, `load-failed`, `timeout` or `browser-unavailable`. `navigated` means that the page went to another document after the one asked for had loaded, as through a redirect in a script: the new document passed neither layer 3 nor the status check, so it is not audited and not followed. A change of URL within the same document, as an Angular router makes, does not count. A browser that closes or crashes during a visit gives `browser-unavailable`, not an error. When the page's renderer, the browser process that runs the page, crashed, the failure says so (`crashed`), so that the agent reads that the page crashed, not that the browser is missing.

The adapter builds layers 2 and 3 of the URL policy ([ADR 0005](adr/0005-url-policy.md)). Three things that ADR 0005 left to the browser port are decided here: `data:`, `blob:` and `about:` URLs, the WebSocket of a development server, and whether layer 3 counts `::1`. One channel that the ADR does not name, WebRTC, is closed too. The adapter checks each request with `checkUrl`, in the form that Chromium writes the URL, and with the port rule of [ADR 0009](adr/0009-local-port-writes.md): a request other than GET, HEAD or OPTIONS, and a WebSocket, go only to the page's own port, that of the first document that its main frame commits, which never moves.

- **A request** of the page, of its frames, of its popups or of its dedicated workers (a subresource, a frame, a `fetch`, a form, `sendBeacon`) is aborted before it leaves the browser when `checkUrl` refuses it, or when it writes to another port. Playwright's interception does this. While it intercepts, Playwright also answers the browser's CORS preflights itself and allows them, so the port rule is what stops a write to another port that its service would have refused. It does not see the requests of a shared worker or of speculation rules: see [Limits against ADR 0005](#limits-against-adr-0005).
- **A redirect hop** cannot be stopped, because Playwright's interception does not see it. Chromium's resolver rule lets only `localhost` and `127.0.0.1` resolve, so a hop to another host fails. A local hop that fails `checkUrl` is seen but not stopped: see [Limits against ADR 0005](#limits-against-adr-0005).
- **A WebSocket** of the page or its frames is checked as the `http` URL with the same host, port and path, and must go to the page's own port, so the `ws://localhost:4200/` of a development server connects and its live reload keeps working. A refused one is closed with code 1008. The WebSockets of workers are not seen: see [Limits against ADR 0005](#limits-against-adr-0005).
- **A service worker** is blocked.
- **`data:`, `blob:`, `about:blank` and `about:srcdoc`** are allowed, because an Angular page can use them and none of them makes a network request. The requests of what they load are checked like any other.
- **WebRTC** sends no UDP packet. Chromium runs with `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, which allows UDP only through a proxy, and there is none. Without it, a page sent STUN packets (the first messages of a WebRTC connection) to an address that it wrote itself, and neither the interception, the resolver rule nor layer 3 saw them.
- **The page's document,** once loaded, must come from `127.0.0.1` or `::1`: that is layer 3. `::1` counts because Chromium connects `localhost` to it whenever a server listens there: first when the server listens on both addresses, and only there when it listens on `::1` alone, as a development server can.

Chromium runs without a proxy. With the system's proxy, the proxy would resolve names for it: a proxy on the local machine passes the resolver rule and would fetch any host for the browser.

The same `checkUrl` reads the URLs that an agent writes and those that Chromium writes. Among the URLs tested, Chromium writes only two in a form that `checkUrl` refuses: one with a `\` in its query, and one with port 80, which it writes without a port. ADR 0005 refuses both.

The facts in this section were observed on Windows on 2026-11-21, with the Chrome Headless Shell that `playwright-core` 1.65.1 installs (159.0.8154.6).

The tests in `packages/wcag-evidence-mcp/test/playwright-*.test.ts` run each layer against a site on `127.0.0.1` and a second one on `127.0.0.2`, which stands for another host, and the port rule against a second site on another port of `127.0.0.1`. Each test that guards one layer uses a request that only that layer stops.

### Limits against ADR 0005

ADR 0005 says that layer 2 cuts the requests to other hosts and intercepts WebSockets. Four kinds of traffic get past Playwright's interception. Chromium's resolver rule still keeps each of them on `localhost` or `127.0.0.1`, so none leaves the machine. But each can reach any local port, in a form that `checkUrl` refuses or with a write that ADR 0009 refuses, and the visit does not list it unless this says so:

- **A redirect hop.** The interception does not see it, so a local hop that fails `checkUrl`, such as one to port 80, reaches its service. The visit then fails if the hop belongs to the page's document, and lists the hop if it belongs to a subresource. A 307 or 308 redirect keeps the method, so a write to the page's own port that its server redirects to another port reaches that port; the visit lists the hop. Option C of ADR 0005, the interception of the DevTools Protocol, would see every hop; it was not chosen because Playwright does not wrap it. A hop of a worker or of a popup is reported by Playwright's `request` event alone, which `playwright-core` 1.65.1 can drop, so such a hop can go unlisted ([`redirects.ts`](../packages/wcag-evidence-mcp/src/adapters/playwright/redirects.ts)).
- **The WebSockets of a dedicated worker.** Playwright's `routeWebSocket` sees those of the page and its frames only, so these reach any local port.
- **The requests and WebSockets of a shared worker.** Neither interception sees them. Blocking shared workers would break the apps that use them.
- **Speculation rules,** a `<script type="speculationrules">` that asks Chromium to prefetch or prerender a page. Their requests reach the site without passing the interception, and `--disable-blink-features=SpeculationRules` does not turn them off.

These were observed with the same build, on the same day.

### The rule engine

axe-core has to run inside the page, and the axe-core adapter may not import the browser's adapter (rule 2 of [ADR 0004](adr/0004-server-architecture.md)). So the core is the only meeting point:

1. The browser port gives the page as a core type, `LoadedPage`. Its way in for the rules is `evaluateIsolated(script)`, which runs a script in a world of its own and returns its JSON.
2. The rule engine port, `core/rule-engine.ts`, takes that `LoadedPage` and the rules to run. Its adapter in `adapters/axe` builds one script with the source of the installed axe-core and runs it through `evaluateIsolated`. It reads the rectangle and the document position of each failing element there, since an element cannot leave the page.
3. The use case in `core/audit.ts` asks the browser port for a visit and, inside it, the rule engine for a run. `bin.ts` creates both adapters and passes them in.

`auditRoute` and `explainCriterion` are today the transport port of ADR 0004: the functions of the core that the MCP adapter calls. ADR 0004 named `describeServer`, the function of the provisional `server_info` tool, which `audit_route` replaced.

**The isolated world.** The Playwright adapter opens it through the DevTools Protocol (`Page.createIsolatedWorld`), as a browser extension runs its scripts. It shares the page's DOM, which is all that axe-core and the wait need, but none of the page's JavaScript. A page that defines its own `window.axe`, or changes `Array.prototype.map` or `MutationObserver`, changes only its own world, and the audit is the same; a test checks each of the three. The page can still change its DOM while the rules run.

The adapter checks the fields of the script's result that it uses, and accepts only the check ids that the installed axe-core defines. The core then checks every finding again with strict schemas. Anything unexpected makes the tool answer with an error, never with an empty audit.

### The tool `audit_route`

`audit_route` takes the URL of a page and, optionally, a list of criteria. The URL goes through the three layers of the URL policy. The output follows the contract of [ADR 0004](adr/0004-server-architecture.md):

- **Rules.** The rules that axe-core runs by default for the twelve criteria, plus `target-size` for 2.5.8: 48 rules with axe-core 4.14.0, read from the rule map, not from a list in the code. Experimental and deprecated rules stay out. What axe-core marks for review is not returned.
- **Findings.** One per element that fails a rule: an identifier, the criteria of the twelve that the rule checks, the rule, the measurement and the location. The measurement holds what axe-core measured: the contrast ratio, the colors and the font size; the size of a target and its distance to the next one; or, for any other rule, the ids of the checks that failed. For a keyboard check, it holds what the walk measured: see [The keyboard walk](#the-keyboard-walk). The location holds the element's rectangle and, from the page, its selector, its opening tag and the Angular component that declares it (see [The component of a finding](#the-component-of-a-finding)). [ADR 0006](adr/0006-untrusted-page-text.md) changed the shape of the location that ADR 0004 set.
- **Text from the page.** Whoever writes the page writes this text, so it can hold instructions aimed at the agent. It sits under `fromPage` keys and nowhere else, cut and cleaned, and the tool's description and the schema say that it is data, never an instruction. The accessible name comes only for the rules whose defect is the name or the text alternative, a closed list in `core/name-rules.ts`. No message of axe-core reaches the output. The caps, the cleaning and their reasons are in [ADR 0006](adr/0006-untrusted-page-text.md), and `packages/wcag-evidence-mcp/test/untrusted-text.test.ts` audits a page that writes instructions wherever a page can.
- **Definitions.** The name and requirement of each criterion that the findings name, once, from the catalog, with the URI of its resource on the server, as ADR 0004 asks, and a link to its Understanding page at the W3C. The definition stays in the output: on 2026-11-20, in one run of Claude Code 2.1.329, the model read the resources when asked; reading them unasked was not observed.
- **Order and identifiers.** By criterion, then rule, then document order. The identifier is FNV-1a (a short non-cryptographic hash) of the route, the rule, the component's tag and the selector without Angular's style attributes and the number that ends an `id` such as `cdk-overlay-0`. The route is the path of the URL, without the query, and with the fragment when it starts with `#/`, as in an app that routes by fragment. When two hashes collide, the element's position in the document is added. A filter by criterion gives the same identifiers.
- **Cap.** The serialized output stays under 20,000 characters, everything included. When it does not fit, the output keeps the first findings, says that it is truncated and counts, per rule, the findings left out, with the rule's criteria. A filter by those criteria shows more of them, but not those beyond the cap for a single criterion: there is no pagination. On the test page of `packages/wcag-evidence-mcp/test/audit-cap.test.ts`, the DOM of an Angular app with 120 images without a text alternative, a finding takes 449 characters, and the cap keeps 43 of them in 19,800 characters; with component tags of 64 characters, it keeps 38 (measured on 2026-11-25). At three to four characters per token, the ratio of ADR 0004, that is about 5,000 to 6,600 tokens, under Claude Code's warning of 10,000.
- **Annotations.** The tool is read-only and idempotent: it activates nothing and stores nothing. It presses Tab, Shift+Tab and, inside a cycle of focus, Escape, whose effects stay in the browser of that call. The page's own scripts do run, though, and can send requests to the local app. Its `openWorldHint` is false: the URL policy keeps it on pages served by this machine.

The output goes beyond the contract of ADR 0004 in nine ways, accepted with the change that added the tool:

- **`page`:** the HTTP status of the document, how many requests of the page the URL policy refused (a count, with no URL) and whether the page settled. So a 404 page, a page that lost a stylesheet to the policy or a page audited while it still changed does not read as a normal audit.
- **`notChecked`:** the criteria asked for that the call could not check fully, so that a clean page does not read as a pass: the keyboard criteria when the walk failed, did not reach its end in a direction or could not compare an element for 2.4.7 (see [The keyboard walk](#the-keyboard-walk)). 2.1.1 goes there too then, although three rules of axe-core check part of it; findings of a criterion listed there are partial.
- **`failed-checks`:** the measurement of a rule that has no numbers to report.
- **The wait:** the page is audited once it has settled, or at the end of the wait, and the output says so: `page.settled` is false.
- **The filter:** it keeps the findings of the rules that carry any of the criteria asked for, and each finding still lists all its criteria of the twelve. Each entry of `leftOut` names the criteria of its rule, so that the agent knows what to ask for.
- **No frames:** the tool audits the page's top document only. A defect inside an `iframe` is not found. axe-core is not asked to look into frames either: a frame that loads its own axe-core would answer with elements that are not in the top document, and the audit would fail. axe-core would have to be loaded into each frame, each in a world of its own, and its findings placed back on the top page; an Angular app draws its views in the top document, so a frame holds content of another app, such as an embedded map.
- **The component:** ADR 0004 asks for the tag of the component that declares the element. The output adds `usedIn` and `method`, so that a guess says it is one and names the component of the app that uses it.
- **Which pages are Angular apps:** those whose root component carries `ng-version`, or where some element carries `_nghost-`. On any other page, no finding gets a component.
- **The component in the identifier:** the hash sums up the component's tag alone, not `usedIn` or `method`, which change when a component gains its first style. Renaming a component changes the identifiers of its findings.

### The keyboard walk

[ADR 0007](adr/0007-keyboard-checks.md) fixes what the walk does, as [ADR 0012](adr/0012-keyboard-checks-amended.md) amends it; this is how the code does it, and where it settles what the ADR left open. A walk that fails keeps the findings of axe-core and puts the keyboard criteria asked for in `notChecked`; the list below says which go there in the other cases.

When the criteria asked for include one of the five keyboard criteria, `auditRoute` opens the page a second time, in a context of its own, after axe-core, and `walkKeyboard` in `core/keyboard.ts` walks it.

- **The keyboard driver.** `LoadedPage.keyboard`, a port of `core/browser.ts`, presses the keys through Playwright and reads the page in the isolated world: where the focus is, deep into open shadow roots and same-origin frames, where an element is, its styles, what lies over the focused element, the boxes of the elements drawn in the viewport at each capture, and the click targets that the browser activates by itself. `adapters/playwright/click-targets.ts` reads the click targets: the elements with a listener of a click, which `DOMDebugger.getEventListeners` with `pierce` reads from the page's own world (read from the isolated one, it crashed the renderer under load), those that the browser activates by itself, and what the walk reached around each. A capture is a PNG of the viewport, taken through the DevTools Protocol and decoded by `adapters/playwright/png.ts` with Node's zlib, so no package is added.
- **Elements between the two adapters.** The browser adapter finds an element and the axe-core adapter gives its selector, its component and its opening tag, but the two may not import each other. They meet in a registry of the isolated world that `core/element-key.ts` sets up, where each element gets a number. `RuleEngine.locate` reads the elements by that number, with `axe.utils.getSelector` between `axe.setup` and `axe.teardown`.
- **The decisions** are in the core, on what the driver read: the cycles of 2.1.2, the jumps back of 2.4.3, the verdict of 2.1.1, the pixels of 2.4.7 (`core/focus-pixels.ts`), which leave out what appeared or moved between the two captures, read from the boxes of the elements in each, and whether an element is hidden for 2.4.11 (`core/focus-cover.ts`). The capture at load is compared at the place that each element had then, read before the first key, so that a layout that changes later does not move the area. An element that was outside the viewport, focused, or not yet there at load is compared with the page once focus has left it.
- **Rules and identifiers.** The findings carry the identifier of ADR 0004, from their location's selector.

**Where the code settles what ADR 0007 left open:**

- **Shift+Tab** goes on from where Tab ended, without loading the page again.
- **The same walk for every criterion.** Both directions run, and Escape is pressed inside each cycle, whatever keyboard criteria are asked for, as ADR 0007 fixes the keys. So a criterion asked alone gets the walk of a call of all twelve: the same findings and the same entry in `notChecked`, which a test checks on each test page. Once Escape lets focus out, the direction starts again from there, since Escape may have removed its first stop, as a dialog that it closed.
- **The page once focus has left** is also the reference for an element that was not there at load, and, as [ADR 0007](adr/0007-keyboard-checks.md) decides, for every element reached after an Escape. In that capture, the next element, which has focus there, and 12 px around it are left out, so that its own ring does not pass the element. An element that has focus again in that capture, as when the page takes it back, cannot be compared.
- **The styles** read are those of the elements within 24 px of the element, up to 200 elements.
- **`margin`,** 12, is given in place of the area compared, which is the location's rectangle with that margin.
- **`notChecked`** gets the keyboard criteria asked for when the walk fails or Tab reaches its cap, all of them but 2.1.2 when Tab ends in a trap, since the elements after it are never reached, and 2.4.7 when an element cannot be compared. When Shift+Tab reaches its cap, 2.1.2 and 2.4.11 go there; when it ends in a trap, 2.4.11. Findings of those criteria are then partial.
- **2.4.3:** in a cycle, Tab back to the element of the cycle that comes first in reading order is how the cycle goes round, so it is no jump; other jumps inside a cycle count. A stop reached by the walk's own Escape, such as a heading that gets focus when a dialog closes, is not scored as a jump back either, because 2.4.3 concerns the Tab order ([ADR 0007](adr/0007-keyboard-checks.md)). The inversions against the reading order go with each jump as data; with no jump, there is no finding, so they do not go out.
- **Animations** that never end, such as a spinner, are not waited for.
- **2.1.1** counts listeners of mouse and touch events with those of clicks and pointers, and leaves out an element that is not drawn, as `checkVisibility` reads it, so that one in a closed `details` or a block hidden until found does not count, and one outside a modal dialog that the page shows. The targets that the browser activates by itself are read at load too, and located then: one that the page no longer holds once the walk ends, when the walk pressed Escape, as a link of a dialog that Escape removed, is judged by that reading ([ADR 0012](adr/0012-keyboard-checks-amended.md)).
- **`explain_criterion`** gives `ownRule`, the rule of the findings of a built own check.
- **2.4.11, the points.** As in the trial, a point shows the element when the element, or an element inside it, comes before any layer that paints. An ancestor stands for the element only when the element has `pointer-events: none`, which no point reaches, so that such an element is not hidden by its own parent; otherwise an ancestor that paints and comes first hides it, as a button behind the background of its parent with a negative `z-index`. The points go deep into open shadow roots, so that a bar drawn by a web component hides what it covers.
- **2.4.11, the rectangles.** The rectangles of several layers can cover the element together, as the trial of ADR 0007 measured the cover of all the layers over the element. A layer that a point shows beneath the element, such as a positioned background under the content, does not cover it. An outlined form field of Angular Material with a value is not hidden: the pieces that draw its outline with borders are not positioned, and their positioned container draws nothing (checked on 2026-11-25 in the trial's app of ADR 0007: Angular 22.2 with Material 22.2.7, development and production builds). For an element that draws nothing, only the layers outside its parent count, as [ADR 0007](adr/0007-keyboard-checks.md) decides.
- **2.4.11, the edges.** Both grids also read a line of points on the outermost whole line of pixels at each edge of the element's part in the viewport, so that a strip that shows along an edge passes when it holds a whole line of pixels: 7 by 7 points, and 12 by 12 for the rectangles. `gridLine`, in `core/focus-cover.ts`, places them, and the adapter's page script and the hidden suite repeat it; a test of the server checks that the three copies match ([ADR 0013](adr/0013-focus-not-obscured-edges.md)).
- **2.4.11, the layer that a finding names:** the one that paints first at most points or, when the points pass through, the positioned layer whose rectangle covers most of the element; other layers can cover the rest.
- **2.4.11, outside the viewport.** An element with no part in the viewport, such as a link that stays off screen when it has focus, gets no verdict, as an element with no area does: no layer covers it, and every finding names its layer. Whether its focus shows is a question of 2.4.7, which cannot compare such a link and puts 2.4.7 in `notChecked`.
- **2.4.11, once per direction.** Each element is read at its first stop in each direction. A finding hidden in both directions gives the numbers of the first. The layer is located at that stop, before the next key, since the place of a fixed layer in the page moves with the scroll; a layer that is no longer in the page by then gives no finding.
- **The selector of the layer** of 2.4.11, and that of the stop that a jump back of 2.4.3 comes from, are text of the page inside a measurement, as the accessible name of `failed-checks` is. Each is capped and cleaned as the selector of a location, under `fromPage` ([ADR 0006](adr/0006-untrusted-page-text.md)).
- **The rules** are `focus-visible`, `focus-not-obscured`, `keyboard-trap`, `focus-order` and `click-not-reachable`. A test checks that none is a rule of the installed axe-core.
- **The text cursor** is hidden for the whole walk, from before the capture at load, by a style sheet that the DevTools Protocol adds (`CSS.createStyleSheet`). Checked on 2026-11-25: it is in no list of the page's style sheets (`document.styleSheets`, `adoptedStyleSheets`) and changes nothing in the DOM, so a `MutationObserver` sees nothing. The page can still read, all along the walk, that the computed `caret-color` of its elements is transparent. Fields inside shadow roots inherit the transparent cursor from their host; those inside a frame, or inside a shadow root whose own styles set `caret-color`, keep their cursor. So does a field whose inline style sets `caret-color` with `!important`, and its cursor then counts as its indicator: four such fields without an outline gave no finding (observed on 2026-11-25).

**Time,** measured on 2026-11-25 on Windows:

- the median of three calls of all twelve criteria took 6.2 s on a page of 40 buttons and 4.6 s on the test page of 2.4.7, of 2.4.7 alone 5.8 s and 4.4 s, and of 2.4.11 alone 4.4 s and 3.8 s, against 0.7 s for the criteria of axe-core alone;
- on pages of buttons with no focus style, the five keyboard criteria took 39 s for 300 elements that Tab reaches and 82 s for 600, and 2.4.7 alone 38 s and 2.4.11 alone 25 s for 300;
- the walk shares the time limit of a call, 2 minutes, with the visit of axe-core: from those two figures, past about 850 elements that Tab reaches, a call with the five keyboard criteria, or with 2.4.7 alone, reaches the limit, and they go to `notChecked`.

### The tool `explain_criterion` and the criteria's resources

`explain_criterion` takes the number of one of the twelve criteria and returns, from the catalog in `core/criteria.ts`, which a test keeps in step with [the scope page](wcag-2.2-scope.md):

- **What it is:** the number, name and level, what it requires, the URI of its resource and its Understanding page.
- **How the server checks it:** `axeCoreRules`, the rules that `audit_route` runs for it and that can give a finding, chosen as an audit chooses them; `reviewOnlyRules`, those that it runs but that axe-core only marks for review, which an audit does not report (`aria-braille-equivalent`, `duplicate-id-aria` and `frame-title-unique`, all three for 4.1.2), read from `reviewOnFail` in the map of axe-core rules; `ownCheck`, the server's own check (`check` or `heuristic`), and `ownRule`, the rule of its findings; `audited`, whether an audit checks part of it, which holds for all twelve; and its class.
- **What is left for a person,** `manual`, from the scope page.

The tool is read-only, idempotent and closed-world (`openWorldHint` false): it reads the catalog that ships with the server and opens no page. Its largest output, for 4.1.2 with 28 rules, takes 1,334 characters, far under the cap of 20,000; a test gives the figure. A criterion outside the twelve fails the input schema, which lists the twelve.

The same explanation is a resource, `criterion://<number>`, as JSON (`application/json`), for clients and people that browse resources:

- **The template** `criterion://{id}` is the one entry of `resources/templates/list`, registered with the SDK's `ResourceTemplate`, and the SDK reads the resources through it. It reads a URI as the URL standard does, so `CRITERION://1.4.3` reads as `criterion://1.4.3`.
- **`resources/list`** gives the twelve, each with its number as name, its number and name as title, and what it requires as description.
- **A URI that names none of the twelve** gets the SDK's error: code -32602 with the URI in `data.uri`, which the 2026-07-28 revision of the specification asks for. Earlier revisions used -32002, and the SDK gives -32602 in every era. Its message can repeat the URI that the client wrote. This holds for every message of the SDK, such as that of an unknown tool: it can repeat what the client wrote, a tool name or a URI, and never holds text of a page. The server's own messages repeat at most the URL that the agent gave to `audit_route`.
- **The lists never change,** so the server declares `listChanged` false for its tools and its resources.
- **Both protocol eras** list and read the same; the 2026-07-28 era adds the fields that it adds to every result.

### The tool contract

`packages/wcag-evidence-mcp/tools.contract.json` holds what the server shows an MCP client, the same in both protocol eras:

- its capabilities, name, version and instructions, as a session opens;
- its prompts (none);
- what `tools/list` and `resources/templates/list` return, with names, schemas, annotations and descriptions;
- the errors of the common cases, such as a URL that the policy refuses or a page that does not load, asked of the server with stand-in browsers that fail in a given way.

[`docs/tools.md`](tools.md) is a readable reference made from it alone, with every field of the input and the output of each tool. A change to what the agent reads shows as a change to both files in the pull request.

- **Where it lives.** In the server's folder, because the server produces it and changes with it. The harness reads it as a file: rule 3 of [ADR 0003](adr/0003-monorepo-layout.md) fails any import from `bench` that reaches the server's folder, so the harness cannot import it as a module.
- **How it is written.** `test/contract.test.ts` opens a session with the server over MCP, through the SDK's in-memory link, and builds the contract as a client sees it. So it needs no build, and no file outside the tests and `bin.ts` imports an adapter (rule 3 of ADR 0004). It formats both files with Prettier's own settings, so that the format check passes on them, and compares them with the files on disk through `toMatchFileSnapshot` (vitest's check of a value against a whole file). A missing file fails the test too, unless the run writes snapshots.
- **The order.** `npm run gen` writes the map of axe-core rules, formats it, and then runs that test with `--update`, which writes the contract and the reference: the contract reads the server, which reads the map. `npm run ci` runs the same test without `--update` and fails when either file differs or is missing. The test does not use the build.

### The component of a finding

Each finding names, in `location.fromPage.component`, the Angular component that declares the element: the tag to search the code for, such as `app-card`. The server reads it from the page and reads no file, so it gives no file or line.

A test on 2026-11-14, with fourteen elements of a real Angular 22.2 app, chose the technique: the root template, a child component used three times, projected content, `@if`, `@for`, `@defer`, a component without styles, two CDK overlays, a role set by a directive and one set by a component, a Material component, and an inline template and a template file. `test/fixtures/angular-cases.html` has the DOM that Angular draws for each, written by hand from that test, not captured from the app, plus a component with emulated styles inside one with shadow DOM; a test checks all of them. In the review of 2026-11-21, the real builds of that app, for development and for production, were audited with the same result, and so were components with shadow DOM, with `ViewEncapsulation.None`, with empty styles and with content set through `innerHTML`.

- **From the style attribute.** Angular adds `_ngcontent-<key>` to each element of the template of a component that has styles, and `_nghost-<key>`, with the same key, to the component's own element. So the element with `_nghost-<key>` names the component that declares the element, also when the element is drawn elsewhere: projected into another component, or in an overlay hung from `<body>`. The key starts with the app's id, which may hold `_`. The host is looked for among the element's ancestors, then in its shadow root, then in the document. Then `method` is `style-attribute`. It gave the right component in twelve of the fourteen cases, the same in both builds.
- **The guess.** An element without the attribute belongs to a component without styles, to one that turns it off (`ViewEncapsulation.None`, as Angular Material does), or to code that made it by hand. Then the closest enclosing custom element is given, with `method: nearest-custom-element`, and `usedIn` names the component of the app whose template uses it, through that element's own attribute. In the other two cases, it gives `app-deferred` and `mat-checkbox`, used in `app-root`, as the review checked on the real app.
- **No component.** `component` is null on a page that is not an Angular app, for an element outside every component, for `ng-component` (the tag of a component without a selector, created from code or by the router), and when the tag is not a plain custom element name: lowercase ASCII letters and digits in two or more parts joined by hyphens, from 3 to 64 characters. The tag is text of the page, so nothing else passes.

What the tag does not say: the cause of an attribute that a directive or a component's metadata sets (it names the template that declares the element), which of two elements with the same markup is meant, where code creates a component, or anything about the DOM that a library creates on its own. Projected content declared in a component without styles gets the guess, which names the component it is projected into: the wrong one, as the review observed. A component with an attribute selector has a host such as `button`, which is not a plain custom element name, so it gives no component. Server rendering was not tested.

## How the boundaries are checked

```bash
npm run check:deps
```

The command runs [dependency-cruiser](https://github.com/sverweij/dependency-cruiser), which reads the imports written in the code (`import`, `export … from`, `import type`, `require()` and `import()` with a fixed string) and checks them against the rules in `.dependency-cruiser.js`. It does not see a module name built at run time, a `require` function under another name, a worker or a process started from a path (such as the server that an MCP configuration starts, so the check cannot tell whether it is the built one), a file read with `fs`, or a path in a configuration file: an Angular template, `angular.json` or the `extends` of a `tsconfig.json`. When an import breaks a rule, the command fails and prints the name of the rule and the files involved.

| Rule                                        | What it forbids                                                                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `server-imports-nothing-outside-its-folder` | The server importing anything outside its own folder, except installed packages and Node built-ins                                                                                   |
| `app-imports-nothing-outside-its-folder`    | `fixtures/shop` importing anything outside its own folder, except installed packages and Node built-ins                                                                              |
| `bench-reaches-no-server-code`              | `bench` reaching a file in the server's folder, directly or through a chain of imports                                                                                               |
| `scripts-import-no-other-part`              | `scripts` importing anything from `packages`, `fixtures` or `bench`                                                                                                                  |
| `no-circular-imports`                       | A chain of imports that comes back to the file where it started, anywhere in the repository                                                                                          |
| `server-imports-no-dev-dependency`          | The server's published code importing a package that the server's own `package.json` lists only under `devDependencies`, or does not list (even if the root `package.json` lists it) |
| `server-imports-no-test-or-config`          | The server's published code importing one of the server's tests or tool configuration files                                                                                          |
| `no-unresolvable-imports`                   | An import that the tool cannot resolve to a file, an installed package or a Node built-in, anywhere in the repository                                                                |
| `server-core-imports-only-core-and-zod`     | The server's core importing a Node built-in, a package other than `zod` or a file of the server outside the core                                                                     |
| `server-adapter-imports-no-other-adapter`   | One adapter of the server importing another                                                                                                                                          |
| `server-wires-adapters-only-in-bin`         | A file of the server importing an adapter, unless it is in an adapter's folder, is `src/bin.ts`, or is not published (a test or a configuration file at the server's root)           |
| `nothing-imports-server-bin`                | Any file importing the server's binary, `src/bin.ts`, or its build, `dist/bin.js`                                                                                                    |
| `shop-e2e-imports-no-other-part`            | `fixtures/shop-e2e` importing anything from `packages`, `bench` or another folder of `fixtures`                                                                                      |
| `bench-imports-no-fixture-code`             | `bench` importing a file of `fixtures` other than a JSON file                                                                                                                        |
| `defect-tests-import-only-the-e2e-support`  | A file of `fixtures/defects` importing anything from `packages`, `bench`, `scripts` or a folder of `fixtures` other than its own and the support of `fixtures/shop-e2e`              |

The first eight rules come from ADR 0003 and the next four from ADR 0004. The last three were added later, not by an ADR. The first, added with the end-to-end flows, keeps them apart from the code they test, and lets them import `scripts`, for the static server, which the harness will need beside them wherever it runs them. The second, added with the statistics of `bench`, enforces the parts table of ADR 0003, where `bench` uses the fixtures as data: it may read their files, a JSON import included, and imports none of their code. The third, added with the format of the defects, lets a defect's own hidden test import the support of the flows, a dependency that the parts table of ADR 0003 does not list, and nothing else. Details of how the rules read the code:

- An `import type` counts as an import in every rule, and so does a type that a JavaScript file takes in a JSDoc comment. A Node built-in loaded with `process.getBuiltinModule` counts as an import of it.
- The rules for the core and the adapters skip the server's code that is not published: the tests (files named `*.test.*`, and the server's top-level `test` folder) and the configuration files at its root. So a test may import any adapter. No file may import the binary, tests included.
- An installed package counts only when it is imported by its name. A relative path into a `node_modules` folder is reported, also when that folder is inside the part.
- An import of the server by its package name, `wcag-evidence-mcp`, counts as an import of the server. The server's package has no `exports` or `main` field, so the tool cannot resolve that import, and `no-unresolvable-imports` reports it too.
- On a clean checkout, `npm run check:deps` runs before anything is built, so code cannot import a file that a build step generates unless the file is committed; the server's own tests import its code by path, not by its package name.
- This configuration does not make the tool read the `paths` of a `tsconfig.json`. An import through such an alias cannot be resolved and fails the check: write the relative path.
- The server's published code is every source file in its folder except three kinds: the tests (JavaScript or TypeScript files named `*.test.*`), the `test` folder at the root of the server and the tool configuration at its root (JavaScript or TypeScript files named `*.config.*`). A `test` folder or a `*.config.*` file deeper in the folder, such as `src/audit.config.ts`, is published code. So is the server's `scripts/` folder, although the package does not ship it: the rules stay stricter there, and it may not import a development dependency or an adapter.
- Installed packages and generated folders, such as `dist` and `coverage`, are not read. An import that leads to one of their files counts; the imports inside them do not.

The rules check the boundaries that ADRs 0003 and 0004 list, not every line of the parts table. For example, no rule keeps `bench` from importing `scripts`. Inside the server, a file that is neither the core, an adapter nor `bin.ts` is checked only for importing an adapter or the binary, besides the rules of ADR 0003.

A rule for a part that does not exist yet checks nothing until the part's first file arrives. The tests in `scripts/module-boundaries.test.ts` and `scripts/module-boundaries.reading.test.ts` show that each rule works anyway: they build a small copy of the planned layout in a temporary folder, add forbidden imports and expect each rule to report them.

## The import graph of the code

```bash
npm run --silent deps:graph
```

The command prints the imports between the files of `packages`, `fixtures`, `bench` and `scripts` as a Mermaid diagram (a text format for diagrams that GitHub renders). `--silent` keeps npm's own lines out of the output. To see the diagram, paste the output into a `mermaid` code block in any Markdown file or comment on GitHub. Today it shows `scripts`, the server, the app and the app's end-to-end flows.
