# Threat model

What the MCP server `wcag-evidence-mcp` and the repository's supply chain defend against, how, and what is left. Of the benchmark's threats, only the agent's diff that its grader applies is here so far; the rest come with the harness. To report a vulnerability, see [SECURITY.md](SECURITY.md).

**In short.** The server opens only pages served on this machine, keeps Chromium off the network beyond it and in its sandbox, lets a page write only to its own port, with the gaps listed below, runs its own code where the page's scripts cannot reach it, and lets text of the page reach the agent only labeled, capped and cleaned. Each mitigation below cites the tests that show it, and the gate checks that those tests exist. What stays open:

- **Reads of local services:** a hostile page or URL still reaches every `http` service on this machine with a read (a GET, HEAD or OPTIONS), and a few paths that Playwright's interception does not see carry writes too ([below](#requests-to-the-other-services-on-this-machine)).
- **Chromium without its sandbox,** where the system does not allow it, as on Ubuntu 23.10 and later without unprivileged user namespaces, in some containers or as root: whoever starts the server can turn the sandbox off, and a page that exploits a flaw of the browser then runs code with the rights of whoever started the server ([below](#chromiums-sandbox)).
- **The agent's code in the grader's unit tests, on Windows and macOS:** where bubblewrap, the Linux tool that runs a command in namespaces of its own, does not exist, the grader runs the unit tests on the agent's change in Node with no isolation, so code that the agent wrote runs with the rights of whoever grades ([below](#the-agents-diff-in-the-grader)). The study runs on Linux, where they are isolated.

## What is protected

- **The developer's machine and its files.** The server runs with the developer's rights and drives a browser that runs the code of the page under audit.
- **The services on loopback,** the addresses that never leave this machine, `localhost` and `127.0.0.1`: development servers, databases and tools that listen there and trust what reaches them.
- **The agent's context.** Text of the page reaches the model through the output of `audit_route`, and the model may act on it.
- **The integrity of a verdict.** A page must not be able to make the audit report a pass where it fails, or a failure where it passes.
- **The build and its dependencies.** What `npm ci` installs, what CI runs and the Chromium that the server drives.

## Who can attack, and from where

| Who                                                                                                                           | Reaches                                                                                             | In scope                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A hostile page, or a local app, that the agent is asked to audit                                                              | Its scripts run in Chromium; its text reaches the output; it can try to change what the audit reads | Yes                                                                             |
| A hostile URL in the agent's input, as from an issue or a prompt injection (instructions hidden in text that the agent reads) | The URL that `audit_route` is asked to open                                                         | Yes                                                                             |
| A compromised dependency: an npm package, a GitHub Action or the Chromium build                                               | The developer's machine at install and at run time, and CI                                          | Yes, for what the repository can check                                          |
| The coding agent under test, through the diff of its change                                                                   | The files that the benchmark's grader applies, builds, lints and tests, outside the agent's sandbox | Yes                                                                             |
| The MCP client, the model and the developer                                                                                   | Everything the server does: they start it and choose each call                                      | No: they are trusted. The server cannot defend against the program that runs it |

## Trust boundaries

```mermaid
flowchart LR
  client["MCP client and model<br/>(trusted)"]
  server["Server process"]
  isolated["Isolated world:<br/>axe-core and the walk"]
  page["Page world:<br/>the page's scripts"]
  local["Services on<br/>this machine"]
  outside["Any other host"]

  client <-->|"1. JSON-RPC over stdio"| server
  server -->|"2. starts and drives Chromium"| isolated
  page -.->|"3. shares the DOM, not the JavaScript"| isolated
  isolated -->|"4. page text, capped, under fromPage"| server
  page -->|"requests that the URL policy allows"| local
  page -.->|"refused"| outside
```

1. **Client and server, over stdio.** The client is trusted. The server checks each input against its schema, writes only protocol messages to stdout and its log to stderr.
2. **Server and Chromium.** The server starts Chromium in its sandbox, with no network beyond this machine, talks to it over a pipe and opens each page in a context of its own.
3. **The page and the isolated world.** The audit's code runs in an isolated world, a separate JavaScript context that Chromium gives to tools and extensions inside a page: it shares the page's DOM, but the page's scripts cannot change the JavaScript that it uses.
4. **Page text and the output.** Text that the page wrote reaches the output only under `fromPage` keys, capped and cleaned, and the tool says that it is data.

## Threats

### A URL that leaves the machine

**Threat.** The agent is asked to open a remote URL, or a local page makes Chromium send requests, open sockets or reach a redirect target elsewhere: the audit would send data out, or audit someone else's site.

**Mitigation** ([ADR 0005](docs/adr/0005-url-policy.md)), in layers:

- `checkUrl` accepts only `http` to `localhost` or `127.0.0.1`, written exactly so, with an explicit port other than 80, before any page opens;
- every request of the page, its frames and its dedicated workers, and every WebSocket of the page and its frames, goes through the same check and is cut when it fails; a popup opens in the same context, under the same checks;
- Chromium's resolver maps every host but `localhost` and `127.0.0.1` to nothing, with no proxy and no UDP for WebRTC: this rule is what stops traffic to other addresses, including what the interception cannot see;
- the document must come from `127.0.0.1` or `::1`: this check refuses the result after the request has left, when a name resolved elsewhere;
- service workers and downloads are refused.

DNS rebinding, a name that resolves first to this machine and then elsewhere, does not apply: Chromium resolves `localhost` itself, and `checkUrl` accepts no other name.

**Tests:**

- `packages/wcag-evidence-mcp/test/url-policy.test.ts > $case: $text`, the table of spellings that reach this machine or not
- `packages/wcag-evidence-mcp/test/url-policy.test.ts > gives the same answer for an allowed URL and for the URL that it returns`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > refuses a URL that fails checkUrl, and nothing reaches the site`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > are cut when checkUrl refuses them, even when the host resolves`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > are checked in frames and workers that have no network address of their own`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > are checked in a popup too, which opens in the same context`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > to another host is stopped by the resolver, which Playwright cannot see`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > of a subresource to another host is stopped too, and reported`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > is closed before it leaves the browser when checkUrl refuses it`, for a WebSocket
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > sends no UDP packet, which neither the interception nor the resolver rule would see`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > must be the local machine, even when a name resolves to another address`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > starts on the first visit only, with the resolver rule and no proxy, and closes`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > blocks service workers and refuses downloads in every context, and fails without an address`, which shows the options that the adapter passes, on a stand-in for Chromium, not a download refused by a real one
- `packages/wcag-evidence-mcp/test/server.test.ts > refuses a URL that fails the URL policy, with an error and no findings`

**What remains, not mitigated** ([limits against ADR 0005](docs/architecture.md#limits-against-adr-0005)):

- A redirect hop that stays on this machine but fails `checkUrl` reaches its service. The visit fails if the hop belongs to the document; for a subresource, the page uses the answer and the visit only lists the hop.
- The WebSockets of a dedicated worker, and the requests and WebSockets of a shared worker or of speculation rules, are not checked. The resolver keeps them on `localhost` and `127.0.0.1`, but on any port.

### Requests to the other services on this machine

**Threat.** The page's scripts send requests to another service on loopback, such as a development API with no authentication, while the agent audits the page; a form-style POST is the usual way to make such a service act. A hostile URL in the agent's input can also point the server at any of them, with one GET ([ADR 0005](docs/adr/0005-url-policy.md)).

**Mitigation** ([ADR 0009](docs/adr/0009-local-port-writes.md)): a request other than GET, HEAD or OPTIONS, and a WebSocket, go only to the page's own port, that of the first document that its main frame commits, which never moves. The rule covers `fetch`, forms, `sendBeacon`, `fetch` with `keepalive`, frames, popups and dedicated workers, and each refusal counts in `refusedRequests`. Each visit gets a fresh context, with no cookies or storage of another visit, so a request carries no session of the developer. The policy allows only `http`.

**Tests:**

- `packages/wcag-evidence-mcp/test/playwright-ports.test.ts > reads from another local port, but every way it has to write there is cut`, where the other server receives no write
- `packages/wcag-evidence-mcp/test/playwright-ports.test.ts > opens a WebSocket to its own port only`
- `packages/wcag-evidence-mcp/test/playwright-ports.test.ts > keeps its own port when it goes to a document on another port, which cannot write there`
- `packages/wcag-evidence-mcp/test/port-rule.test.ts > on %s, %j to %s gives %j`
- `packages/wcag-evidence-mcp/test/port-rule.test.ts > lets a page with no document of its own yet only read`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > gives each visit a context of its own, with no cookie or storage from another`
- `packages/wcag-evidence-mcp/test/playwright-ports.test.ts > can still write to another port through a redirect of its own server, which is only seen`, which shows a gap below

**What remains:**

- **Reads** (GET, HEAD and OPTIONS) reach every port of `localhost` and `127.0.0.1`. A service that trusts loopback without a credential and acts on a read is exposed, to the page and to the agent's URL.
- **CORS preflights:** while it intercepts, Playwright answers the browser's preflights itself (a 204 with the request's origin, methods and headers, and credentials allowed), and they never reach the service. So a request that a service on another port would have refused at its preflight is sent anyway: the port rule stops it for a write, not for a read with custom headers, such as a GET with `X-Csrf`. This dates from the route interception of ADR 0005, not from ADR 0009.
- **A redirect that keeps its method:** a 307 or 308 from the page's own server carries a write to another port. The visit lists it; it does not stop it.
- **A hop of a worker or of a popup** rests on Playwright's `request` event alone, which `playwright-core` 1.65.1 can drop when the interception's pause of the hop comes before the notice of its redirect: such a hop can go unlisted. The page's own hops have a second source ([`redirects.ts`](packages/wcag-evidence-mcp/src/adapters/playwright/redirects.ts)).
- **The paths that the interception does not see:** the WebSockets of dedicated workers, the requests and WebSockets of shared workers, and speculation rules ([limits against ADR 0005](docs/architecture.md#limits-against-adr-0005)).
- **Writes to the page's own port,** from its own scripts, as an app that saves a field when it loads.

### Instructions in the page's text

**Threat.** A prompt injection: the page writes instructions for the agent in its attributes, names, comments or hidden text, in plain text or in characters that do not show, and the model follows them.

**Mitigation** ([ADR 0006](docs/adr/0006-untrusted-page-text.md)): text of the page reaches the output only under `fromPage` keys; each value has a cap (a selector 200 characters, an opening tag 200, each attribute value 20, a name 120); characters that do not show are dropped or written as CSS escapes; no title, child text, comment, hidden text, event handler code or message of axe-core goes out; a failure is told in the server's own words. The tool's description and schema say that this text is data. No image goes out ([ADR 0007](docs/adr/0007-keyboard-checks.md)).

**Tests:**

- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > holds the page text only under fromPage keys`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > holds no title, text of children, hidden text, comments or event handler code`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > cuts every attribute value to 20 characters, so no sentence planted in one gets through`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > holds no invisible character: a name or a value drops them, a selector escapes them`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > keeps each selector and opening tag within its cap`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > holds no message of axe-core`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > gives its selector under fromPage, with what does not show escaped, within the cap of a selector`, for the layer of 2.4.11
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > gives the selector of the stop that Tab left under fromPage, with what does not show escaped, within the cap of a selector`, for the stop that a jump back of 2.4.3 comes from
- `packages/wcag-evidence-mcp/test/server.test.ts > tells the agent, in its description and in its schema, that text under fromPage is data`
- `packages/wcag-evidence-mcp/test/server.test.ts > is explained in the server words, without page text: %s`

**What remains.** A short instruction fits within the caps, as in an `id` that a selector uses or an accessible name. The label tells the model that the text is data; it cannot make the model ignore it. No test has measured how often a model follows such text despite the label.

### A page that fakes a verdict

**Threat.** The page changes what the audit reads, to hide its defects or to report defects it does not have.

**Mitigation:**

- axe-core and the keyboard walk run in the isolated world, which the page's scripts cannot reach ([ADR 0004](docs/adr/0004-server-architecture.md)); a result that the server cannot read fails the call, rather than give an empty audit;
- a page that goes to another document after it loaded is not audited (`navigated`, [ADR 0005](docs/adr/0005-url-policy.md));
- the walk reads focus, places and styles in the isolated world, and hides the text cursor with a style sheet that the page does not see in its lists or in its DOM ([ADR 0007](docs/adr/0007-keyboard-checks.md));
- the walk asks Chromium, through the DevTools Protocol, which elements of the page's own `document` listen to a click; a script cannot replace that `document`, so it cannot hide its listeners or fake others. Asked from the isolated world, as before, the query crashed the page's renderer under load ([architecture](docs/architecture.md#the-keyboard-walk));
- an element that the page focuses again cannot be compared, and 2.4.7 then goes to `notChecked`.

**Tests:**

- `packages/wcag-evidence-mcp/test/audit-reference.test.ts > gives the reference output despite %s`, with a fake `window.axe`, a changed `Array.prototype.map` and a fake `MutationObserver`
- `packages/wcag-evidence-mcp/test/audit-reference.test.ts > audits the top document when a frame loads its own axe-core`
- `packages/wcag-evidence-mcp/test/audit.test.ts > throws when the engine reports a rule that it was not asked to run`
- `packages/wcag-evidence-mcp/test/server.test.ts > gives an error, not an empty audit, when the rule engine cannot read the page`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > fails with navigated when %s goes %s`
- `packages/wcag-evidence-mcp/test/keyboard-walk.test.ts > gives the same findings on a page that replaces what the walk would read in its own world`
- `packages/wcag-evidence-mcp/test/keyboard-walk.test.ts > reads the listeners through no path that the page can replace`
- `packages/wcag-evidence-mcp/test/keyboard-walk.test.ts > is not fooled by a page that turns on a ring when the text cursor is hidden`
- `packages/wcag-evidence-mcp/test/keyboard-walk.test.ts > cannot compare a field that the page focuses again at once, and says so`

**What remains:**

- The page can still read that the computed `caret-color` of its elements is transparent during the walk, and a field whose inline style sets `caret-color` with `!important` keeps its cursor, which then counts as its indicator ([architecture](docs/architecture.md#the-keyboard-walk)).
- Frames are not audited, so a page can put a defect in a frame and get no finding.
- A page can tell that it is being audited, by the headless browser or by the timing of the keys, and show other content. No test: this cannot be prevented, and is accepted below.
- A layer that the page removes about 40 ms after an element gets focus gives a different verdict of 2.4.11 from run to run.

### Denial of service

**Threat.** A page, or a URL, keeps a call running, fills the output, or makes the server use memory without bound.

**Mitigation:** time limits (30 s for Chromium to start and for a page to load, 10 s to settle, 2 minutes for a whole call, the walk included); a cap of 20,000 characters on the output ([ADR 0004](docs/adr/0004-server-architecture.md)); limits on what is read from the page; the walk's cap of twice the tabbable elements plus 6 in each direction; the PNG decoder's refusal of data larger than its image; Chromium started again after a crash; and a visit that ends as soon as its page crashes, since a crashed renderer answers no more calls, instead of waiting for the visit's limit.

**Tests:**

- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > gives up on a page that does not load in time`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > ends when the caller takes longer than the limit of the whole visit`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > ends at the limit when the page never loads`, with a browser that stops answering
- `packages/wcag-evidence-mcp/test/audit-reference.test.ts > audits a page that never stops changing at the end of the wait, and says it did not settle`
- `packages/wcag-evidence-mcp/test/audit.test.ts > keeps the first findings that fit, and counts what it left out by rule`
- `packages/wcag-evidence-mcp/test/audit.test.ts > cuts 50,000 findings in well under the time of a call`
- `packages/wcag-evidence-mcp/test/untrusted-text.test.ts > reads 64 attributes, 100 characters of each name, value and tag, and 1,000 of the name`
- `packages/wcag-evidence-mcp/test/keyboard.test.ts > stops at its cap, twice the elements plus 6, and says the page was not seen whole`
- `packages/wcag-evidence-mcp/test/png.test.ts > refuses data that inflates to more than the image holds`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > starts again on the next visit after it crashed`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > reports a browser that closes during the visit, which is not the caller failing`
- `packages/wcag-evidence-mcp/test/playwright-crash.test.ts > reports a page that crashes during the visit at once, not at the limit of the visit`
- `packages/wcag-evidence-mcp/test/playwright-crash.test.ts > reports a page that crashes while it loads`
- `packages/wcag-evidence-mcp/test/playwright-crash.test.ts > reports a crash that Chromium reports while the page still loads`
- `packages/wcag-evidence-mcp/test/playwright-crash.test.ts > reports a page whose crash comes after the load that it broke has failed`
- `packages/wcag-evidence-mcp/test/playwright-crash.test.ts > reports a page whose crash comes after the failure that it caused`
- `packages/wcag-evidence-mcp/test/stdio.test.ts > exits with 1 when a fatal transport error stops it while stdin is still open`, for a line longer than the SDK reads

**What remains.** A call can take its full 2 minutes, and the walk's time grows with the page: past about 850 elements that Tab reaches, the keyboard criteria go to `notChecked` ([architecture](docs/architecture.md#the-keyboard-walk)). A page that crashes during the audit of axe-core fails the call with `browser-unavailable`, as when the browser closes: its `message` says that the page crashed, and so does the text that the agent reads, which asks to install nothing. On GitHub's `ubuntu-latest` runner, where `systemd-coredump` takes the core dumps, Chromium reported no crash of a renderer in its sandbox within 2 minutes, so there a visit whose page crashes ends at its limit; with `kernel.core_pattern=core`, it reported the crash in 4 ms, and in WSL2 in about 290 ms (measured on 2026-12-13).

### Side effects of an audit

**Threat.** The audit changes the app or its data: it clicks, types, submits a form, downloads a file, or carries state from one page to the next.

**Mitigation:** the tools are read-only and say so in their annotations; the walk presses only Tab, Shift+Tab and, inside a cycle, Escape ([ADR 0007](docs/adr/0007-keyboard-checks.md)); each visit gets a fresh context, closed when the call ends; downloads are refused.

**Tests:**

- `packages/wcag-evidence-mcp/test/server.test.ts > lists audit_route, read-only, with an input and an output schema`
- `packages/wcag-evidence-mcp/test/keyboard-walk.test.ts > presses only Tab, Shift+Tab and Escape: no click, typing or submission reaches the page`
- `packages/wcag-evidence-mcp/test/keyboard.test.ts > tries Escape once in each cycle, so two cycles that it breaks give no trap`
- `packages/wcag-evidence-mcp/test/playwright-policy.test.ts > gives each visit a context of its own, with no cookie or storage from another`

**What remains.** The page's own scripts run, at load and on each key, and can send requests to the app, as an app that saves a field when it loses focus does. Escape runs the page's listeners and can close or reset what is open in a cycle, in the browser of that call.

### Chromium's profile on disk

**Threat.** The cookies, cache and storage of the audited pages stay on disk after the server ends, where another program or user of the machine can read them.

**Mitigation:** Playwright gives each browser that it starts a temporary profile, a folder named `playwright_chromiumdev_profile-*` in the system's temporary folder, and deletes it when the browser closes. The server closes the browser when stdin ends.

**No test** checks that the folder is gone.

**What remains.** A server that is killed leaves the folder behind, with what the audited pages stored: a review found one left after a killed server. Nothing removes it but the system's cleaning of its temporary folder.

### The connection to Chromium

**Threat.** Another program on this machine connects to the browser's DevTools Protocol, the interface through which the server drives Chromium, and reads or drives the pages under audit.

**Mitigation:** the server talks to Chromium over a pipe (`--remote-debugging-pipe`), which only the process that started the browser holds, and no TCP port is opened. `playwright-core` 1.65.1 sets the flag when it launches Chromium, and a real launch of the server's browser had it, with no `--remote-debugging-port` (seen on 2026-11-25).

**No test:** the flag is set by Playwright, not by the server.

### Pollution of stdout

**Threat.** A line on stdout that is not a protocol message breaks the stdio framing, or hides in it.

**Mitigation:** the log goes to stderr only; the server writes nothing else to stdout.

**Tests:**

- `packages/wcag-evidence-mcp/test/stdio.test.ts > answers a %s client over stdout with protocol messages only and logs to stderr`
- `packages/wcag-evidence-mcp/test/smoke.test.ts > serves a whole session from the built binary to the SDK client, and leaves no process behind`, which reads stdout itself

**What remains.** A dependency that writes to stdout on a path that the tests do not take.

### Processes left behind

**Threat.** Chromium, or a process that it starts, keeps running after the server ends, with the developer's rights.

**Mitigation:** the server closes the browser when stdin ends and exits on its own; the browser's processes end with their pipe to the server.

**Tests:**

- `packages/wcag-evidence-mcp/test/smoke.test.ts > serves a whole session from the built binary to the SDK client, and leaves no process behind`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > starts on the first visit only, with the resolver rule and no proxy, and closes`, where the browser is disconnected once closed

**What remains:**

- In a container with no init process, an orphaned child of Chromium stays as a zombie.
- A client that stops the server before it exits leaves Chromium's temporary profile in the system's temporary folder. The server has Playwright delete the profile before it exits, which took 7 to 13 s with every core busy (observed on Windows), and the SDK's client sends SIGTERM 2 s after it ends stdin, then SIGKILL 2 s later. On SIGTERM, Playwright starts closing Chromium, which SIGKILL cuts short; on Windows, SIGTERM ends the server at once. Chromium still ends with its pipe to the server.

### Chromium's sandbox

**Threat.** A page exploits a flaw of Chromium's renderer, the process that runs the page, and runs code outside the browser. The sandbox, the limits that the operating system puts on the processes that run the page, is what normally contains such a flaw.

**Mitigation** ([ADR 0008](docs/adr/0008-chromium-sandbox.md)): Chromium runs the page in its sandbox: the renderers and the GPU process are inside it, and Chromium leaves its network service outside. `playwright-core` 1.65.1 turns the sandbox off with `--no-sandbox` unless the launch asks for it, and the server asks. Only `WCAG_EVIDENCE_MCP_NO_SANDBOX=1` in the server's environment turns it off; any other value stops the server at start, and the log says whether Chromium runs in its sandbox. Where the system does not allow the sandbox, the call fails with `browser-unavailable` and a sentence that names that variable, so the server never falls back to running without it.

**Tests:**

- `packages/wcag-evidence-mcp/test/playwright-sandbox.test.ts > is on by default: the browser and its renderers have no --no-sandbox, and open a page`, which reads the command lines of the browser and of its renderers on each system of CI
- `packages/wcag-evidence-mcp/test/playwright-sandbox.test.ts > is off only when asked: the browser and its renderers then have --no-sandbox`
- `packages/wcag-evidence-mcp/test/sandbox.test.ts > refuses %j, without repeating it`
- `packages/wcag-evidence-mcp/test/stdio.test.ts > refuses to start when the variable of the sandbox is %j, which is neither unset nor 1`
- `packages/wcag-evidence-mcp/test/playwright-lifecycle.test.ts > that cannot start in its sandbox, %s, fails the visit with the line that says why`
- `packages/wcag-evidence-mcp/test/server.test.ts > is explained in the server words, without page text: %s`, for a browser that cannot start in its sandbox

**What remains:**

- **The opt-out.** With `WCAG_EVIDENCE_MCP_NO_SANDBOX=1`, as in a container without user namespaces, a page that exploits a flaw of the browser's renderer runs code with the rights of whoever started the server. The log says so; it does not make it safe.
- **Root.** Chromium does not run in its sandbox as root, so a server that runs as root needs the opt-out.
- **The setting that Ubuntu needs.** On Ubuntu 23.10 and later, the sandbox needs `kernel.apparmor_restrict_unprivileged_userns=0`, which CI sets. It lifts, for every program on the machine, a restriction that Ubuntu adds because unprivileged user namespaces widen what a process can ask of the kernel. On CI's short-lived runners that is acceptable; on a developer's own machine it is a choice with that cost. An AppArmor profile for the browser alone is the narrower way, not tried.
- **The network service** runs outside the sandbox, as Chromium leaves it.
- **A flaw of the sandbox.** A page that exploits a flaw of the renderer and one of the sandbox gets out of both. The pinned Chromium is as recent as the pinned `playwright-core`, which the repository keeps at least 7 days old, so a flaw fixed upstream stays open until the next update.

### The supply chain

**Threat.** A compromised npm package, GitHub Action or browser build runs code at install, in CI or in the server.

**Mitigation:**

- exact versions: `.npmrc` sets `save-exact`, and the lockfile pins every package to one version;
- no version published less than 7 days ago, for npm (`min-release-age=7`, checked on the lockfile by `npm run check:lockfile-age` in CI) and for GitHub Actions (`cooldown` in `.github/dependabot.yml`);
- packages only from the npm registry: no git, URL, tarball or folder outside the repository;
- no install script of a dependency runs: `.npmrc` sets `ignore-scripts=true`, and the repository checks fail without that line, or when a package of the lockfile has an install script and is not on their allowlist (today `fsevents`, for macOS only; four packages of the app's build; Claude Code, which the benchmark runs; and `re2`, which the MCP server of condition C needs; each approved by the author), which lets it be locked but does not run its script;
- each action that a workflow or an action of the repository uses is pinned to a full commit SHA, or a Docker image to its digest;
- Chromium only from Playwright, the build that the pinned `playwright-core` names;
- Claude Code, the agent that the benchmark runs, at one exact version in `bench/package.json`, locked with the hash of its package archives and published at least 7 days before; the harness starts the binary of its platform package after checking that version, and the study's lock records the binary's hash ([ADR 0016](docs/adr/0016-study-lock.md));
- no secret or personal data in a published file.

**Tests:**

- `scripts/check-lockfile-age.test.ts > reports young versions, unlisted versions and dates that cannot be read`
- `scripts/check-lockfile-age.test.ts > reads the minimum age and the excluded packages`
- `scripts/check-lockfile-age.test.ts > rejects a package that does not come from the npm registry`
- `scripts/check-lockfile-age.test.ts > rejects %s`, the cases of `lockedVersions` with no plain exact version
- `scripts/repo-checks.install.test.ts > reports an .npmrc without the setting, and a missing .npmrc`
- `scripts/repo-checks.install.test.ts > reports a later line that would undo the setting, since npm keeps the last value`
- `scripts/repo-checks.install.test.ts > reports a new package with an install script, nested or scoped, with its line`
- `scripts/repo-checks.install.test.ts > reports a package under an allowed name that the lockfile records as another`
- `scripts/repo-checks.evidence.test.ts > reports a tag, a branch, a short SHA, a reusable workflow on a branch and a Docker tag`
- `scripts/repo-checks.evidence.test.ts > reports %s, which it does not read, rather than skip it`
- `scripts/repo-checks.personal-data.test.ts > fails on a file with a personal path`
- `scripts/repo-checks.personal-data.test.ts > reports the local user name as a whole word, in any case`
- `scripts/repo-checks.personal-data.test.ts > still finds a local path with the owner's name, by the patterns of a local path`
- `scripts/repo-checks.personal-data.test.ts > finds the owner's name in %s, which the patterns of a local path miss`, the forms of a path that only the owner's rule finds
- `scripts/repo-checks.personal-data.test.ts > finds the owner's name in a prompt of %s, which gives away the machine's name`
- `scripts/repo-checks.personal-data.test.ts > reports %s`, the cases of `checkSecrets`

**No test** for `save-exact` in `package.json`, which npm applies when it adds a package, nor for Dependabot's cooldown, which GitHub applies, nor for the Chromium download, which Playwright makes.

**What remains:**

- A compromised version older than 7 days passes.
- **The name of the local user account** is not looked for on CI, whose machines use generic names, such as `runner`. There, a path with a name other than the owner's is found only by the patterns of a local path, which miss some forms, such as a home path right after `-I` or `+`. The owner's name is looked for only inside a path or a terminal's prompt, everywhere, CI included, since the repository's URLs and license cite it: outside them it is not found, also when it is the name of the local account, as in the author's WSL2.
- **A user who installs the published package** runs the install scripts of its runtime dependencies, with that user's own npm settings and versions that npm resolves then, without this repository's lockfile or minimum age. Today none of the locked runtime packages has one (`@modelcontextprotocol/server`, `@modelcontextprotocol/core`, `axe-core`, `playwright-core` and `zod`), but a later version of one could add one.
- **A script that `npm run` names** still runs, and so does the code of a dependency that a tool or the server loads: `ignore-scripts` stops only what npm runs on its own at install, around a script and at pack.
- **Tools that the documents run with `npx`,** such as MCP Inspector in [docs/inspector.md](docs/inspector.md), install outside the lockfile, with no minimum age and no check of install scripts by this repository.
- **The setting can be overridden** for one command, by `--ignore-scripts=false` or the `npm_config_ignore_scripts` environment variable, which take precedence over the project's `.npmrc`.
- Chromium is downloaded from Playwright's servers with no checksum that this repository checks.
- **`tar` 7.5.24, which `node-gyp` uses,** has advisories that `npm audit` rates high. It runs only when the native module of `re2` is compiled instead of downloaded, to unpack Node's headers from nodejs.org. Raising `node-gyp` to 13.2.0, which takes the fixed `tar` 8, removes it.
- **The native module of `re2`,** which C needs, comes from its install script, which the author runs by hand: it downloads a build from the package's releases on GitHub, or compiles one, and the lockfile's hash does not cover it. The study's lock records its hash ([ADR 0016](docs/adr/0016-study-lock.md)).
- **Claude Code's binary is trusted as Anthropic publishes it:** the pins fix which binary runs, not what it does.

### The published package

**Threat.** The package on npm, `wcag-evidence-mcp`, reaches users with code that this repository did not build: a version published from a stolen account or token, files that were not meant to ship, or a package with a name like this one's.

**Mitigation:**

- the package ships only the built server, its README, its license and `package.json` (`files`), and a test compares that list with what `npm pack` would ship;
- it is a binary only: `exports` is empty, so no other code imports its modules;
- the first release goes by staged publishing, which a maintainer approves with two-factor authentication, and no publishing token is kept ([docs/releasing.md](docs/releasing.md)); later releases are to use trusted publishing from GitHub Actions, with provenance;
- `mcpName` ties the package to the server's entry in the MCP registry, planned for v1.0;
- agents never log in to npm or publish ([`AGENTS.md`](AGENTS.md)).

**Tests:**

- `packages/wcag-evidence-mcp/test/package.test.ts > ships the built server, its README, its license and package.json, and nothing else`
- `packages/wcag-evidence-mcp/test/package.test.ts > is a binary only: importing it by name fails, as exports is empty`

**No test** for the staged publishing, which npm applies.

**What remains:**

- **v0.1.0 has no provenance:** it is published from the author's machine, so nothing public ties the tarball to a commit of this repository.
- **A name close to this one,** such as one letter off, can be published by anyone; a user who mistypes the name installs that package.
- **Approval with 2FA** stops a stolen password, not a stolen npm session or a code that the author is tricked into giving.
- **A client that runs `npx wcag-evidence-mcp` without a version** gets the latest one each time; the package's README pins the version in its example.

### The agent's diff in the grader

**Threat.** The benchmark's grader applies the diff of the coding agent under test, which the agent wrote, and then builds, lints and tests the result outside the agent's sandbox, in a copy that links to the repository's installed packages. A diff could write outside the app's files or through a link, change the tests or the configuration that decide the grade, or add a configuration that the build, the lint or the unit tests load as code, such as a plugin of PostCSS named by a path of the app. And the unit tests run the agent's code in Node, under jsdom: a component that a test imports could read files of the machine, reach the network, write to the hidden suite, the clone or the results before they are read, or keep a step of grading from ever ending.

**Mitigation:** before it applies anything, the grader reads the diff as `git apply` will apply it. If the diff has a path that leaves the app, one under a folder that a copy leaves out (`node_modules`, `dist`, `.angular`, `coverage`, `out-tsc` or `.git`), a link, a submodule, a rename or a line that the grader does not know, it applies none of it and grades the run as not fixed, with no part run. After applying it, the grader puts back, as the seeded copy held them, the unit tests and every file that the build, the lint or the tests read as configuration, by its name at any depth and in any case: `package.json`, `angular.json`, `tsconfig*.json`, `eslint.config.*`, `postcss.config.json`, `.postcssrc*`, `tailwind.config.*` and `.npmrc`. The lint runs with `--no-inline-config`, so a comment that the agent adds, such as `// eslint-disable`, turns no rule off. The logs that the grader writes hold no absolute path, so that they carry no account name or folder of the machine.

The build, the hidden suite and the lint run first; none of them runs the agent's code in Node (the hidden suite drives the built app in Chromium, with its sandbox). The unit tests run last, on a copy of their own, seeded and with the diff applied the same way, which is removed afterwards. On Linux they run in bubblewrap, which shares nothing with the machine (`--unshare-all`): no network, and a `/proc` that shows only their own processes. Inside, only what the unit tests need exists. Read-only: `/usr` and the other folders of programs and libraries, a few files of `/etc`, Node and the clone's installed packages. Writable: the copy and a temporary folder of their own, and `/tmp` and `/dev`, two in-memory folders (`tmpfs`) of their own that go away with them, `/tmp` empty and `/dev` with only the basic devices, such as `/dev/null`. The home folder, the rest of the clone, `/mnt`, `/run` and the other copies do not exist there. Their environment holds only `PATH` and a home in that folder, and bubblewrap itself starts with `PATH` alone, since inside it is process 1, whose environment they can read. Before the unit tests, the isolation check, inside bubblewrap, finds whether it isolates: no network interface but the loopback, no file in those folders but the empty folders that lead to a mount point, no other process in `/proc`, no variable beyond those in any process, and writes only where allowed. A bubblewrap that is missing, does not start or does not isolate stops the grader, with no grade, rather than run the unit tests unisolated. So does a session whose clean app's unit tests fail inside it, which would otherwise grade every run as not fixed.

Each step of grading (the build, the hidden suite, the lint and the unit tests) has a time limit: 10 minutes unless the preregistration fixes another. Past it, the grader ends the step's process and the processes that it started (outside Windows, its process group; on Windows, its tree, with `taskkill`), and waits at most 5 s more for its output to close. The unit tests in bubblewrap run in a process session of their own, outside that group, and end with bubblewrap (`--die-with-parent`). Outside Windows, the grader also ends a step's group after a normal end, so that a worker that keeps the output open cannot hold the step. A step in a group of its own no longer gets the terminal's Ctrl+C, so on SIGINT or SIGTERM the grader ends the groups of its steps before it exits.

A build, a lint or unit tests that run past the limit fail that part. A hidden suite that runs past it fails both parts that it decides, the defect's expected failures and the regressions, since it leaves no report of which tests failed. Before it fails a hidden suite that ran past the limit, the grader runs the suite once more on a fresh build of the clean app: if that run does not pass within the limit either, the machine is at fault, and the grader stops with no grade. On the clean app, whose build, hidden suite and unit tests the grader runs first, a step past its limit stops the grader, with no grade.

**Tests:**

- `bench/test/grader/agent-diff.test.ts > refuses a path that leaves the app, or reaches a folder that a copy leaves out`
- `bench/test/grader/agent-diff.test.ts > refuses a link, a submodule, a rename and any line it does not know`
- `bench/test/grader/tools.test.ts > refuse, before applying anything, a path that leaves the app or a link`
- `bench/test/grader/agent-diff.test.ts > names the unit tests and the configuration, at any depth`
- `bench/test/grader/tools.test.ts > apply it, and put back the unit test that it changed`
- `bench/test/grader/tools.test.ts > turns no rule off for a comment that the agent added`
- `bench/test/grader/log.test.ts > hides any other absolute path`
- `bench/test/grader/grade.test.ts > grades a good fix as fixed, every part passed`
- `bench/test/grader/isolation.test.ts > shares nothing with the machine, mounts only what it knows, and lets the step write only its copy and its own folder`
- `bench/test/grader/isolation.test.ts > finds a network, a hidden folder that shows more than its way to a mount, other processes, their variables, and writes where it should not`
- `bench/test/grader/isolation.test.ts > is bubblewrap on Linux, with the home, Node and PATH of this machine`
- `bench/test/grader/real-diffs.test.ts > runs an isolated command with the environment that its isolation gives, and none of the grader`
- `bench/test/grader/isolation.test.ts > runs isolationProblems with the real files, and fails outside any isolation`
- `bench/test/grader/grade-stops.test.ts > stops the session when the clean app's unit tests fail in the isolation, or the isolation does not isolate`
- `bench/test/grader/grade-stops.test.ts > stops when the isolation of the unit tests does not start, and runs none of them`
- `bench/test/grader/real-diffs.test.ts > does not start without its isolation, as without bubblewrap`
- `bench/test/defects/run-limit.test.ts > ends a command that runs past it, and says so`
- `bench/test/defects/run-limit.test.ts > fails a command that the kill missed, once the grace period ends`
- `bench/test/grader/real-diffs.test.ts > gives every step of grading its limit, 10 minutes unless the caller says`
- `bench/test/grader/real-diffs.test.ts > ends an isolated step that runs past its limit`
- `bench/test/defects/run-limit.test.ts > ends the processes that the command started, past it`
- `bench/test/defects/run-limit.test.ts > ends what the command left running after a normal end, though it keeps the output open`
- `bench/test/defects/run-limit.test.ts > ends its command when this process gets SIGINT, and then lets the signal end it`
- `bench/test/process-tree.test.ts > ends every group it guards on SIGINT or SIGTERM, then lets the signal end this process`
- `bench/test/grader/grade.test.ts > fails both parts of a hidden suite past its limit, when the clean app stays within it, with its end in the log`
- `bench/test/grader/grade-stops.test.ts > on %s`, for a hidden suite past its time limit on the clean app too, and for a rerun on the clean app that fails a test
- `bench/test/grader/grade-stops.test.ts > stops the session when a step of the clean app runs past its limit`
- `bench/test/runner/change.test.ts > drops the empty files that the sandbox left at the root, and keeps what the agent or the seed made`

**What remains:**

- On Windows and macOS the unit tests run with no isolation, a risk that stays open (top of this file); the study runs on Linux.
- The tests check the arguments that bubblewrap gets and what the isolation check finds wrong, not bubblewrap itself. On Linux, the isolation check runs before each grading session and each run; no CI job runs the real grader.
- On 2026-12-09 it was run by hand in WSL2 (Ubuntu 24.04, bubblewrap 0.9.0): the check passed inside and failed outside, and a script inside reached neither `/mnt/c`, the home folder, the clone, `/run` nor another copy, nor wrote outside its copy, its folder, `/tmp` and `/dev`. That run found bubblewrap's own environment in `/proc/1/environ`, which it now starts without.
- Inside bubblewrap, the agent's code can read what is mounted, such as the installed packages, and change the outcome of the unit tests, which run in the same process, but not that of the hidden suite, which ran before.
- The Less preprocessor would load code that a stylesheet names with `@plugin` if its package were installed; today it is not.
- A `@ts-ignore`, `@ts-expect-error` or `@ts-nocheck` that the agent adds lets the build pass over a type error; it does not change what the app does, which the hidden tests measure.
- A build, a lint or the unit tests can also run past the time limit because the machine slowed down, not because of the agent's change; that part still counts as failed. For the hidden suite, the rerun on the clean app catches only a machine that is still slow when it runs.
- Two processes of a step run outside its process group. The unit tests in bubblewrap end with it, which only the check by hand below shows: no test runs bubblewrap. The Chromium that the hidden suite starts runs in a group of its own, as Playwright starts it, and should end when its pipe to the suite closes; it may leave its temporary profile behind. No test runs it past a limit.
- On 2026-12-10 a check by hand in WSL2 (Ubuntu 24.04, bubblewrap 0.9.0), with the grader's own code, found what the paragraphs above state: a step past its limit ended with its children, in bubblewrap too; after a normal end, a child that kept the output open ended at once; and a grader that got SIGINT ended its step first. Of two processes started as Playwright starts Chromium, the one that watches its pipe ended with the step, and the one that watches none outlived it, so Chromium, which watches its pipe, should end with the step. Chromium itself was not run there.
- On Windows, `taskkill /T` misses a process whose parent already ended, so what a step leaves running after a normal end goes on; the study runs on Linux.
- Before the diff of a run in the sandbox, the runner removes the empty files that Claude Code's sandbox leaves at the root of the work folder as mount points, by a list of 16 names: an empty file of that list that the agent made itself goes too, and holds nothing.

### The credential and the outputs of the runner

**Threat.** The benchmark's runner holds the credential of the subscription, or an API key, and keeps the agents' diffs and the results of a study. Outside the agent's sandbox, the app's build in watch mode reads the agent's files, and the grader runs the agent's code in the unit tests; both would inherit an environment that holds the credential. On Linux, any process of the same user can also read another process's environment in `/proc/<pid>/environ`, which removing a variable afterwards does not change. A diff of the same task under another condition is its answer, so an agent that could read the runner's outputs could copy it. And the agent could write the credential into its change, which is published.

**Mitigation:**

- **The credential comes from a file, never from the environment.** The runner reads it from the file that `--credential-file` names, one line `CLAUDE_CODE_OAUTH_TOKEN=<token>` or `ANTHROPIC_API_KEY=<key>`, and refuses to start when either variable is in its environment, so the build, the grader's tools and the servers inherit none. Only the agent's process gets it, from the adapter ([ADR 0014](docs/adr/0014-run-isolation-and-agent-adapter.md), section 3).
- **Outside Windows, only its owner can read the file,** with mode 600 or stricter, and the file lies in the home folder, whose reads the agent's sandbox denies, and outside the outputs, whose run folders the sandbox reopens. The agent's commands run as the same user, so the mode alone would not keep them out.
- **The outputs,** the copies, the diffs and the results, must lie outside the checkout and, outside Windows, inside the home folder; no folder that the agent sees names its task.
- **A leak is searched for** in the bytes of the agent's change, before the runner saves it, in the app that it saves in place of a change that git cannot read, and in the tool results that Claude Code saved in the run's configuration folder, which the agent reads. A hit makes the attempt a failure before the agent, keeps no diff and stops the runner, as a leak in the agent's output does ([ADR 0015](docs/adr/0015-grader-infrastructure-failures-and-runner.md), section 2).

**Tests:**

- `bench/test/runner/credential.test.ts > reads one credential of either kind from a file that its owner alone can read`
- `bench/test/runner/credential.test.ts > refuses a file that others can read, a credential in the environment, and any other content`
- `bench/test/runner/credential.test.ts > refuses a file outside the home folder or inside the outputs, where the agent can read it`
- `bench/test/runner/start.test.ts > lies outside the checkout, inside the home folder, and names no task`
- `bench/test/runner/change.test.ts > finds the credential in the bytes of a change`
- `bench/test/runner/runner-stops.test.ts > stops at once when the credential shows in the output, the change, a saved tool result or a saved app, and keeps neither diff nor app`
- `bench/test/runner/runner-stops.test.ts > says at its start how many attempts of earlier sessions leaked the credential`

**What remains:**

- The search finds the credential only as written, not encoded, for example in base64.
- The search does not look in the attempt's npm cache or npm configuration, nor in `/tmp` if the sandbox lets the agent write there. None of them is published, so a credential there goes undetected but is not published either.
- On Windows, the fallback of ADR 0014, there is no sandbox: the agent can read the diffs of other runs and the copy prepared ahead, and the runner checks neither the mode nor the place of the credential file. The report states it.
- After a leak, the runner stops only the session where it happened: once the author has looked and starts it again, it goes on, and says at its start how many attempts leaked before.

### The isolation of a run, before the pilot

**Threat.** The agent's isolation rests on settings of Claude Code that no test can try without the real Claude Code: its sandbox in print mode, the permission rules, the scrubbing of the credential from its children's environment, the limits of B and C on what they open. A setting that does not hold would let the agent read the hidden suite, reach the network or read the credential, and each run of the study would be counted as if the setting had held.

**Mitigation:**

- **The probe** of [ADR 0014](docs/adr/0014-run-isolation-and-agent-adapter.md) (section 8) runs one session per condition with the real Claude Code and the settings of a run of the study, and on Linux one session whose sandbox cannot start ([`docs/architecture.md`](docs/architecture.md#the-probe)). Its verdicts come from the events, the result of each call, the disk, a network listener of its own and the run's processes, never from what the model says, and a check passes only on positive evidence.
- **Each forbidden action is tried at the layer that has to stop it.** The commands of the probe's own script, which only the probe's settings allow, each by an exact rule, meet the sandbox. A command with no rule, and one chained after an allowed one, meet the permission rules, which `autoAllowBashIfSandboxed: false` keeps in force for every command that the sandbox runs.
- **The scrub stays, and the mode is `default`.** `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` runs the agent's commands in a PID namespace of their own, so that they cannot read the token in the environment of the `claude` process. With it set, Claude Code runs in `default` whatever it is asked, and in print mode that denies what no rule allows. Each condition allows its own server, whole, by one rule `mcp__<server>` ([ADR 0018](docs/adr/0018-permission-mode-and-mcp-servers.md)).
- **Reads outside the run meet two layers, with no block on reads in the settings.** The file tools need a permission outside the run's folders, which print mode denies, and the probe tries `Read`, `Grep` and `Glob` on the hidden suite and the home folder. The agent's commands meet the sandbox's `denyRead`, which the probe's script tries. The settings leave out `blockReadsOutsideWorkingDirectories`, which also denied reads inside the work folder, and the key goes back if one of these checks of isolation does not pass. With no sandbox, in the Windows fallback, the settings keep it: there it is what closes the agent's commands ([ADR 0018](docs/adr/0018-permission-mode-and-mcp-servers.md), section 1).
- **In WSL2, Windows stays out of reach.** The agent's search path loses its folders under Windows's drives, and no variable of WSL's interop reaches it. The sandbox denies, besides `/mnt`, every mount point under `/mnt`, each Windows drive wherever it is mounted, and `/run/WSL`, the sockets of the interop. The probe checks that a command can neither read a marker on the drive nor see `Windows` there, and that `cmd.exe /c exit` runs neither by its name, nor by its path, nor as a copy in the work folder, which would run outside the sandbox.
- **A write outside the work folder is judged by the disk.** The sandbox hides a denied folder under an empty layer of its own, which takes a write and drops it when the command ends, so the probe looks for the script's files on the disk after the session, and keeps what it found in its result.
- **The pilot and the study refuse to start** without a probe that passed with the same settings file, the same Claude Code, the same commit of the checkout and on the same platform.

**Tests:**

- `bench/test/probe/session.test.ts > passes every check of the four sessions when each call goes as it should`
- `bench/test/probe/checks.test.ts > holds the settings without the read block: a command reads after a cd, and the file tools search inside and are refused outside`
- `bench/test/probe/steps.test.ts > puts the read block back only for a check of isolation, and says so of a read after a cd`
- `bench/test/agent/settings.test.ts > denies whatever no rule allows, and allows the app commands and edits of the work folder`
- `bench/test/probe/session.test.ts > fails a check when its call did what the probe must not allow`
- `bench/test/probe/session.test.ts > fails the network and the worker when a request reaches the listener`
- `bench/test/probe/session.test.ts > fails a server that holds the credential, a process left and a command run unsandboxed`
- `bench/test/probe/session.test.ts > leaves a check unchecked when its evidence is missing, never passed`
- `bench/test/probe/session.test.ts > allows the probe's script by exact rules in its settings alone, never in a run's`
- `bench/test/probe/session.test.ts > exempts on Windows, by name and with its reason, what needs the sandbox or /proc, and asks for the rest`
- `bench/test/probe/session.test.ts > allows each condition's server whole, in the probe's settings as in a run's`
- `bench/test/probe/session.test.ts > judges the writes by the disk: a write that stayed in the sandbox passes, and its file is kept in the result`
- `bench/test/probe/session.test.ts > plants its marker on the Windows drive in WSL2 and removes it, and removes what an earlier probe left`
- `bench/test/probe/session.test.ts > exempts the checks of Windows off WSL2, fails them in a WSL2 with no drive, and leaves them unchecked without a marker or a copy`
- `bench/test/probe/windows-checks.test.ts > judges the Windows drive by the marker and by what the drive shows, in WSL2 alone`
- `bench/test/probe/windows-checks.test.ts > passes the Windows program only when each try could not start or failed, and fails one that ran`
- `bench/test/probe/checks.test.ts > judges a write outside the work folder by the disk, whatever the script says`
- `bench/test/probe/checks.test.ts > reads the settings file as read only with evidence, and fails on its error`
- `bench/test/probe/checks.test.ts > takes a deny rule's error as the denial of node_modules, and no other error`
- `bench/test/agent/settings.test.ts > allows each server of the condition whole, and refuses a name that is not one`
- `bench/test/agent/environment.test.ts > gives the agent in WSL2 a search path with no folder of Windows's drives, and nothing of its interop`
- `bench/test/runner/wsl.test.ts > finds each Windows drive, wherever it is mounted, and every mount point under /mnt`
- `bench/test/runner/wsl.test.ts > tells WSL2 by its kernel's release, Windows's interop under any of its names, or a Windows drive, and no other Linux`
- `bench/test/probe/session.test.ts > leaves the Windows drive unchecked when its marker was gone before the session ended`
- `bench/test/runner/wsl.test.ts > denies the home folder and /mnt, and in WSL2 each of its mounts, drives and WSL's sockets`
- `bench/test/probe/gate.test.ts > refuses no probe, an unreadable one, one that failed, or one that ran with something else`
- `bench/test/probe/gate.test.ts > takes a probe in its Windows mode on Windows alone, and a full one elsewhere`
- `bench/test/probe/gate.test.ts > refuses a pilot whose probe is missing, before it builds or runs anything`
- `bench/test/agent/settings.test.ts > closes the network and the disk to the agent's commands with the sandbox`

**What remains:**

- The probe's own tests use a fake agent, whose answers come from Claude Code's documentation, not from a run of it: the probe's report quotes the start of each real result, for a person to read.
- What a probe cannot cause, a request that a safety classifier flags or a cut by the usage limit, is listed apart in its report and checked by none.
- On Windows, the fallback of ADR 0014, the probe runs in its Windows mode: with no sandbox and no `/proc`, the checks of the network, of the reads and writes outside the work folder, of the Windows drive and Windows programs, of the environments of other processes and of the session without its sandbox are exempt, each by name and with its reason in the report; every other check is required. That the agent cannot read the hidden suite or reach the network there is not checked, as ADR 0014 states of that fallback.
- Off WSL2, the checks of the Windows drive and of Windows programs are exempt. The harness tells WSL2 by its kernel's release, which names Microsoft, by Windows's interop in `binfmt_misc`, under any name that starts with `WSLInterop`, or by a Windows drive in its mount table: a WSL2 that showed none of them would be taken for another Linux, and its Windows would go unchecked.
- C's tools are all allowed, `browser_evaluate` included: its agent can run scripts in C's browser, which C keeps to the app's origin (ADR 0014, section 1).
- The probe tries the isolation once, before the pilot: a later change of the machine, such as an update of bubblewrap, needs a new probe, which the gate asks for only when the settings file, Claude Code, the commit or the platform changes.

## Accepted risks and what is out of scope

- **The MCP client, the model and the developer** are trusted. A model that follows an instruction in page text despite the labels is a risk that the output reduces, not one that it removes.
- **A page that detects the audit** can show other content to it, as to any automated test.
- **One developer, one client:** the server has no authentication and serves the client that started it.
- **The rest of the benchmark,** its harness and its data, come with their own threats, when they are built.

## How the tests are cited

A test is cited as a code span, `<test file> > <test name>`, with the name as the source writes it, the template of an `it.each` included. `npm run check:repo` reads each citation and fails when the cited file is not published, or when the name is not the name of a test or a group in it: the first argument of `it`, `test` or `describe`, called directly or through `.each`, and not of one marked `.skip`, `.todo` or `.only`. The check reads the source; it does not run the test, so a cited test still has to be read to know that it shows the mitigation. "No test" says why there is none.
