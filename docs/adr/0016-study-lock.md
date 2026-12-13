# 0016. The study lock and the preregistration check

- **Status:** Accepted
- **Decided:** 2026-12-13

## Context

[ADR 0002](0002-methodology.md) (rule 1) asks the harness, the code that runs the agent and grades its work, to refuse a study run when the study's preregistration is not in `main` on GitHub, or when its tasks, prompts, grader, tool contract or pinned versions have changed since; and to start the runs from a clean checkout of the tag `prereg/study-N`. Its rule 5 lets a pilot run before the preregistration, with pilot defects only and its runs marked as such. This record fixes how the harness checks both, which inputs a lock file freezes (a list of their hashes, committed with the preregistration), and how the two servers of the study, B (this project's) and C (a third-party one), are pinned. The isolation and the adapter are [ADR 0014](0014-run-isolation-and-agent-adapter.md)'s, and the grader and the runner, [ADR 0015](0015-grader-infrastructure-failures-and-runner.md)'s.

The facts below were checked on 2026-12-08. Each says whether it was observed, read or inferred.

- **Part of the inputs is already hashed** (read). `fixtures/defects/ground-truth.json` holds the SHA-256 of each defect's patch and own test, and of the 17 files that the hidden suite reads: its 16 files and the static server it imports.
- **rea-lab's harness,** from an earlier benchmark by the same author, writes a study file with the Claude Code version, the model, the effort, the version of its server, the task set and a hash of the set's answers, and refuses to resume a study when any of them differs (read). It does not check the preregistration on GitHub (read).
- **Some inputs are not in git** (read; inferred):
  - the Claude Code binary, which comes from an npm package;
  - the Chromium Headless Shell, which `playwright-core` downloads from Playwright's servers;
  - the binary of `re2`, a dependency of C, which its install script downloads or builds, and which the repository does not run by default;
  - the install of the app's dependencies that the agent's copies use, which lives outside the repository (ADR 0014);
  - Node, installed outside the repository.

  The lockfile pins each npm package and the hash of its archive, but not what ends up on disk after the install, nor the two downloads outside npm.

- **B on npm is behind.** `wcag-evidence-mcp` 0.1.0 does not hold the changes made since: the window of 1280 by 800 CSS pixels, the amendments of [ADR 0012](0012-keyboard-checks-amended.md) and the fix of [ADR 0013](0013-focus-not-obscured-edges.md), which counts an element as partly obscured, not entirely hidden, when only a thin strip of it shows (read).
- **C,** `mcp-accessibility-scanner` 6.0.0, was published on 2026-11-29 under the MIT license, and pins `axe-core` 4.14.0 and Playwright 1.65.1, the versions of this repository (observed). It depends on `re2` (above); C does not start without it: it loads `re2` at start (observed on 2026-12-09).

## Options considered

1. **What the harness checks before a study run:**
   - the tag alone: a clean checkout whose commit is the one that `prereg/study-1` names on GitHub; it covers the whole repository and nothing outside git;
   - a file of hashes alone, as rea-lab's: it covers what it lists, also outside git, and misses a change to a file it does not list;
   - both.
2. **Which B runs:**
   - the 0.1.0 on npm: what a reader can install, without the changes since;
   - a new version, published to npm from the tag's commit before the study: the same server a reader can install, at the cost of a release before the study;
   - the server built from the tag's clean checkout: exactly the preregistered code, unpublished unless released separately.
3. **How C is installed:**
   - an exact dependency of `bench` in the root's lockfile: the lockfile age check and the archive's hash apply, as to every dependency;
   - a folder of its own, outside the repository, with its own lockfile: none of the repository's checks apply;
   - its Docker image: brings its own Chromium, not B's.

## Decision

### 1. The tag and a lock file, both checked when a study starts or resumes

Before the first run of a study, and again whenever it resumes, the harness refuses to start unless:

- **the checkout is clean:** it is the root of a git work tree, with no change; no untracked file, judged by the `.gitignore` files that git tracks alone, so that an untracked one cannot hide a file; and no file that git is told to skip (`skip-worktree` or `assume-unchanged`);
- **its commit is the tag's:** `origin` is the project's repository on GitHub, `HEAD` is the commit that `prereg/study-1` names there, and that commit is in `origin/main`, both read from GitHub at start;
- **the lock file matches.** Committed with the preregistration, it lists the inputs in git by the id of their object in the commit, and the rest by their SHA-256:
  - `ground-truth.json`, which already covers the patches, the own tests and the hidden suite;
  - the folders of the defects, of the app (`fixtures/shop`) and of the hidden suite (`fixtures/shop-e2e`);
  - the harness's code, `bench/src`: the statement's template, with its three fixed sentences (ADR 0014, section 9), the conditions, the run settings, the grader and the runner; the runner's command, `bench/scripts/study.ts`; and the two files of `scripts` that the harness imports, the static server and the lookup of the pinned browser;
  - the study's settings file, `bench/study/study-1.json`: the seed, the repetitions, the caps, the retries and the stops;
  - B's source with its tool contract, `packages/wcag-evidence-mcp`;
  - the manifests, `package.json` and `bench/package.json`, the lockfile and `.npmrc`;
  - outside git, computed again at start: the Claude Code binary, with its version; the Chromium Headless Shell; C's installed package, with the binary of `re2` if there is one; and the install of the app's dependencies for the copies;
  - and, as plain values, Node's version, the model's id and the effort.

A mismatch stops the harness and names what differs. Every run records the hash of the lock file.

**Why.** The tag covers every file in git, and the lock what lies outside it; neither covers both. The lock also lets a reader check a published run against a clone of the tag without the history.

### 2. B is built from the tag

The harness runs B from the clean checkout of the tag, after `npm ci` and `npm run build`; its tool contract is in the lock. The report says that B is a version not published to npm when the study runs, unless the author publishes it from the same commit before.

**Why.** The study measures the preregistered server, with the window and the keyboard checks against which the defects' strata were checked, not the 0.1.0.

### 3. C is pinned in the root's lockfile

- **C is an exact development dependency of `bench`,** at 6.0.0, so that the lockfile age check and the archive's hash apply to it.
- **`re2` is on the allowlist of install scripts** (`scripts/repo-checks.install.ts`), with the author's approval: it lets the package be locked, and npm still skips its script.
- **Its script runs once and by hand in each install that runs C** (`npm rebuild re2 --ignore-scripts=false`), with a separate approval of the author, since it downloads a binary from outside npm. The lock hashes that binary.
- **One dependency of C is raised:** `ws`, which C pins at 8.22.0, runs at 8.23.0 through an override in the root's `package.json`, inside C alone, to close a published advisory; the report says so.
- **C uses B's browser,** the Chromium Headless Shell that the repository pins, and the origins that ADR 0014 (section 1) allows.

**Why.** C gets the same checks as every other dependency, and a difference between B and C does not come from the browser.

### 4. The pilot mode

The pilot mode skips the check of the preregistration and nothing else. It accepts only the defects of kind `pilot` in `ground-truth.json` and refuses the study's, marks every run as a pilot run, and writes the same hashes to a pilot lock file, with which it refuses to resume a pilot whose inputs changed.

**Why.** It is what ADR 0002 (rule 5) allows a pilot, and a pilot that resumes with other inputs would mix two pilots.

## Consequences

- **A change after the tag** means a new preregistration or a deviation written in the report (ADR 0002). A fault of the harness found during the study stops it.
- **The binaries' hashes tie the lock to one platform,** Linux in WSL2 (ADR 0014): a reader can recompute the rest of the lock from a clone of the tag and the pinned versions, and the binaries' hashes only on the same platform. If the study moves to Windows, the lock is written there, before the tag.
- **The check needs network** at start, to read the tag on GitHub.
- **A reader builds B from source** unless the author releases it from the tag's commit.
- **C may carry a binary from outside npm,** `re2`'s, recorded by its hash.
- **The lock prevents a study run by mistake,** not a run outside the harness, as ADR 0002 already states.
