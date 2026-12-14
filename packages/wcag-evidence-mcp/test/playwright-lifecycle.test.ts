// The life of the browser adapter against a local test site: when Chromium starts and stops,
// what it is started with, and the time limits of a visit. Needs Chromium:
// `npm run browser:install`.

import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type LaunchOptions,
} from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { createPlaywrightBrowser } from '../src/adapters/playwright/browser.ts';
import type { BrowserPort, Visit } from '../src/core/browser.ts';
import { startSite, type LocalSite } from './local-site.ts';

// Generous, so a slow CI machine does not fail a test.
const TIMEOUT_MS = 30_000;

let site: LocalSite;

beforeAll(async () => {
  site = await startSite('127.0.0.1');
  site.page('/', '<title>home</title>');
  // Never answers, so the page never loads.
  site.handle('/hang', () => undefined);
}, TIMEOUT_MS);

afterAll(() => site.close(), TIMEOUT_MS);

/** Starts Chromium as the adapter would, and keeps what it was asked and what it started. */
function recordingLaunch() {
  const launches: LaunchOptions[] = [];
  const browsers: Browser[] = [];
  const launch = async (options: LaunchOptions): Promise<Browser> => {
    launches.push(options);
    const started = await chromium.launch(options);
    browsers.push(started);
    return started;
  };
  return { launches, browsers, launch };
}

function title(browser: BrowserPort, path = '/'): Promise<Visit<unknown>> {
  return browser.visit(`${site.origin}${path}`, (page) => page.evaluate('document.title'));
}

describe('Chromium', { timeout: TIMEOUT_MS }, () => {
  it('starts on the first visit only, with the resolver rule and no proxy, and closes', async () => {
    const recorded = recordingLaunch();
    const logs: string[] = [];
    const browser = createPlaywrightBrowser({
      log: (line) => logs.push(line),
      launch: recorded.launch,
    });

    expect(recorded.launches).toHaveLength(0);
    expect(await title(browser)).toStrictEqual({ ok: true, value: 'home' });
    expect(await title(browser)).toStrictEqual({ ok: true, value: 'home' });
    // Written out, so that a change to the arguments in the adapter shows here.
    expect(recorded.launches).toStrictEqual([
      {
        args: [
          '--host-resolver-rules=MAP * ^NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
          '--no-proxy-server',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        ],
        timeout: 30_000,
        chromiumSandbox: true,
      },
    ]);
    expect(recorded.browsers[0]?.contexts()).toStrictEqual([]);

    await browser.close();

    expect(recorded.browsers[0]?.isConnected()).toBe(false);
    expect(logs[0]).toMatch(/^started Chromium \d+\.\S+ in its sandbox$/);
    expect(logs.at(-1)).toBe('closed Chromium');
  });

  it('starts again on the next visit after it crashed', async () => {
    const recorded = recordingLaunch();
    const browser = createPlaywrightBrowser({ log: () => undefined, launch: recorded.launch });
    try {
      await title(browser);
      await recorded.browsers[0]?.close();

      expect(await title(browser)).toStrictEqual({ ok: true, value: 'home' });
      expect(recorded.launches).toHaveLength(2);
    } finally {
      await browser.close();
    }
  });

  it('is not started again once closed, and closing twice is harmless', async () => {
    const recorded = recordingLaunch();
    const browser = createPlaywrightBrowser({ log: () => undefined, launch: recorded.launch });

    await browser.close();
    const visit = await title(browser);
    await browser.close();

    expect(visit).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'the browser is closed' },
    });
    expect(recorded.launches).toHaveLength(0);
  });

  it('that cannot start fails the visit with its first line, and is tried again', async () => {
    let attempts = 0;
    const browser = createPlaywrightBrowser({
      log: () => undefined,
      launch: () => {
        attempts += 1;
        return Promise.reject(new Error('Executable does not exist\nRun the install command'));
      },
    });

    const first = await title(browser);
    await title(browser);

    expect(first).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'Executable does not exist' },
    });
    expect(attempts).toBe(2);
  });

  // The shape of the error of `playwright-core` 1.65.1 when Chromium exits at launch (read in its
  // code): its own block under the browser logs, then Chromium's output in the call log.
  const PLAYWRIGHT_BLOCK = [
    'browserType.launch: Failed to launch the browser process.',
    'Browser logs:',
    '',
    'Chromium sandboxing failed!',
    '================================',
    'To avoid the sandboxing issue, do either of the following:',
    '  - (preferred): Configure your environment to support sandboxing',
    "  - (alternative): Launch Chromium without sandbox using 'chromiumSandbox: false' option",
    '================================',
    '',
  ];
  const NAMESPACES =
    '[pid=4242][err] [FATAL:zygote_host_impl_linux.cc(127)] No usable sandbox! Update your kernel.';
  const ROOT =
    '[pid=4242][err] [FATAL:zygote_host_impl_linux.cc(127)] Running as root without --no-sandbox is not supported.';
  // Playwright dims its call log with terminal codes around all of its lines, so the first and the
  // last line carry one.
  const callLog = (...lines: string[]) => [
    'Call log:',
    `\u001b[2m${lines.map((line) => `  - ${line}`).join('\n')}\u001b[22m`,
  ];
  const EXITED = '[pid=4242] <process did exit: exitCode=null, signal=SIGTRAP>';

  it.each([
    ['without user namespaces', [...PLAYWRIGHT_BLOCK, ...callLog(NAMESPACES, EXITED)], NAMESPACES],
    ['as root', [...PLAYWRIGHT_BLOCK, ...callLog('<launched> pid=4242', ROOT)], ROOT],
    ['with no call log', PLAYWRIGHT_BLOCK, 'Chromium sandboxing failed!'],
  ])(
    'that cannot start in its sandbox, %s, fails the visit with the line that says why',
    async (_case, lines, why) => {
      const message = lines.join('\n');
      const browser = createPlaywrightBrowser({
        log: () => undefined,
        launch: () => Promise.reject(new Error(message)),
      });
      const unsandboxed = createPlaywrightBrowser({
        log: () => undefined,
        sandbox: false,
        launch: () => Promise.reject(new Error(message)),
      });

      expect(await title(browser)).toStrictEqual({
        ok: false,
        failure: { reason: 'browser-unavailable', message: why, sandbox: true },
      });
      // Without the sandbox asked for, those lines are no reason to blame it.
      expect(await title(unsandboxed)).toStrictEqual({
        ok: false,
        failure: {
          reason: 'browser-unavailable',
          message: 'browserType.launch: Failed to launch the browser process.',
        },
      });
    },
  );
});

// Each limit is far below the other one and below the limit of a test, so a limit that does not
// work makes its test run out of time instead of passing on the other limit.
describe('a visit', { timeout: TIMEOUT_MS }, () => {
  const recorded = recordingLaunch();
  const browser = createPlaywrightBrowser({ log: () => undefined, launch: recorded.launch });
  const quickVisit = createPlaywrightBrowser({ log: () => undefined, visitTimeoutMs: 4_000 });
  const quickLoad = createPlaywrightBrowser({
    log: () => undefined,
    loadTimeoutMs: 1_000,
    visitTimeoutMs: 120_000,
  });

  afterAll(async () => {
    await browser.close();
    await quickVisit.close();
    await quickLoad.close();
  }, TIMEOUT_MS);

  it('gives up on a page that does not load in time', async () => {
    expect(await title(quickLoad, '/hang')).toStrictEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
    expect(site.hits('/hang')).toBeGreaterThan(0);
  });

  it('ends when the whole visit takes longer than its limit while the page loads', async () => {
    expect(await title(quickVisit, '/hang')).toStrictEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
  });

  it('ends when the caller takes longer than the limit of the whole visit', async () => {
    const visit = await quickVisit.visit(`${site.origin}/`, (page) =>
      page.evaluate('new Promise(() => {})'),
    );

    expect(visit).toStrictEqual({ ok: false, failure: { reason: 'timeout' } });
  });

  it('ends when the caller takes longer than its limit, even without using the page', async () => {
    const visit = await quickVisit.visit(
      `${site.origin}/`,
      () => new Promise<never>(() => undefined),
    );

    expect(visit).toStrictEqual({ ok: false, failure: { reason: 'timeout' } });
  });

  // This test failed now and then under load (on 2026-12-05): the visit threw Playwright's error.
  // The browser's events come within 50 ms, but the test process can stall for longer than the
  // check's wait of 1 s, and then runs its timer before it reads them; the check now waits up to
  // 5 s after any failure, and the describe "a browser whose close is seen late" below holds
  // the case without a race. The next visit starts a new browser once this one has finished
  // closing, even when the test fails: otherwise the next test gets the browser that is closing.
  it('reports a browser that closes during the visit, which is not the caller failing', async () => {
    onTestFinished(() => recorded.browsers.at(-1)?.close());
    const visit = await browser.visit(`${site.origin}/`, (page) =>
      Promise.all([page.evaluate('new Promise(() => {})'), recorded.browsers.at(-1)?.close()]),
    );

    expect(visit).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'the browser closed during the visit' },
    });
  });

  // The same race as the test above, after the load fails with Chromium's net::ERR_ABORTED or
  // Playwright's error. On 2026-12-05 this test failed after the one above, which had thrown before
  // it closed its browser: this visit got that browser while it closed, and failed in newContext.
  it('reports a browser that closes while the page loads, not a failed load', async () => {
    site.handle('/close-browser', () => {
      void recorded.browsers.at(-1)?.close();
    });

    const visit = await title(browser, '/close-browser');

    expect(visit).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'the browser closed during the visit' },
    });
    await recorded.browsers.at(-1)?.close();
  });

  // A crashed renderer answers no call of the DevTools Protocol, as the keyboard walk saw under load.
  it('reports a page that crashes during the visit at once, not at the limit of the visit', async () => {
    const visit = await browser.visit(`${site.origin}/`, async () => {
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      if (page === undefined) throw new Error('the visit has no page');
      const session = await page.context().newCDPSession(page);
      void session.send('Page.crash').catch(() => undefined);
      // As the next call of the walk, which a crashed page never answers.
      await session.send('Runtime.evaluate', { expression: '1' });
    });

    expect(visit).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'the page crashed during the visit' },
    });
  });

  it('reports a page that cannot be loaded', async () => {
    const gone = await startSite('127.0.0.1');
    await gone.close();

    const visit = await browser.visit(`${gone.origin}/`, () => Promise.resolve('loaded'));

    expect(visit).toMatchObject({ ok: false, failure: { reason: 'load-failed' } });
    expect(JSON.stringify(visit)).toContain('ERR_CONNECTION_REFUSED');
  });

  it('passes an error of the caller through, and closes its context all the same', async () => {
    const visit = browser.visit(`${site.origin}/`, () =>
      Promise.reject(new Error('caller failed')),
    );

    await expect(visit).rejects.toThrow('caller failed');
    expect(recorded.browsers.at(-1)?.contexts()).toStrictEqual([]);
  });
});

/** Returns `target` with some members replaced, and its own methods bound to it. */
function override<T extends object>(target: T, members: Partial<T>): T {
  return new Proxy(target, {
    get(object, key) {
      if (Object.hasOwn(members, key)) return members[key as keyof T];
      const value: unknown = Reflect.get(object, key, object);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(object)
        : value;
    },
  });
}

describe('what the adapter asks of Playwright', { timeout: TIMEOUT_MS }, () => {
  // A Chromium whose responses have no server address, as Playwright reports when it has none,
  // and which keeps the options of each context.
  const contexts: (BrowserContextOptions | undefined)[] = [];
  const browser = createPlaywrightBrowser({
    log: () => undefined,
    launch: async (options) => {
      const real = await chromium.launch(options);
      return override(real, {
        newContext: async (contextOptions?: BrowserContextOptions) => {
          contexts.push(contextOptions);
          const context = await real.newContext(contextOptions);
          return override(context, {
            newPage: async () => {
              const page = await context.newPage();
              return override(page, {
                goto: async (...args: Parameters<typeof page.goto>) => {
                  const response = await page.goto(...args);
                  return (
                    response && override(response, { serverAddr: () => Promise.resolve(null) })
                  );
                },
              });
            },
          });
        },
      });
    },
  });

  afterAll(() => browser.close(), TIMEOUT_MS);

  // THREAT_MODEL.md cites this title, so it stays as it is, although the test also checks the fixed
  // window, which goes in the same options.
  it('blocks service workers and refuses downloads in every context, and fails without an address', async () => {
    const visit = await title(browser);

    expect(contexts).toStrictEqual([
      { serviceWorkers: 'block', acceptDownloads: false, viewport: { width: 1280, height: 800 } },
    ]);
    expect(visit).toStrictEqual({ ok: false, failure: { reason: 'not-local', address: 'none' } });
  });
});

// A browser whose close the adapter sees late, as a test process that stalls past the wait of 1 s
// that the check had does: its events `close` and `disconnected` reach the adapter 1.5 s after they
// happen, and the context never answers. The check waits up to 5 s for them after any failure;
// with a wait of 1 s, both visits fail.
describe('a browser whose close is seen late', { timeout: TIMEOUT_MS }, () => {
  const LATE_MS = 1_500;
  const browsers: Browser[] = [];
  interface Emitter {
    once(event: string, listener: (...args: unknown[]) => void): unknown;
  }
  const late = (target: Emitter) => (event: string, listener: (...args: unknown[]) => void) => {
    target.once(event, (...args: unknown[]) => {
      setTimeout(() => {
        listener(...args);
      }, LATE_MS);
    });
    return target;
  };
  const never = (): Promise<never> => new Promise<never>(() => undefined);
  const browser = createPlaywrightBrowser({
    log: () => undefined,
    launch: async (options) => {
      const real = await chromium.launch(options);
      browsers.push(real);
      return override(real, {
        once: late(real) as unknown as Browser['once'],
        newContext: async (contextOptions?: BrowserContextOptions) => {
          const context = await real.newContext(contextOptions);
          return override(context, {
            once: late(context) as unknown as BrowserContext['once'],
            cookies: never,
          });
        },
      });
    },
  });

  afterAll(() => browser.close(), TIMEOUT_MS);

  it('reports a browser that closes during the visit', async () => {
    onTestFinished(() => browsers.at(-1)?.close());
    const visit = await browser.visit(`${site.origin}/`, (page) =>
      Promise.all([page.evaluate('new Promise(() => {})'), browsers.at(-1)?.close()]),
    );

    expect(visit).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'the browser closed during the visit' },
    });
  });

  it('reports a browser that closes while the page loads', async () => {
    onTestFinished(() => browsers.at(-1)?.close());
    site.handle('/close-late', () => {
      void browsers.at(-1)?.close();
    });

    const visit = await title(browser, '/close-late');

    expect(visit).toStrictEqual({
      ok: false,
      failure: { reason: 'browser-unavailable', message: 'the browser closed during the visit' },
    });
  });
});

// Each of these visits has a limit of 2 seconds and ends within it and the margin of 1 second for
// the context. Without that margin it would wait for the double forever, or for the page's own limit
// of 30 seconds, and run out of the time of its test. After a failure, the check for a closed
// browser runs to the limit here, and the failure keeps its own reason.
describe('a browser that stops answering without closing', { timeout: 10_000 }, () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);
  const browser = createPlaywrightBrowser({
    log: () => undefined,
    visitTimeoutMs: 2_000,
    launch: async (options) => {
      const real = await chromium.launch(options);
      return override(real, {
        newContext: async (contextOptions?: BrowserContextOptions) =>
          override(await real.newContext(contextOptions), { cookies: never, close: never }),
      });
    },
  });

  afterAll(() => browser.close(), TIMEOUT_MS);

  it('still reports a page that cannot be loaded', async () => {
    const gone = await startSite('127.0.0.1');
    await gone.close();

    const visit = await browser.visit(`${gone.origin}/`, () => Promise.resolve('loaded'));

    expect(visit).toMatchObject({ ok: false, failure: { reason: 'load-failed' } });
  });

  it('still passes an error of the caller through', async () => {
    const visit = browser.visit(`${site.origin}/`, () =>
      Promise.reject(new Error('caller failed')),
    );

    await expect(visit).rejects.toThrow('caller failed');
  });

  it('ends at the limit when the caller never finishes', async () => {
    const visit = await browser.visit(`${site.origin}/`, never);

    expect(visit).toStrictEqual({ ok: false, failure: { reason: 'timeout' } });
  });

  it('ends at the limit when the page never loads', async () => {
    expect(await title(browser, '/hang')).toStrictEqual({
      ok: false,
      failure: { reason: 'timeout' },
    });
  });
});
