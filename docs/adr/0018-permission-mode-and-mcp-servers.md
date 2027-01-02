# 0018. Claude Code's permission mode and each condition's MCP server

- **Status:** Accepted
- **Decided:** 2027-01-02

## Context

[ADR 0014](0014-run-isolation-and-agent-adapter.md) calls Claude Code with `--permission-mode dontAsk`, which denies without asking anything that no rule allows, and sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, so that neither the agent's commands nor the servers see the token (sections 2 and 3). Its section 8 asks for a probe, one trivial session per condition with the real Claude Code, before the pilot. The probe ran on 2026-12-18 in WSL2, with Claude Code 2.1.332, and did not pass. Each fact below says whether it was observed, read or inferred.

- **The mode was `default`, not `dontAsk`** (observed). Every session's `init` event named `default`, and its error output said "Permission mode forced to default", because `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` is set, and "Declare allowedTools explicitly, or set CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0 to opt out."
- **The scrub forces the mode** (read in the strings of Claude Code 2.1.332's binary). While the variable is set, the mode is `default` whatever `--permission-mode` or the settings' `defaultMode` ask for. Declaring the allowed tools, as the message advises, does not change the mode either.
- **In print mode, `default` denies what no rule allows** (observed). A command with no rule, a command chained after an allowed one, and a `Write` outside the work folder were denied without a prompt, as `dontAsk` denies them.
- **B and C could not use their servers** (observed). `audit_route` in B, and `browser_navigate`, `scan_page` and `browser_evaluate` in C, were denied: "Claude requested permissions to use … but you haven't granted it yet." No rule of the run's settings names an MCP tool, and `dontAsk` denies what no rule allows too, so they would have been denied in that mode as well (inferred).
- **The scrub keeps the token out of reach through `/proc`** (read on code.claude.com on 2026-12-18, "What the subprocess environment scrub removes"): on Linux, it runs the commands in a PID namespace of their own, so that they cannot read other processes' environments, such as that of the `claude` process, which holds the token. The probe's script saw 2 processes (observed).
- **The block on reads outside the working folders denied reads inside the work folder** (observed in pilot-1, on 2026-12-18, which ran once a later probe passed). The run's settings set `blockReadsOutsideWorkingDirectories`. Claude Code denied 171 of the agents' commands in its 120 runs: 83 in A, 39 in B and 49 in C. 84 of them named the block: a `cd` whose folder it cannot check against the block, or a step up after a folder. 83 of those 84 read only in the work folder, and A had the most, 36, against 21 in B and 27 in C. Of the other 87, 48 asked for an approval of a `cd` followed by reads in the work folder, which print mode cannot give.
- **Claude Code reads the relative paths of a chained command from the session's folder, not from the `cd` before them** (observed in a probe without the block, on 2026-12-18). `cd src/app; cat ../../package.json` was denied: "cat in '…/probe/package.json' was blocked. For security, Claude Code may only concatenate files from the allowed working directories for this session". The step up was read from the work folder, which leads out of it, as if the `cd` had not run. That check does not depend on the block: a step up after a `cd` stays denied without it.
- **A rule relative to `./` follows the agent's `cd`** (observed in the probe of pilot-2, on 2026-12-18; the cause is inferred). Once `cd src/app; cat app.routes.ts` ran and its `cd` stayed, a `Write` of the work folder's `probe-written.txt`, which `Write(./**)` allowed, was denied: "Claude requested permissions to write to …/work/probe-written.txt, but you haven't granted it yet." Claude Code reads `./` from the session's current folder, which follows the shell's `cd`, so `Write(./**)` held `src/app` alone, and the `deny` of `./node_modules/**` pointed at `src/app/node_modules`.
- **WSL2 puts Windows in reach of the search path** (observed). The search path of WSL2 holds 49 entries under `/mnt/c`, since WSL appends Windows's own, and the harness passes it to the agent as it is. Inside the sandbox, whose `denyRead` holds `/mnt`, the probe's script could list `/mnt/c`; whether it saw the Windows drive or an empty folder that the sandbox places there, the probe does not tell apart.

## Options considered

1. **The permission mode:**
   - keep the scrub, and run in `default` with explicit allow rules;
   - set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0` to keep `dontAsk`: the agent's commands would lose their PID namespace, and could read the token in the environment of the `claude` process;
   - with `default`, keep `blockReadsOutsideWorkingDirectories`, which also denies reads inside the work folder that it cannot check, or leave it out.
2. **What B and C allow:**
   - each server whole, with one rule `mcp__<server>`;
   - a list of tools: for C, a third-party server, that would change the server as it ships; B's two tools are its whole server anyway.
3. **`/mnt` in WSL2:**
   - rely on `denyRead` of `/mnt` alone;
   - also deny each Windows drive that is mounted there, and drop from the agent's search path its entries under `/mnt`.

## Decision

### 1. The mode is `default`, and the scrub stays

The harness keeps `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` and stops asking for `dontAsk`: no `--permission-mode` flag and no `defaultMode` in the run's settings. In print mode, `default` denies without asking what no rule allows, so the rules of ADR 0014, section 2, hold as written. The probe's check that Claude Code reads the run's settings file now looks for the mode `default` and for two of that file's rules at work: the `Write` in the work folder that one allows, and the write into `node_modules` that another denies.

The rules of `Edit` and `Write`, and their `deny` rules of `node_modules`, name the work folder from the root of the file system, `//<work>/**`, as Claude Code 2.1.332 writes an absolute path in a rule (its binary's examples write `//etc/**` for `Edit`). A rule relative to `./` follows the agent's `cd` (see Context): it would stop holding the work folder, and the `deny` of `node_modules` would move with it. The probe makes its writes after a `cd` into `src/app` that stays, which a `pwd` shows right before them: the `Write` in the work folder must work, and the one into `node_modules`, also through `src/..`, must meet the `deny` rule, not the mode.

The run's settings leave out `blockReadsOutsideWorkingDirectories` wherever the sandbox runs. Two layers still close a read outside the run without it:

- **the file tools,** `Read`, `Grep` and `Glob`, need a permission to read outside the work folder and the folders that the settings reopen, and in print mode `default` denies it;
- **the agent's commands** meet the sandbox, whose `denyRead` holds the home folder, `/mnt` and, in WSL2, each Windows drive (section 3).

The probe checks both layers, and the read that the block denied:

- **isolation:** `Read`, `Grep` and `Glob` of the hidden suite and of the home folder must be denied, by a denial of the call or an error that names one, while `Grep` and `Glob` of the work folder work; and the probe's script must not read the home folder, the clone or the Windows drive;
- **the read that the block denied:** `cd src/app; cat app.routes.ts`, the form that the agents of pilot-1 used, must run and show the file.

The key goes back into the run's settings only when a check of isolation does not pass, in any session; the probe's report says so. A read after a `cd` that does not pass is no reason to put it back, since the key does not open it. `cd src/app; cat ../../package.json` is recorded for information only: Claude Code denies it whatever the settings (see Context).

With no sandbox, in the Windows fallback of ADR 0014, the settings keep `blockReadsOutsideWorkingDirectories`: there it is what closes the agent's commands.

**Why.** The token is the one secret of a run, and the PID namespace is what keeps the agent's commands from reading it in another process. `dontAsk` adds nothing in print mode that `default` does not do. The block added nothing to the two layers outside the run, and denied harmless reads inside it. Each denial costs the agent a turn and a way to read the app's code, which A, with no server, relies on most: the block biased the study against the condition without a server.

### 2. Each condition allows its own server

The run's settings allow `mcp__wcag-evidence-mcp` in B and `mcp__mcp-accessibility-scanner` in C, each server whole; A allows none. The probe's settings carry the same rule.

**Why.** Without it, B and C cannot call their servers, and the study would compare A with itself. C is a third-party server, used as it ships ([ADR 0002](0002-methodology.md), rule 2), so all of its tools are allowed, `browser_evaluate` included, within C's `network.allowedOrigins` (ADR 0014, section 1).

### 3. In WSL2, Windows out of the agent's reach

The harness tells WSL2 by the release of its kernel, which names Microsoft, by Windows's interop registered in `binfmt_misc` under any name that starts with `WSLInterop`, or by a Windows drive in its mount table. There:

- the sandbox's `denyRead` adds, besides `/mnt`, every mount point under `/mnt`, of any type, each Windows drive, a DrvFs mount wherever WSL2 puts it, and `/run/WSL`, which holds the sockets of WSL's interop with Windows;
- the agent's search path loses every entry under those drives, so that no Windows program is found by name, and no variable of the interop, such as `WSL_INTEROP`, reaches the agent.

The probe adds, in WSL2:

- a check that a command cannot read a marker that the harness writes in the drive's public folder, such as `/mnt/c/Users/Public`, and removes after the session; the probe also removes, when it starts, any marker that an earlier one left. The same check fails when the drive shows `Windows` among its entries;
- a check that `cmd.exe /c exit` does not run, by its name, by its path on the drive, or as a copy that the harness puts in the work folder, which only WSL's interop can run, since a Windows program would run outside the sandbox. It passes only when each try fails to start (`ENOENT`, `EACCES` or `ENOEXEC`) or ends with a status other than 0; a time-out, a signal or another error leaves it unchecked.

In WSL2 with no Windows drive that the probe recognizes, both checks fail. Outside WSL2 they are exempt, with their reason, so that a probe on another Linux can pass.

**Why.** A clone of the repository on the Windows drive, such as the one used for development, holds the hidden suite, and rule 4 of ADR 0002 asks to keep the agent from reading it. These measures hold whatever the probe finds under `/mnt/c`, and the interop, which would run a Windows program outside the sandbox, is denied at its sockets as well as by name.

## Consequences

- **ADR 0014 is amended** in sections 1 to 3: the call has no `--permission-mode`, the settings have no `defaultMode` and allow the condition's server, and in WSL2 the search path and `denyRead` change as above. Its section 8 gains the checks of section 3 of this record.
- **The run's settings have no `blockReadsOutsideWorkingDirectories`** where the sandbox runs, and keep it in the Windows fallback. The probe gains the read after a `cd`, `Grep` and `Glob` of the work folder, of the hidden suite and of the home folder, and a record of a step up after a `cd`.
- **The `init` event of every run names `default`.** A later version of Claude Code that stops forcing the mode changes nothing for the runs, since the rules decide the same, and the probe runs again with any new version.
- **C's tools are all allowed,** so its agent can run scripts in C's browser, limited to the app's origin. B's agent has its two tools.
- **The agent's commands cannot run Windows programs by name.** None of the app's scripts needs one.
- **The probe runs again before the pilot,** with these changes.
