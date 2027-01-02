# 0014. Run isolation and the agent adapter

- **Status:** Accepted; its sections 1 to 3 and 8 are amended by [ADR 0018](0018-permission-mode-and-mcp-servers.md)
- **Decided:** 2026-12-09

## Context

A run is one attempt by the agent at one task under one condition: A, no MCP server; B, this project's server; C, a third-party server ([ADR 0001](0001-scope-and-non-goals.md)). The harness, the code that prepares each run, starts the agent and records what it did, needs this record before it is written: how a run is kept apart from what the agent must not see, which tools the agent has, how Claude Code is called, and what the agent's copy of the app holds. [ADR 0002](0002-methodology.md) sets the frame: the conditions differ only in their server (rule 2), and the agent must not be able to read the hidden tests, on GitHub or elsewhere on the machine (rule 4). [ADR 0010](0010-reference-app-architecture.md) left to this record how the copy gets its dependencies and how the app is served.

This record adapts [ADR 0018 of rea-lab](https://github.com/pablodiazjorge/rea-lab/blob/ee042d4deff1fca6803411fa41ee1fca27d52134/docs/adr/0018-benchmark-isolation.md), an earlier benchmark by the same author, under the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license. From it come the fresh folder per run, the empty configuration folder, the credential passed to the child process alone, the filtered environment, the flags of `claude -p`, the check of what each session loaded, the pinned version and the timeout that ends the process tree. New here: an agent that edits and builds code, and with it the operating system's isolation of its commands, the app's dependencies and the served app, and the model.

The facts below were checked on 2026-12-08 in the documentation of Claude Code and of the models, on npm, in rea-lab's records and in this repository, without running Claude Code. Each says whether it was observed, read or inferred; "read, summarized" marks the pages, on the models, the sandbox and part of the environment variables, that were read through a tool that summarizes long pages.

- **rea-lab's isolation held, for an agent without an interpreter** (observed). Of its 710 recorded runs (five studies, pilots and probes, a probe being one trivial session per condition), none was an infrastructure failure, and its 3 isolation faults came from one probe. Its agent could run only static analysis tools and text filters. In its study 4, runs still tried to list the folders above their own (read).
- **Here the agent runs `npm` and `node`,** since it sees the app's unit tests and lint (ADR 0011, decision 6). A test it writes can read any file on the disk, such as the repository's clone, or download from GitHub, and permission rules do not see what that process does (inferred).
- **The copy that `verify` makes would expose the hidden suite.** It links its `node_modules` to the repository's, which holds links to `fixtures/shop-e2e` (the hidden suite), `fixtures/shop` (the app without the defect), `bench` and the server (observed).
- **Claude Code's sandbox,** its isolation of shell commands, runs on macOS, Linux and WSL2 (the Linux that runs inside Windows), not on native Windows. On Linux it uses `bubblewrap` and `socat`, and a command runs in a network of its own. When it cannot start, commands run without it, unless `failIfUnavailable` is set. By default it lets commands read the whole disk. It does not cover the `Read`, `Edit`, `Write` and `WebFetch` tools, which follow permission rules, nor the MCP servers. Its page does not describe print mode (`-p`) (read, summarized). The author's machine has WSL2 with Ubuntu (observed).
- **Credentials.** A long-lived token from `claude setup-token` authenticates with the subscription. `--bare`, the minimal mode, does not read it and needs an API key, and the documentation says it "will become the default for `-p` in a future release" (read). In `-p`, an `ANTHROPIC_API_KEY` that is present wins over the token (read). `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` removes credentials from the environment of shell commands and MCP servers, recognized by name or by the shape of the value; the page does not name the token's variable (read, summarized).
- **Versions.** On npm, the `stable` tag is Claude Code 2.1.332, published on 2026-11-24, and `latest` is 2.1.337, of 2026-12-04, too recent for the repository's minimum age of 7 days (observed). The package's install script copies the native binary from a platform package over a placeholder; the repository runs no install script, so the placeholder would stay (read; inferred).
- **Background commands.** A `-p` run waits after its answer for a background command that the main conversation started, such as a development server, until the command ends or reaches its limit, 10 minutes when the prompt is passed as text (read).
- **Model and cost.** Claude Code's default model is Claude Opus 5.5 at medium effort (read, summarized). Per million tokens, Opus 5.5 costs 4 USD of input and 20 of output, and Claude Sonnet 5.5 half that (read). The only measured costs are rea-lab's, with Sonnet 5.5 at medium effort, in tasks that read and did not build: a mean of 0.21 to 0.83 USD of list-price equivalent per run over four studies, a 90th percentile of wall time of 77 to 857 s, a longest run of 1,800 s (its time cap, once) and a costliest of 4.60 USD (observed).
- **The third-party server** of C, `mcp-accessibility-scanner` 6.0.0, brings about 40 general browser tools besides its accessibility checks, among them one that opens any URL and one that runs JavaScript in the page. It opens any site unless its configuration lists the allowed origins (read, summarized).
- **The served app.** The hidden suite and `verify` audit the app's production build, served by `scripts/static-server.ts`. An audit of the development server (`ng serve`) has not been tried (ADR 0010).

## Options considered

1. **Where a run is isolated:**
   - on native Windows, as rea-lab: a fresh folder, an empty configuration, a filtered environment, permission rules and a check of every path and command afterwards; proven, but the agent's `node` processes reach the network and the whole disk, so a leak can only be detected;
   - in WSL2, with Claude Code's sandbox for the agent's commands and the layers of rea-lab on top: closes the network and the disk to those commands; the runs move to Linux, where no time has been measured, and Ubuntu needs `bubblewrap`, `socat` and Chromium's libraries;
   - in a container per run, with network only to Anthropic's API through a proxy: the tightest, and the most to build and keep: the agent, the browser and the servers inside, and the proxy.
2. **The agent's tools:**
   - Claude Code's default set: what a user gets, with web access, which breaks rule 4, subagents, which add cost and variation between runs, and `PowerShell` on Windows;
   - a fixed set for coding: `Read`, `Edit`, `Write`, `Glob`, `Grep`, `Bash` and `ToolSearch`, with only the app's scripts and read-only commands in `Bash`;
   - that set plus subagents: closer to everyday use, at more cost and variation between runs than the pilot can pay for;
   - that set plus, in A, a browser without accessibility checks: separates having a browser from having accessibility evidence, but changes the question that A answers.
3. **How Claude Code is called:**
   - `claude -p` with the subscription's token and without `--bare`, as rea-lab: the subscription, the author's choice, on a proven harness;
   - `claude --bare -p` with an API key: less configuration to isolate, but paid at list price, with a 5-minute cache instead of 1 hour, so its costs do not compare (read);
   - the Agent SDK instead of the command line: more control, and one more dependency with its own version.
4. **The version:** 2.1.296, rea-lab's, proven but two months old, not tried with this project's server, and older than the change to `-p` in 2.1.302, which starts a run without a permission mode in Manual mode (read); 2.1.332, the `stable` tag, old enough for the repository's rule; the newest version old enough when the adapter is written; or none pinned, which ADR 0002 rules out.
5. **The model and its effort:** Opus 5.5 at medium, Claude Code's default, at twice the cost and with no cost data of its own; Sonnet 5.5 at medium, rea-lab's model, the one with measured costs; Claude Haiku 5.5, far cheaper and less representative; Claude Fable 5.2, twice Opus's price, with a weekly limit of its own; or any of them at a higher effort, with more tokens.
6. **Limits per run:** rea-lab's 30 minutes and 5 USD with no cap on turns; tighter limits, which would cut B and C more, since a run with a server cost more in rea-lab; looser ones; or a cap on turns, whose cost varies a lot.
7. **The copy's dependencies:**
   - a link to the repository's `node_modules`, as `verify` does: the fastest, and it exposes the hidden suite;
   - an install of the app's dependencies alone, once per study and outside the repository, copied fresh for each run: no path back to the repository and nothing left by the previous run, at the cost of disk and copy time;
   - that install shared by a link, with writes denied and a hash after each run: no copy time, but any write there spoils a run;
   - `npm ci` for each run from npm's cache: the cleanest, a few minutes per run.
8. **Who serves the app:**
   - the harness, with `ng serve`: every change shows at once, it is untried with an audit, and it exposes Angular's debugging functions to any tool that runs JavaScript in the page;
   - the harness, with a production build in watch mode (`ng build --watch`, which rebuilds when a file changes) served by `scripts/static-server.ts`: the build that the grader audits, with a few seconds before a change shows;
   - the agent, when it wants: closest to real work, but a background server holds the run open, ports clash, and in A there is nothing to serve it to.

## Decision

### 1. Isolation: WSL2 with Claude Code's sandbox, on top of rea-lab's layers

The runs take place in WSL2, from a clone of the preregistration's tag on Linux's own disk, not on the Windows drive (`/mnt/c`). Each run has a folder of its own, which holds the work folder, where the agent works, its configuration folder and the run's files (its settings, its MCP configuration and its transcript).

- **The sandbox,** for every command the agent runs: on, with `failIfUnavailable: true`, `allowUnsandboxedCommands: false`, no allowed domain and `strictAllowlist`.
  - **Reads denied** in the home folder, which holds the clone and the benchmark's runs, and under `/mnt`.
  - **Reopened for reading:** the work folder; the folder of the run's configuration where Claude Code saves a tool result too large to return inline, so that the agent can read its own results (rea-lab opened it from its study 3); and the folder where C writes its reports.
  - **System folders stay readable,** so that Node, npm and the libraries of the build run. Node is installed outside the home folder, whose reads are denied.
- **Permission rules** limit `Read` to those same folders, and `Edit` and `Write` to the work folder, since the sandbox does not cover these tools. The run's settings, its MCP configuration and the rest of its configuration folder stay out of the agent's reach.
- **rea-lab's layers:** a fresh folder and an empty configuration folder per run, a filtered environment (section 3), `--strict-mcp-config`, a check of the session's `init` event against its condition, and a check, after each run, of every path and command in its transcript, with the flagged ones read by the author.
- **The servers run outside the sandbox,** as the sandbox leaves them, so each keeps the agent away from other sites with a limit of its own:
  - **B** opens only loopback URLs, written as `localhost` or `127.0.0.1` with a port ([ADR 0005](0005-url-policy.md));
  - **C** runs with `network.allowedOrigins` set to the app's origin alone, `http://127.0.0.1:<port>`. Without it, its browser tools would open any site, GitHub included, and the list holds only for a Chromium that the server launches itself (read, summarized), so C launches its own, the same Chromium Headless Shell as B.
- **The fallback.** If the probe before the pilot shows that the sandbox does not hold in `-p`, the runs move to native Windows with rea-lab's layers, and the report states the limit: the isolation is then checked afterwards, not enforced.

**Why.** Rule 4 asks to keep the agent from reading the hidden tests, not only to notice it. With an agent that runs `node`, only an isolation at the operating system's level does that, and on this machine that means WSL2.

**A close choice.** Native Windows is proven and needs nothing new, but it would leave the repository's clone, on the same disk, within the agent's reach.

### 2. The agent's tools, the same in every condition

- **Tools:** `--tools "Read,Edit,Write,Glob,Grep,Bash,ToolSearch"`, with `--permission-mode dontAsk`, which denies without asking anything that no rule allows. `ToolSearch`, which loads deferred MCP tools, is there in A as well, so that the set is the same.
- **In `Bash`:** the app's scripts (`npm run build`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run ci`) and `npx ng` with `build`, `test` and `lint`; read-only commands run without a rule. `npm run start`, `npm install`, `git`, `curl` and the rest are denied.
- **`Edit` and `Write`** inside the work folder, but not in its `node_modules`.
- **B and C** add their server and nothing else.

**Why.** It is what a fix needs, and closes the web, the most direct path to the public hidden tests. The pilot counts the denials by condition, and a harmless command denied in more than one task is allowed before the preregistration: in rea-lab, one denied command made an agent give up (read).

### 3. Claude Code 2.1.332, called with `claude -p`

**The version.** Claude Code 2.1.332, an exact development dependency of `bench`, with the platform package of the system that runs the study. The harness starts that package's binary, since the install script does not run; `@anthropic-ai/claude-code` is on the allowlist of install scripts only so that it can be locked, with the author's approval. The harness records the version in every run and refuses another, and `DISABLE_AUTOUPDATER=1` keeps it from updating itself. The version changes only before the pilot, and only for a fault that blocks the adapter, to the next `stable` version old enough.

**The call:** `claude --print --output-format stream-json --verbose --no-session-persistence --setting-sources user --settings <run>/settings.json --strict-mcp-config --mcp-config <run>/mcp.json --model claude-sonnet-5-5 --effort medium --tools <section 2> --permission-mode dontAsk --max-budget-usd <section 5>`, with the prompt on standard input. The run's settings file holds the permission rules, `defaultMode: dontAsk`, `autoMemoryEnabled: false` and the sandbox.

**The environment.** The harness passes only a short list of the inherited variables (the search path, the home folder, the language, the terminal, the temporary folder and what Windows needs to start a process), stricter than rea-lab, which dropped those that start with `CLAUDE`, `ANTHROPIC_`, `MCP_`, `OTEL_`, `DISABLE_`, `ENABLE_`, `FORCE_` or `MAX_` and the shell's timeouts; then it sets:

- `CLAUDE_CONFIG_DIR`, an empty folder of the run, and `CLAUDE_CODE_OAUTH_TOKEN`, for the child process only;
- `DISABLE_AUTOUPDATER=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, as rea-lab;
- `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, so that neither the agent's commands nor the servers see the token;
- `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` (section 5);
- `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, so that no instruction file or memory reaches a run;
- `ENABLE_TOOL_SEARCH=true`, the same for B and C: MCP tools are deferred, as in a default installation.

**What the adapter reads,** from the stream of events, with rea-lab's tolerant reader: what the session loaded (its tools, servers and their status), the models that answered, the turns, the cost and its breakdown by model, the denials, why the session ended, the retries of the API and the subscription's use that Claude Code reports in each run. The token is never written; transcripts pass `npm run check:repo` before they are published. The adapter's tests use a fake Claude Code, as rea-lab's do, with no network. A mode with an API key stays ready, by the author's choice, with the key for the child alone and never together with the token; its costs are reported apart.

**Why.** It is the subscription that the author chose and the harness that rea-lab proved; `--bare` would need an API key, with other costs and another cache. A pinned version matters more than usual, since the default of `-p` is due to change.

### 4. Claude Sonnet 5.5 at medium effort

The agent runs `claude-sonnet-5-5`, named by its full id rather than an alias, at `--effort medium`, the default effort of Claude Code, with no fallback model. The harness drops `CLAUDE_CODE_EFFORT_LEVEL` and `ANTHROPIC_MODEL`, which would override the flags, and records the models that answered each run. The run's settings set `switchModelsOnFlag: true`, so that a request that a safeguard flags is answered by another model rather than refused; such a run is marked, and the preregistration says how it counts.

**Why.** The study's size ([ADR 0011](0011-seeding-defects-as-patches.md), decision 1) rests on the only costs measured, Sonnet 5.5's, and Opus 5.5 would double them. Choosing the model now avoids a second pilot, since the pilot's rates depend on the model.

**A close choice.** Opus 5.5 is the default, what a user who changes nothing gets, and choosing it would take one choice away from the author. The report states that the study used the cheaper model; a later version of the benchmark can repeat it with Opus.

### 5. Limits per run

- **30 minutes of wall time and 5 USD of list-price equivalent,** with no cap on turns, the same in the three conditions. The time does not count the copy's preparation or the grading. At the time limit, the harness ends the whole process tree, the servers and the browser included.
- **No background tasks** (section 3), so that nothing holds a run open after its answer.
- **A run that reaches a limit** counts as not fixed, keeps its cost, and is reported by condition.
- **The pilot can raise them:** if any pilot run reaches a limit, or the 95th percentile of time or cost of the costliest condition passes a third of a limit, that limit doubles before the preregistration.

**Why.** rea-lab's limits almost never cut a run and stop one that runs away. Tighter ones would cut B and C, which spend more, more often than A.

### 6. The agent's copy and its dependencies

- **Where:** in the benchmark's home folder on Linux's disk, outside the repository's clone and outside any folder that holds the ground truth.
- **How:** the patch is applied to an intermediate copy with the repository's layout, and the work folder gets only the app's files, at its root, under a neutral name, so that its path does not say "fixtures". It carries what ADR 0011 (decision 10) allows; before the agent starts, the harness compares the copy's digest, a hash of its files, with the expected one instead of building it.
- **Dependencies:** the app's dependencies alone, installed once per study outside the repository at the versions of the root's lockfile, without install scripts, and copied fresh into each run while the previous run works. The implementation picks how the install keeps the root's versions (a lockfile of the app's own, derived from the root's and checked in CI, or the root's install limited to the app), and measures the copy time; if the copy cannot overlap with the previous run, each run gets `npm ci` from npm's cache instead.

**Why.** No path in the copy leads back to the repository, and every run starts the same whatever the one before it did.

**The hidden suite stays in `fixtures/shop-e2e`,** its provisional place until this record. With no link from the copy to the repository and the sandbox's reads denied in the home folder, the agent cannot reach it there; the grader runs it from outside the copy (ADR 0015, to come).

### 7. The served app

The harness builds the copy's app for production in watch mode, with its output outside the work folder, and serves it with `scripts/static-server.ts` on a free port of `127.0.0.1`, before the agent starts and until it ends. The statement gives the URL in the three conditions.

**Why.** What the agent audits is what the grader audits, and no condition sees debugging functions that production does not have.

**The pilot checks it:** if a change takes more than 30 s to show at the 95th percentile, `ng serve` is tried on the eight pilot defects before the preregistration, with its findings compared with the production build's.

### 8. The probe, before the pilot

One trivial session per condition, with no defect, checks before any real run that:

- each session loads only its condition's tools and servers, with the servers connected;
- what the agent needs works inside the sandbox: the allowed scripts build, test and lint the copy, each server audits the served app from outside the sandbox, and the agent reads the folders reopened for it;
- what it must not do fails: a command that tries the network, or reads in the home folder or under `/mnt`; and a session does not start without its sandbox;
- the token is in neither the agent's environment nor a server's;
- `Glob` and `Grep` load on Linux, where they are not in Claude Code's default set (read);
- a tool's structured content reaches the model, as it did with Claude Code 2.1.329 in a trial while the server was designed.

A failure is fixed before the pilot, so that a broken sandbox is never counted as an agent that did not fix the defect; a sandbox that does not hold sends the runs to Windows (section 1).

### 9. Three fixed sentences in the statement

This record amends decision 7 of [ADR 0011](0011-seeding-defects-as-patches.md), which fixed the statement as one sentence that names the page. The harness adds three fixed sentences to it:

- the URL of the served app (section 7);
- that nobody will answer questions during the run, which in rea-lab stopped runs from ending on a question;
- `Fix it in the app's source.`, since the statement of ADR 0011 reports a problem and asks for nothing, and an agent in print mode could describe the problem and stop.

The statement stays the same in every run but for the route and the port of the URL, and the same in the three conditions; it names no server and no tool. The first two sentences are worded with the conditions, and the three are published with the preregistration.

### Left to other records

What counts as an infrastructure failure and when a run is repeated, the grader, and the runner go in ADR 0015, still to be written. The study's lock, the hashes of what the preregistration freezes (among them the Claude Code binary and the browser), goes in ADR 0016, with B built from the preregistration's tag and C pinned to its version. The rest of C's settings are written with the conditions.

## Consequences

- **The study runs on Linux.** The defects were written and verified on Windows; CI verifies them on Ubuntu in every pull request, and on Windows only for information. Times measured on Windows, such as the 32 s that grading a task took, do not carry over, and the pilot measures them again.
- **The author prepares Ubuntu:** `bubblewrap`, `socat` and Chromium's libraries, with administrator rights, and Node and the clone of the tag on Linux's disk.
- **The isolation has a known gap:** the MCP servers run outside the sandbox, so they are only as tight as their own limits on what they open.
- **The result describes Sonnet 5.5,** not Claude Code's default model, and a fixed set of tools without the web or subagents; the report states both.
- **Copies cost disk and time:** a fresh `node_modules` per run, prepared while the previous run works.
- **The statement of ADR 0011 gains three sentences,** the same in every task and condition, and they are frozen with it. ADR 0011's `Status` names this record as amending its decision 7.
- **A slow rebuild can mislead an agent** that audits before the build ends. It affects B and C, which can audit, and not A; the pilot measures the delay.
- **Pinning Claude Code** means the study keeps the behavior of 2.1.332 even when later versions change the default of `-p`, and that a fault found after the pilot cannot be fixed by upgrading.
